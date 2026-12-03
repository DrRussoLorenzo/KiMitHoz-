const router = require('express').Router();
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const { Party, PriceWatch, RetailProduct, RetailPriceHistory, StoreSyncState } = require('../models');
const {
  APPROVED_SOURCES,
  GVH_URL,
  STORE_LABELS,
  STORES,
  allowedFeedUrl,
  compareSecret,
  configuredRetailFeeds,
  effectivePrice,
  normalize,
  refreshAllStores,
  runDailyRefresh,
} = require('../services/priceCatalog');

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const staleAfterMs = 24 * 60 * 60 * 1000;

function providerConfigured() {
  try {
    const feeds = configuredRetailFeeds();
    if (process.env.GVH_PRICE_FEED_URL) allowedFeedUrl(process.env.GVH_PRICE_FEED_URL);
    for (const [store, url] of Object.entries(feeds)) allowedFeedUrl(url, store);
    return Boolean(process.env.GVH_PRICE_FEED_URL || Object.keys(feeds).length);
  } catch (_error) {
    return false;
  }
}

function sourceConfigurationError() {
  try {
    const feeds = configuredRetailFeeds();
    if (process.env.GVH_PRICE_FEED_URL) allowedFeedUrl(process.env.GVH_PRICE_FEED_URL);
    for (const [store, url] of Object.entries(feeds)) allowedFeedUrl(url, store);
    return '';
  } catch (error) {
    return error.message;
  }
}

function mapOffer(product) {
  const price = effectivePrice(product);
  return {
    id: product._id,
    store: product.store,
    storeName: STORE_LABELS[product.store],
    name: product.name,
    brand: product.brand,
    packageSize: product.packageSize,
    barcode: product.barcode,
    imageUrl: product.imageUrl,
    regularPrice: product.regularPrice,
    promoPrice: product.promoPrice != null && (!product.promoEndsAt || new Date(product.promoEndsAt) > new Date()) ? product.promoPrice : null,
    promoEndsAt: product.promoEndsAt,
    price,
    lastUpdatedAt: product.lastUpdatedAt,
    source: product.source,
    sourceUrl: product.sourceUrl || GVH_URL,
  };
}

async function searchCatalog(query, barcode) {
  const filter = { active: true, source: { $in: APPROVED_SOURCES } };
  if (barcode) filter.barcode = barcode;
  else filter.normalizedName = { $regex: escapeRegex(normalize(query)), $options: 'i' };
  const documents = await RetailProduct.find(filter)
    .sort({ lastUpdatedAt: -1 })
    .limit(500)
    .lean();
  const grouped = new Map();
  for (const product of documents) {
    const groupKey = product.barcode
      ? `barcode:${product.barcode}`
      : [normalize(product.name), normalize(product.brand), normalize(product.packageSize)].join('|');
    if (!grouped.has(groupKey)) grouped.set(groupKey, { key: groupKey, name: product.name, brand: product.brand, packageSize: product.packageSize, barcode: product.barcode, offers: [] });
    const group = grouped.get(groupKey);
    const offer = mapOffer(product);
    const existingIndex = group.offers.findIndex((item) => item.store === offer.store);
    if (existingIndex < 0) group.offers.push(offer);
    else if (offer.price < group.offers[existingIndex].price) group.offers[existingIndex] = offer;
  }
  const products = [...grouped.values()].map((product) => {
    const cheapest = Math.min(...product.offers.map((offer) => offer.price));
    product.offers.forEach((offer) => { offer.isCheapest = offer.price === cheapest; });
    product.offers.sort((a, b) => a.price - b.price);
    product.lastUpdatedAt = product.offers.reduce((latest, offer) => !latest || new Date(offer.lastUpdatedAt) > latest ? new Date(offer.lastUpdatedAt) : latest, null);
    product.priceFrom = cheapest;
    return product;
  }).sort((a, b) => a.priceFrom - b.priceFrom || a.name.localeCompare(b.name, 'hu'));
  return { products: products.slice(0, 100), total: products.length };
}

function canUsePartyPrices(party, userId) {
  return String(party.host) === String(userId) || party.members.some(
    (member) => String(member.user) === String(userId) && member.status === 'going'
  );
}

router.post('/daily-refresh', async (req, res) => {
  if (!compareSecret(req.headers.authorization?.replace(/^Bearer\s+/i, ''), process.env.PRICE_REFRESH_SECRET))
    return res.status(401).json({ message: 'Érvénytelen ütemezett frissítési azonosító.' });
  try {
    const result = await runDailyRefresh();
    if (result.status === 'error') return res.status(503).json(result);
    res.json(result);
  } catch (error) {
    console.error('Napi árfrissítés nem sikerült:', error.message);
    res.status(500).json({ message: 'A napi árfrissítés nem sikerült.' });
  }
});

router.use(auth);

router.get('/status', async (_req, res, next) => {
  try {
    const [states, totalProducts] = await Promise.all([
      StoreSyncState.find({ store: { $in: STORES } }).lean(),
      RetailProduct.countDocuments({ active: true, source: { $in: APPROVED_SOURCES } }),
    ]);
    const byStore = new Map(states.map((state) => [state.store, state]));
    res.json({
      sourceConfigured: providerConfigured(),
      sourceError: sourceConfigurationError(),
      totalProducts,
      sourceUrl: GVH_URL,
      stores: STORES.map((store) => {
        const state = byStore.get(store);
        return {
          store,
          name: STORE_LABELS[store],
          status: state?.status || 'disabled',
          lastAttemptAt: state?.lastAttemptAt || null,
          lastSuccessAt: state?.lastSuccessAt || null,
          productCount: state?.productCount || 0,
          error: state?.error || '',
        };
      }),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/search', async (req, res, next) => {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const barcode = typeof req.query.barcode === 'string' ? req.query.barcode.replace(/\D/g, '').slice(0, 32) : '';
    if (!barcode && query.length < 2)
      return res.status(400).json({ message: 'Legalább 2 karakteres terméknevet vagy vonalkódot adj meg.' });
    let result = await searchCatalog(query, barcode);
    const latest = result.products.reduce((date, product) => !date || new Date(product.lastUpdatedAt) > date ? new Date(product.lastUpdatedAt) : date, null);
    const stale = !latest || Date.now() - latest.getTime() >= staleAfterMs;
    let refreshAttempted = false;
    let sourceError = sourceConfigurationError();
    if (providerConfigured() && (result.total === 0 || stale)) {
      refreshAttempted = true;
      try {
        await refreshAllStores();
        result = await searchCatalog(query, barcode);
      } catch (error) {
        // A gyorsítótárazott adatok megmaradnak, az adatforrás hibáját a státusz végpont jelzi.
        console.error('Keresés közbeni árfrissítés nem sikerült:', error.message);
        sourceError = error.message;
      }
    }
    const stores = await StoreSyncState.find({ store: { $in: STORES } }).lean();
    const storeById = new Map(stores.map((store) => [store.store, store]));
    res.json({
      query: { q: query, barcode },
      ...result,
      stores: STORES.map((store) => {
        const state = storeById.get(store);
        return { store, name: STORE_LABELS[store], status: state?.status || 'disabled', lastSuccessAt: state?.lastSuccessAt || null, error: state?.error || '' };
      }),
      lastUpdatedAt: result.products.reduce((date, product) => !date || new Date(product.lastUpdatedAt) > date ? new Date(product.lastUpdatedAt) : date, null),
      stale: result.products.some((product) => Date.now() - new Date(product.lastUpdatedAt).getTime() >= staleAfterMs),
      sourceConfigured: providerConfigured(),
      sourceError,
      refreshAttempted,
      sourceUrl: GVH_URL,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/products/:productId/history', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.productId))
      return res.status(404).json({ message: 'A termék nem található.' });
    const product = await RetailProduct.findOne({ _id: req.params.productId, source: { $in: APPROVED_SOURCES } })
      .select('_id store name source sourceUrl')
      .lean();
    if (!product) return res.status(404).json({ message: 'A termék nem található.' });
    const history = await RetailPriceHistory.find({ product: product._id }).sort({ observedAt: -1 }).limit(200).lean();
    res.json({ product, history });
  } catch (error) {
    next(error);
  }
});

router.get('/watches', async (req, res, next) => {
  try {
    const partyId = req.query.partyId;
    if (!mongoose.isValidObjectId(partyId))
      return res.status(400).json({ message: 'A buli azonosítója kötelező.' });
    const party = await Party.findById(partyId).select('host members');
    if (!party) return res.status(404).json({ message: 'A buli nem található.' });
    if (!canUsePartyPrices(party, req.user._id))
      return res.status(403).json({ message: 'Csak a buli szervezői és résztvevői érhetik el az árfigyelőket.' });
    const watches = await PriceWatch.find({ user: req.user._id, party: party._id, active: true })
      .populate({ path: 'product', match: { source: { $in: APPROVED_SOURCES } } })
      .sort({ updatedAt: -1 })
      .lean();
    res.json({ watches: watches.filter((watch) => watch.product).map((watch) => ({
      id: watch._id,
      productId: watch.product._id,
      name: watch.product.name,
      brand: watch.product.brand,
      packageSize: watch.product.packageSize,
      imageUrl: watch.product.imageUrl,
      store: watch.product.store,
      storeName: STORE_LABELS[watch.product.store],
      targetPrice: watch.targetPrice,
      currentPrice: watch.lastPrice,
      lastUpdatedAt: watch.product.lastUpdatedAt,
      targetReached: Boolean(watch.targetReachedAt),
    })) });
  } catch (error) {
    next(error);
  }
});

router.post('/watches', async (req, res, next) => {
  try {
    const { productId, partyId, targetPrice } = req.body || {};
    if (!mongoose.isValidObjectId(productId) || !mongoose.isValidObjectId(partyId) || !Number.isSafeInteger(Number(targetPrice)) || Number(targetPrice) < 1)
      return res.status(400).json({ message: 'Válassz terméket és adj meg érvényes célárat.' });
    const party = await Party.findById(partyId).select('host members');
    if (!party) return res.status(404).json({ message: 'A buli nem található.' });
    if (!canUsePartyPrices(party, req.user._id))
      return res.status(403).json({ message: 'Csak a buli szervezői és résztvevői állíthatnak be árfigyelőt.' });
    const product = await RetailProduct.findOne({ _id: productId, active: true, source: { $in: APPROVED_SOURCES } });
    if (!product) return res.status(404).json({ message: 'A termék nem található az ellenőrzött katalógusban.' });
    const currentPrice = effectivePrice(product);
    const watch = await PriceWatch.findOneAndUpdate(
      { user: req.user._id, party: party._id, product: product._id },
      { $set: { targetPrice: Number(targetPrice), lastPrice: currentPrice, targetReachedAt: currentPrice <= Number(targetPrice) ? new Date() : null, active: true } },
      { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }
    );
    res.status(201).json({ watch: { id: watch._id, targetPrice: watch.targetPrice, currentPrice: watch.lastPrice, targetReached: Boolean(watch.targetReachedAt) } });
  } catch (error) {
    next(error);
  }
});

router.delete('/watches/:watchId', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.watchId))
      return res.status(404).json({ message: 'Az árfigyelő nem található.' });
    const watch = await PriceWatch.findOneAndDelete({ _id: req.params.watchId, user: req.user._id });
    if (!watch) return res.status(404).json({ message: 'Az árfigyelő nem található.' });
    res.json({ message: 'Az árfigyelő törölve.' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
