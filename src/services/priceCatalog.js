const crypto = require('crypto');
const {
  Notification,
  PriceWatch,
  RetailPriceHistory,
  RetailProduct,
  StoreSyncState,
  User,
} = require('../models');

const STORE_LABELS = {
  tesco: 'Tesco',
  lidl: 'Lidl',
  penny: 'Penny',
  aldi: 'Aldi',
  auchan: 'Auchan',
  spar: 'SPAR',
};
const STORES = Object.keys(STORE_LABELS);
const APPROVED_SOURCES = ['gvh', 'retailer-feed', 'manual'];
const GVH_URL = 'https://arfigyelo.gvh.hu/';
const MAX_FEED_BYTES = 30 * 1024 * 1024;
const MAX_PRODUCTS = 100000;
const normalize = (value = '') =>
  String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const effectivePrice = (product, at = Date.now()) =>
  product.promoPrice != null && (!product.promoEndsAt || new Date(product.promoEndsAt).getTime() > at)
    ? product.promoPrice
    : product.regularPrice;

function configuredRetailFeeds() {
  if (!process.env.RETAIL_PRICE_FEEDS) return {};
  let parsed;
  try {
    parsed = JSON.parse(process.env.RETAIL_PRICE_FEEDS);
  } catch (_error) {
    throw new Error('A RETAIL_PRICE_FEEDS érvényes JSON objektum legyen.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('A RETAIL_PRICE_FEEDS JSON objektum legyen.');
  const feeds = {};
  for (const [store, url] of Object.entries(parsed)) {
    if (!STORE_LABELS[store] || typeof url !== 'string' || !url.trim())
      throw new Error(`Érvénytelen üzlet vagy feed URL a RETAIL_PRICE_FEEDS beállításban: ${store}.`);
    feeds[store] = url.trim();
  }
  return feeds;
}

function allowedFeedUrl(rawUrl, store = null) {
  const url = new URL(rawUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    throw new Error('Az adatfeed csak hitelesítés nélküli HTTPS-címen engedélyezett.');
  const allowedHosts = store
    ? {
        tesco: ['tesco.hu'],
        lidl: ['lidl.hu'],
        penny: ['penny.hu'],
        aldi: ['aldi.hu'],
        auchan: ['auchan.hu'],
        spar: ['spar.hu'],
      }[store]
    : ['arfigyelo.gvh.hu', 'gvh.hu'];
  if (!allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`)))
    throw new Error(`A(z) ${store ? STORE_LABELS[store] : 'GVH'} feed hostneve nem hivatalos.`);
  return url;
}

async function fetchFeed(rawUrl, store = null) {
  const url = allowedFeedUrl(rawUrl, store);
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`Az adatforrás HTTP ${response.status} hibát adott.`);
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > MAX_FEED_BYTES) throw new Error('Az adatfeed túllépte a megengedett méretet.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Az adatforrás válasza nem olvasható.');
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_FEED_BYTES) {
      await reader.cancel();
      throw new Error('Az adatfeed túllépte a megengedett méretet.');
    }
    chunks.push(Buffer.from(value));
  }
  const text = Buffer.concat(chunks).toString('utf8');
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (_error) {
    throw new Error('Az adatfeed nem érvényes JSON.');
  }
  const products = Array.isArray(payload) ? payload : payload?.products;
  if (!Array.isArray(products) || products.length > MAX_PRODUCTS)
    throw new Error('Az adatfeed products tömbje hiányzik vagy túl nagy.');
  const observedAt = !Array.isArray(payload) && payload.observedAt ? new Date(payload.observedAt) : new Date();
  if (!Number.isFinite(observedAt.getTime())) throw new Error('Az adatfeed observedAt mezője érvénytelen.');
  if (observedAt.getTime() > Date.now() + 5 * 60 * 1000)
    throw new Error('Az adatfeed observedAt időpontja nem lehet a jövőben.');
  return {
    products,
    completeSnapshot: !Array.isArray(payload) && payload.completeSnapshot === true,
    sourceUrl: url.href,
    observedAt,
  };
}

function validateProduct(product, store) {
  const name = typeof product.name === 'string' ? product.name.trim() : '';
  const externalId = String(product.externalId ?? product.barcode ?? '').trim();
  const regularPrice = Number(product.regularPrice);
  const promoPrice = product.promoPrice == null || product.promoPrice === '' ? null : Number(product.promoPrice);
  if (!name || name.length > 180 || !externalId || externalId.length > 120) return null;
  if (!Number.isSafeInteger(regularPrice) || regularPrice < 0 || regularPrice > 100000000) return null;
  if (promoPrice != null && (!Number.isSafeInteger(promoPrice) || promoPrice < 0 || promoPrice > regularPrice)) return null;
  const promoEnd = product.promoEndsAt ? new Date(product.promoEndsAt) : null;
  if (product.promoEndsAt && !Number.isFinite(promoEnd?.getTime())) return null;
  const imageUrl = typeof product.imageUrl === 'string' ? product.imageUrl.trim() : '';
  if (imageUrl && !/^https:\/\//i.test(imageUrl)) return null;
  return {
    store,
    externalId,
    name,
    normalizedName: normalize(name),
    barcode: String(product.barcode || '').replace(/\D/g, '').slice(0, 32),
    brand: String(product.brand || '').trim().slice(0, 80),
    packageSize: String(product.packageSize || '').trim().slice(0, 50),
    imageUrl: imageUrl.slice(0, 2048),
    regularPrice,
    promoPrice,
    promoEndsAt: promoEnd,
  };
}

async function setStoreState(store, update) {
  return StoreSyncState.findOneAndUpdate(
    { store },
    { $set: update },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

async function updateWatches(product, price, observedAt) {
  const watches = await PriceWatch.find({ product: product._id, active: true });
  for (const watch of watches) {
    const reached = price <= watch.targetPrice;
    if (reached && !watch.targetReachedAt) {
      const user = await User.findById(watch.user).select('settings.notifications').lean();
      if (user && user.settings?.notifications !== false) {
        await Notification.create({
          recipient: watch.user,
          party: watch.party,
          type: 'price-watch',
          message: `${product.name} ára elérte a beállított ${watch.targetPrice.toLocaleString('hu-HU')} Ft-os szintet (${STORE_LABELS[product.store]}).`,
        });
      }
    }
    watch.lastPrice = price;
    watch.targetReachedAt = reached ? watch.targetReachedAt || observedAt : null;
    await watch.save();
  }
}

async function saveStoreProducts(store, records, options = {}) {
  const { source, sourceUrl = '', observedAt = new Date(), completeSnapshot = false } = options;
  const normalized = records.map((product) => validateProduct(product, store)).filter(Boolean);
  if (normalized.length !== records.length)
    throw new Error('Az adatfeed rekordjai hiányosak vagy hibásak; az előző árak változatlanok maradtak.');
  if (!normalized.length && !completeSnapshot)
    throw new Error('Az adatforrás nem adott vissza rekordot vagy teljes katalógusjelölést.');
  if (new Set(normalized.map((product) => product.externalId)).size !== normalized.length)
    throw new Error('Az adatfeed ismétlődő termékazonosítót adott; az előző árak változatlanok maradtak.');

  const existing = normalized.length
    ? await RetailProduct.find({ store, source: { $in: APPROVED_SOURCES }, externalId: { $in: normalized.map((product) => product.externalId) } }).lean()
    : [];
  const existingById = new Map(existing.map((product) => [product.externalId, product]));
  const operations = [];
  const history = [];
  for (const product of normalized) {
    const previous = existingById.get(product.externalId);
    const changed = !previous || previous.regularPrice !== product.regularPrice || previous.promoPrice !== product.promoPrice ||
      new Date(previous.promoEndsAt || 0).getTime() !== new Date(product.promoEndsAt || 0).getTime();
    operations.push({
      updateOne: {
        filter: { store, externalId: product.externalId },
        update: { $set: { ...product, source, sourceUrl, lastUpdatedAt: observedAt, active: true } },
        upsert: true,
      },
    });
    if (changed)
      history.push({ store, externalId: product.externalId, regularPrice: product.regularPrice, promoPrice: product.promoPrice, promoEndsAt: product.promoEndsAt, observedAt });
  }
  if (operations.length) await RetailProduct.bulkWrite(operations, { ordered: false });
  if (completeSnapshot) {
    await RetailProduct.updateMany(
      { store, source, active: true, externalId: { $nin: normalized.map((product) => product.externalId) } },
      { $set: { active: false, lastUpdatedAt: observedAt } }
    );
  }
  const saved = normalized.length
    ? await RetailProduct.find({ store, externalId: { $in: normalized.map((product) => product.externalId) } }).select('_id externalId store name regularPrice promoPrice promoEndsAt').lean()
    : [];
  const idByExternal = new Map(saved.map((product) => [product.externalId, product]));
  const historyRows = history.map((row) => ({ ...row, product: idByExternal.get(row.externalId)?._id })).filter((row) => row.product).map(({ externalId, ...row }) => row);
  if (historyRows.length) await RetailPriceHistory.insertMany(historyRows, { ordered: false });
  for (const product of saved) await updateWatches(product, effectivePrice(product, observedAt.getTime()), observedAt);
  await setStoreState(store, { status: 'ok', lastAttemptAt: observedAt, lastSuccessAt: observedAt, productCount: normalized.length, error: '' });
  return { store, status: 'ok', count: normalized.length, source };
}

async function failStore(store, error, attemptedAt = new Date()) {
  const message = String(error?.message || 'Adatforrás-hiba').slice(0, 240);
  await setStoreState(store, { status: 'error', lastAttemptAt: attemptedAt, error: message });
  return { store, status: 'error', error: message };
}

function groupGvhRecords(records) {
  const grouped = new Map(STORES.map((store) => [store, []]));
  for (const raw of records) {
    const store = typeof raw?.store === 'string' ? raw.store.trim().toLowerCase() : '';
    if (!grouped.has(store)) throw new Error('A GVH feed ismeretlen vagy hiányzó üzletazonosítót tartalmaz.');
    grouped.get(store).push(raw);
  }
  return grouped;
}

async function refreshStoreFromFeeds(store, gvhSnapshot, feeds) {
  const gvhRecords = gvhSnapshot?.grouped.get(store) || [];
  if (gvhRecords.length || (gvhSnapshot?.completeSnapshot && gvhSnapshot.grouped.has(store))) {
    return saveStoreProducts(store, gvhRecords, {
      source: 'gvh', sourceUrl: gvhSnapshot.sourceUrl, observedAt: gvhSnapshot.observedAt,
      completeSnapshot: gvhSnapshot.completeSnapshot,
    });
  }
  if (feeds[store]) {
    const snapshot = await fetchFeed(feeds[store], store);
    return saveStoreProducts(store, snapshot.products.map((product) => ({ ...product, store })), {
      source: 'retailer-feed', sourceUrl: snapshot.sourceUrl, observedAt: snapshot.observedAt,
      completeSnapshot: snapshot.completeSnapshot,
    });
  }
  if (gvhSnapshot?.error) return failStore(store, gvhSnapshot.error);
  await setStoreState(store, { status: 'disabled', error: 'Ehhez az üzlethez nincs hivatalos, géppel olvasható feed beállítva.' });
  return { store, status: 'disabled' };
}

let refreshPromise = null;
let lastRefreshAt = 0;
async function refreshAllStores({ force = false } = {}) {
  if (refreshPromise) return refreshPromise;
  if (!force && Date.now() - lastRefreshAt < 15 * 60 * 1000) return [];
  refreshPromise = (async () => {
    lastRefreshAt = Date.now();
    const feeds = configuredRetailFeeds();
    let gvhSnapshot = null;
    if (process.env.GVH_PRICE_FEED_URL) {
      try {
        const snapshot = await fetchFeed(process.env.GVH_PRICE_FEED_URL);
        gvhSnapshot = { ...snapshot, grouped: groupGvhRecords(snapshot.products) };
      } catch (error) {
        gvhSnapshot = { error };
      }
    }
    return Promise.all(STORES.map(async (store) => {
      try {
        return await refreshStoreFromFeeds(store, gvhSnapshot, feeds);
      } catch (error) {
        return failStore(store, error);
      }
    }));
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

function localBudapestTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return { dateKey: `${value.year}-${value.month}-${value.day}`, hour: Number(value.hour) };
}

async function runDailyRefresh({ now = new Date() } = {}) {
  const { dateKey, hour } = localBudapestTime(now);
  if (hour !== 5) return { status: 'skipped', reason: 'A napi futás magyar idő szerint 05:00-kor engedélyezett.' };
  const staleBefore = new Date(now.getTime() - 60 * 60 * 1000);
  let claim;
  try {
    claim = await StoreSyncState.findOneAndUpdate(
      { store: 'daily-job', $or: [{ scheduledDate: { $ne: dateKey } }, { status: 'error' }, { lastStartedAt: { $lt: staleBefore } }] },
      { $set: { status: 'running', scheduledDate: dateKey, lastStartedAt: now, lastAttemptAt: now, error: '' } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code === 11000) return { status: 'already-ran', date: dateKey };
    throw error;
  }
  if (!claim) return { status: 'already-ran', date: dateKey };
  let results;
  try {
    results = await refreshAllStores({ force: true });
  } catch (error) {
    await setStoreState('daily-job', { status: 'error', error: String(error.message || 'Árfrissítési hiba').slice(0, 240) });
    throw error;
  }
  const successes = results.filter((result) => result.status === 'ok').length;
  if (!successes) {
    await setStoreState('daily-job', { status: 'error', error: 'Egyik jóváhagyott adatfeed sem frissített sikeresen.' });
    return { status: 'error', results };
  }
  await setStoreState('daily-job', { status: 'ok', lastSuccessAt: now, productCount: successes, error: '' });
  return { status: 'ok', date: dateKey, results };
}

function compareSecret(provided, expected) {
  if (!provided || !expected) return false;
  const left = Buffer.from(String(provided));
  const right = Buffer.from(String(expected));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = {
  APPROVED_SOURCES, GVH_URL, STORE_LABELS, STORES, allowedFeedUrl, compareSecret,
  configuredRetailFeeds, effectivePrice, failStore, localBudapestTime, normalize,
  refreshAllStores, runDailyRefresh, saveStoreProducts,
};
