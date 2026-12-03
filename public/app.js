// A böngészőben élő munkamenet és az aktuális képernyő adatai.
// Az alábbi állapotobjektum tartja egy helyen a bejelentkezett felhasználót és a betöltött listákat.
const allapot = {
  token: localStorage.getItem('KiMitHoz-token'),
  user: null,
  parties: [],
  discoverParties: [],
  archivedParties: [],
  friends: [],
  onlineFriends: 0,
  requests: [],
  notifications: [],
  musicPlaylists: [],
  sharedMusicPlaylists: [],
  selectedMusicPlaylistId: null,
  productQuery: '',
  productResults: [],
  productWatches: [],
  productStatus: null,
  productSearchMessage: '',
  productSearchLoading: false,
  musicSearchResults: [],
  playingTrack: null,
  musicShuffle: {},
  spotifyConnected: false,
  view: 'home',
  authMode: 'login',
  activeParty: null,
  viewedProfile: null,
  pendingChatMessageId: null,
};
// Rövid DOM-segédek: egy vagy több HTML-elemet keresnek meg CSS-szelektor alapján.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function enhanceNumberInputs(root) {
  $$('input[type="number"]:not([data-stepper])', root).forEach((input) => {
    const label = input.closest('label')?.childNodes[0]?.textContent.trim() || input.name || 'Érték';
    const wrapper = document.createElement('span');
    wrapper.className = 'number-input';
    input.dataset.stepper = 'true';
    input.parentNode.insertBefore(wrapper, input);
    wrapper.append(input);
    [-1, 1].forEach((step) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'number-step';
      button.dataset.action = 'step-number';
      button.dataset.step = String(step);
      button.setAttribute('aria-label', `${label} ${step < 0 ? 'csökkentése' : 'növelése'}`);
      button.innerHTML = `<i class="fa-solid ${step < 0 ? 'fa-chevron-left' : 'fa-chevron-right'}" aria-hidden="true"></i>`;
      wrapper.append(button);
    });
    const updateButtons = () => {
      const value = Number(input.value);
      wrapper.querySelector('[data-step="-1"]').disabled =
        input.value !== '' && input.min !== '' && value <= Number(input.min);
      wrapper.querySelector('[data-step="1"]').disabled =
        input.value !== '' && input.max !== '' && value >= Number(input.max);
    };
    input.addEventListener('input', updateButtons);
    updateButtons();
  });
}
const esc = (v = '') =>
  String(v).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
const userContentMarkup = (value) =>
  `<span data-user-content>${esc(value ?? '')}</span>`;
function chatMessageMarkup(message) {
  const text = String(message.text ?? '');
  const users = new Map(
    (message.mentionedUsers || [])
      .filter((user) => user?._id && user.username)
      .map((user) => [user.username.toLowerCase(), user])
  );
  if (!users.size) return userContentMarkup(text);
  const usernames = [...users.keys()]
    .sort((a, b) => b.length - a.length)
    .map((username) => username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const pattern = new RegExp(`(^|[^\\w])@(${usernames})(?![\\w])`, 'gi');
  let html = '';
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const [whole, prefix, username] = match;
    const user = users.get(username.toLowerCase());
    const start = match.index;
    html += esc(text.slice(lastIndex, start)) + esc(prefix);
    html += `<button type="button" class="chat-mention-link" data-profile-user="${esc(user._id)}" aria-label="@${esc(username)} profiljának megnyitása">@${esc(username)}</button>`;
    lastIndex = start + whole.length;
  }
  return `<span data-user-content>${html}${esc(text.slice(lastIndex))}</span>`;
}
const emojiOnly =
  /^(?:(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)|(?:\p{Regional_Indicator}{2})|(?:[0-9#*]\uFE0F?\u20E3))$/u;
function isImageUrl(value) {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch (_error) {
    return false;
  }
}
function isCoverImageValue(value) {
  return isImageUrl(value) || /^\/uploads\/[a-f0-9]{32}\.(?:jpg|png|gif|webp)$/i.test(value);
}
function itemIconMarkup(value) {
  return isImageUrl(value)
    ? `<img class="contribution-icon-image" src="${esc(value)}" alt="" loading="lazy">`
    : `<span class="contribution-icon">${esc(value || '✳')}</span>`;
}
const initial = (v = '?') => esc(v.trim().slice(0, 1).toUpperCase() || '?');
const avatarMarkup = (user, className = 'avatar', id = '') => {
  let image = '';
  try {
    const url = new URL(user?.avatar || '');
    if (['http:', 'https:'].includes(url.protocol))
      image = `<img src="${esc(url.href)}" alt="" loading="lazy" onerror="this.remove()">`;
  } catch (_error) {
    /* No image URL: show the initials fallback. */
  }
  return `<span${id ? ` id="${esc(id)}"` : ''} class="${className}">${image}${initial(user?.nickname || '?')}</span>`;
};
function profileAgeMarkup(profile) {
  const age = Number(profile?.age);
  const ageLabel =
    Number.isInteger(age) && age >= 16 && age <= 120
      ? `<strong>${age}</strong><span>éves</span>`
      : '<span>Életkor nincs megadva</span>';
  return `<span class="profile-age"><i class="fa-solid fa-cake-candles" aria-hidden="true"></i>${ageLabel}</span>`;
};
const localeOf = () =>
  window.KiMitHozI18n?.locale() ||
  { hu: 'hu-HU', en: 'en-US', de: 'de-DE' }[allapot.user?.settings?.language] ||
  'hu-HU';
const dateLabel = (d) =>
  new Intl.DateTimeFormat(localeOf(), {
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(d));
const dateValue = (d) => {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
};
let toastTimer;
let discoveryMap;
let partyLocationMap;
let partyLocationMarker;
let partyChatTimer;
let partyMusicTimer;
let partyChatTrackedPartyId = null;
let partyChatSnapshotReady = false;
let partyChatKnownMessageIds = new Set();
let partyChatHasUnread = false;
let presenceTimer;
let notificationTimer;
let youtubeApiPromise;
let youtubePlayerInstance;
let youtubePlayerGeneration = 0;
let partyChatLoading = false;
let reverseLookupAt = 0;
let galleryObjectUrls = [];
// Közös JSON/API kliens: Bearer tokent csatol és olvasható hibát dob.
// Így minden kérés ugyanúgy kezeli a hitelesítést és a szerver hibaválaszait.
async function api(path, options = {}) {
  const isMultipart = options.body instanceof FormData;
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: {
      ...(!isMultipart ? { 'Content-Type': 'application/json' } : {}),
      ...(allapot.token ? { Authorization: `Bearer ${allapot.token}` } : {}),
      ...options.headers,
    },
  });
  const responseText = await response.text();
  let data = {};
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (_error) {
    data.message = `A szerver nem JSON választ adott (HTTP ${response.status}).`;
  }
  if (!response.ok) {
    if (
      (response.status === 401 ||
        (response.status === 403 && /kitiltott/i.test(data.message || ''))) &&
      allapot.token
    )
      logout(false);
    throw new Error(data.message || `Szerverhiba (HTTP ${response.status}).`);
  }
  return data;
}
// Rövid, közös visszajelzés a sikeres műveletekhez és hibákhoz.
// Rövid ideig látható üzenet a sikeres műveletekhez és a hibákhoz.
function toast(message, error = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('error', error);
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3000);
}
function logout(message = true) {
  clearInterval(presenceTimer);
  clearInterval(notificationTimer);
  presenceTimer = null;
  notificationTimer = null;
  allapot.token = null;
  allapot.user = null;
  localStorage.removeItem('KiMitHoz-token');
  $('#app-shell').classList.add('hidden');
  $('#auth-screen').classList.remove('hidden');
  if (message) toast('Sikeresen kijelentkeztél.');
}
function syncThemeToggle(theme) {
  const dark = theme === 'dark' || theme === 'contrast-dark';
  $('#theme-toggle').innerHTML = `<i class="fa-solid ${dark ? 'fa-sun' : 'fa-moon'}"></i>`;
  $('#theme-toggle').setAttribute(
    'aria-label',
    dark ? 'Világos mód bekapcsolása' : 'Sötét mód bekapcsolása'
  );
}
const defaultThemeColors = {
  light: {
    primary: '#6746e8',
    accent: '#d7f36b',
    background: '#f7f5fc',
    selection: '#f0ecff',
    field: '#ffffff',
  },
  dark: {
    primary: '#8a6cff',
    accent: '#d7f36b',
    background: '#14111f',
    selection: '#332b4b',
    field: '#2b253b',
  },
  contrast: {
    primary: '#000000',
    accent: '#ffeb00',
    background: '#ffffff',
    selection: '#ffeb00',
    field: '#ffffff',
  },
  'contrast-dark': {
    primary: '#ffeb00',
    accent: '#ffffff',
    background: '#000000',
    selection: '#202020',
    field: '#101010',
  },
};
const themePresets = {
  light: [
    {
      name: 'Ibolya',
      primary: '#6746e8',
      accent: '#d7f36b',
      background: '#f7f5fc',
      selection: '#f0ecff',
      field: '#ffffff',
    },
    {
      name: 'Óceán',
      primary: '#1677a8',
      accent: '#78dfcf',
      background: '#f2f9fc',
      selection: '#dceff7',
      field: '#f8fcff',
    },
    {
      name: 'Erdő',
      primary: '#34765a',
      accent: '#c4e47b',
      background: '#f4f8f2',
      selection: '#e1efdf',
      field: '#fbfdf8',
    },
    {
      name: 'Naplemente',
      primary: '#c05a36',
      accent: '#ffd084',
      background: '#fff7f1',
      selection: '#f9e6d9',
      field: '#fffaf6',
    },
    {
      name: 'Rózsa',
      primary: '#b34277',
      accent: '#f3a5bd',
      background: '#fff5f8',
      selection: '#f9e1eb',
      field: '#fff9fb',
    },
  ],
  dark: [
    {
      name: 'Ibolya',
      primary: '#8a6cff',
      accent: '#d7f36b',
      background: '#14111f',
      selection: '#332b4b',
      field: '#2b253b',
    },
    {
      name: 'Óceán',
      primary: '#58b6e2',
      accent: '#78dfcf',
      background: '#101a23',
      selection: '#1e3545',
      field: '#1a2c39',
    },
    {
      name: 'Erdő',
      primary: '#75c99a',
      accent: '#c4e47b',
      background: '#111b17',
      selection: '#243a2d',
      field: '#1b2c22',
    },
    {
      name: 'Naplemente',
      primary: '#f08a62',
      accent: '#ffd084',
      background: '#211713',
      selection: '#43291f',
      field: '#34231c',
    },
    {
      name: 'Rózsa',
      primary: '#e47eaa',
      accent: '#f3a5bd',
      background: '#20131b',
      selection: '#402536',
      field: '#35202a',
    },
  ],
  contrast: [
    {
      name: 'Kontraszt',
      primary: '#000000',
      accent: '#ffeb00',
      background: '#ffffff',
      selection: '#ffeb00',
      field: '#ffffff',
    },
  ],
  'contrast-dark': [
    {
      name: 'Kontraszt – fekete háttér',
      primary: '#ffeb00',
      accent: '#ffffff',
      background: '#000000',
      selection: '#202020',
      field: '#101010',
    },
  ],
};
function colorsForThemeSwitch(theme, currentTheme, colors) {
  if (theme === 'contrast' || theme === 'contrast-dark')
    return { ...defaultThemeColors[theme] };
  if (currentTheme === 'contrast' || currentTheme === 'contrast-dark')
    return { ...defaultThemeColors[theme] };
  const presetIndex = (themePresets[currentTheme] || []).findIndex(
    (preset) => preset.primary.toLowerCase() === colors.primary?.toLowerCase()
  );
  if (presetIndex !== -1 && themePresets[theme]?.[presetIndex])
    return themePresets[theme][presetIndex];
  return {
    ...defaultThemeColors[theme],
    primary: colors.primary || defaultThemeColors[theme].primary,
    accent: colors.accent || defaultThemeColors[theme].accent,
  };
}
// A felhasználó által választott színeket CSS-változóként alkalmazza az egész oldalon.
function applyThemeColors(themeOverride, colorOverrides = {}) {
  const theme = themeOverride || allapot.user?.settings?.theme || 'light';
  const colors = {
    ...defaultThemeColors[theme],
    ...(allapot.user?.settings?.colors || {}),
    ...colorOverrides,
  };
  document.body.classList.toggle('dark', theme === 'dark' || theme === 'contrast-dark');
  document.body.classList.toggle('contrast', theme === 'contrast');
  document.body.classList.toggle('contrast-dark', theme === 'contrast-dark');
  document.body.style.setProperty('--primary', colors.primary);
  document.body.style.setProperty(
    '--primary-hover',
    `color-mix(in srgb, ${colors.primary} 82%, #000)`
  );
  document.body.style.setProperty('--accent-strong', colors.primary);
  document.body.style.setProperty('--selection-outline', colors.accent);
  document.body.style.setProperty('--paper', colors.background);
  document.body.style.setProperty('--surface', colors.selection);
  document.body.style.setProperty('--field', colors.field || colors.selection);
}
function showApp() {
  $('#auth-screen').classList.add('hidden');
  $('#auth-background-video').pause();
  $('#app-shell').classList.remove('hidden');
  $('#sidebar-name').textContent = allapot.user.nickname;
  $('#sidebar-username').textContent = `@${allapot.user.username}`;
  $('#sidebar-avatar').outerHTML = avatarMarkup(allapot.user, 'avatar', 'sidebar-avatar');
  $('#admin-nav-link').classList.toggle('hidden', allapot.user.role !== 'admin');
  document.body.classList.toggle('dark', allapot.user.settings?.theme === 'dark');
  applyThemeColors();
  document.documentElement.lang =
    { hu: 'hu', en: 'en', de: 'de' }[allapot.user.settings?.language] || 'hu';
  window.KiMitHozI18n?.nyelvBeallitasa(allapot.user.settings?.language || 'hu');
  syncThemeToggle(allapot.user.settings?.theme);
}
function renderOnlineFriendsCount(count = allapot.onlineFriends) {
  const label = $('#online-friends-count');
  if (!label) return;
  const language = allapot.user?.settings?.language || 'hu';
  label.textContent = language === 'en'
    ? `${count} friend${count === 1 ? '' : 's'} online right now.`
    : language === 'de'
      ? `${count} ${count === 1 ? 'Freund ist' : 'Freunde sind'} gerade online.`
      : `Jelenleg ${count} barátod van online.`;
}
async function sendPresenceHeartbeat() {
  if (!allapot.token || !allapot.user) return;
  try {
    const result = await api('/users/presence', { method: 'POST' });
    allapot.onlineFriends = result.onlineFriends;
    renderOnlineFriendsCount();
  } catch (_error) {
    // A következő heartbeat újrapróbálja; a jelenlét nem akadályozhatja az alkalmazás használatát.
  }
}
function startPresenceHeartbeat() {
  clearInterval(presenceTimer);
  sendPresenceHeartbeat();
  presenceTimer = setInterval(sendPresenceHeartbeat, 30 * 1000);
  clearInterval(notificationTimer);
  const refreshNotifications = async () => {
    if (!allapot.token) return;
    try {
      const notes = await api('/notifications');
      allapot.notifications = notes.notifications;
      $('#notification-count').textContent = notes.unread;
      $('#notification-count').classList.toggle('hidden', !notes.unread);
      $('#notification-dot').classList.toggle('hidden', !notes.unread);
      if (allapot.view === 'notifications') $('#page-content').innerHTML = notificationsPage();
    } catch (_error) {
      // A következő ciklus újrapróbálja; az értesítéspoll nem akadályozhatja a használatot.
    }
  };
  refreshNotifications();
  notificationTimer = setInterval(refreshNotifications, 60 * 1000);
}
// A belépés/regisztráció fülek között vált, és beállítja a szükséges űrlapmezőket.
function setAuthMode(mode) {
  allapot.authMode = mode;
  $$('.auth-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.auth === mode));
  const reg = mode === 'register';
  [
    'nickname-field',
    'username-field',
    'birth-date-field',
    'identity-document-field',
    'face-photo-field',
  ].forEach((id) => $(`#${id}`).classList.toggle('hidden', !reg));
  ['nickname', 'username', 'birthDate', 'identityDocument', 'facePhoto'].forEach((name) => {
    $('#auth-form').elements[name].required = reg;
  });
  const today = new Date();
  const dateBound = (yearsAgo) => {
    const date = new Date(today);
    date.setFullYear(date.getFullYear() - yearsAgo);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  $('#auth-form').elements.birthDate.min = dateBound(120);
  $('#auth-form').elements.birthDate.max = dateBound(16);
  $('#auth-title').textContent = reg ? 'Kezdődjön a közös sztori.' : 'Jó, hogy itt vagy.';
  $('#auth-subtitle').textContent = reg
    ? 'Add meg a születési dátumod, töltsd fel a kért képeket; a kérelmedről az oldalon kapsz visszajelzést.'
    : 'Jelentkezz be, és nézd meg, mi készül.';
  $('#auth-eyebrow').textContent = reg ? 'CSATLAKOZZ A KÖZÖSSÉGHEZ' : 'ÜDV ÚJRA ITTHON';
  $('#auth-submit').innerHTML = `${reg ? 'Fiók létrehozása' : 'Bejelentkezés'} <span>→</span>`;
}
const statusOf = (party) =>
  party.members?.find((m) => (m.user?._id || m.user)?.toString() === allapot.user.id)?.status;
// Frissíti a kezdőképernyőhöz szükséges bulikat, ismerősöket és értesítéseket.
async function refreshData() {
  const [mine, friends, notes] = await Promise.all([
    api('/parties/mine'),
    api('/users/friends'),
    api('/notifications'),
  ]);
  allapot.parties = mine.parties;
  allapot.friends = friends.friends;
  allapot.requests = friends.requests;
  allapot.notifications = notes.notifications;
  allapot.onlineFriends = friends.onlineFriends || 0;
  renderOnlineFriendsCount();
  $('#notification-count').textContent = notes.unread;
  $('#notification-count').classList.toggle('hidden', !notes.unread);
  $('#notification-dot').classList.toggle('hidden', !notes.unread);
}
const appViews = new Set([
  'home',
  'parties',
  'music',
  'discover',
  'archive',
  'friends',
  'notifications',
  'profile',
  'friend-profile',
  'party-detail',
]);
// A böngésző előzményébe menthető útvonaladatokat állítja össze.
function currentRoute() {
  return {
    app: 'kimithoz',
    view: allapot.view,
    partyId: allapot.view === 'party-detail' ? allapot.activeParty?._id || null : null,
    profileId:
      allapot.view === 'friend-profile'
        ? allapot.viewedProfile?.id || allapot.viewedProfile?._id || null
        : null,
    chatMessageId: allapot.view === 'party-detail' ? allapot.pendingChatMessageId || null : null,
  };
}
function saveRoute(mode = 'push') {
  const route = currentRoute();
  const previous = history.state;
  if (
    mode === 'push' &&
    previous?.app === route.app &&
    previous.view === route.view &&
    previous.partyId === route.partyId &&
    previous.profileId === route.profileId &&
    previous.chatMessageId === route.chatMessageId
  )
    return;
  history[`${mode}State`](route, '', location.href);
}
// Nézetváltáskor frissíti a címsor-előzményt, majd újrarajzolja az oldalt.
async function navigateView(view, mode = 'push') {
  if (!appViews.has(view)) return;
  allapot.view = view;
  if (view !== 'party-detail') allapot.pendingChatMessageId = null;
  saveRoute(mode);
  $('.sidebar').classList.remove('open');
  try {
    await render();
  } catch (error) {
    toast(error.message || 'Az oldal betöltése nem sikerült.', true);
    return;
  }
  if (view === 'notifications')
    api('/notifications/read', { method: 'PATCH' })
      .then(refreshData)
      .then(render)
      .catch(() => {});
}
// Visszaállítja az előzményekből kapott oldalt és szükség esetén újra lekéri az adatokat.
async function restoreRoute(route) {
  if (!allapot.user) return;
  if (!route || route.app !== 'kimithoz' || !appViews.has(route.view)) {
    allapot.view = 'home';
    allapot.activeParty = null;
    allapot.viewedProfile = null;
    allapot.pendingChatMessageId = null;
    saveRoute('replace');
    await render();
    return;
  }
  try {
    if (route.view === 'party-detail') {
      if (!route.partyId) throw new Error('A buli nem található.');
      const { party } = await api(`/parties/${encodeURIComponent(route.partyId)}`);
      allapot.activeParty = party;
      allapot.pendingChatMessageId = route.chatMessageId || null;
    } else if (route.view === 'friend-profile') {
      if (!route.profileId) throw new Error('A profil nem található.');
      const { user } = await api(`/users/${encodeURIComponent(route.profileId)}`);
      allapot.viewedProfile = user;
      allapot.pendingChatMessageId = null;
    } else {
      allapot.pendingChatMessageId = null;
    }
    allapot.view = route.view;
    await render();
    if (route.view === 'notifications')
      api('/notifications/read', { method: 'PATCH' })
        .then(refreshData)
        .then(render)
        .catch(() => {});
  } catch (error) {
    allapot.view = 'home';
    allapot.activeParty = null;
    allapot.viewedProfile = null;
    allapot.pendingChatMessageId = null;
    saveRoute('replace');
    await render();
    toast(error.message, true);
  }
}
function heading(k, t, d, a = '') {
  return `<div class="page-heading"><div><span class="greeting-kicker">${k}</span><h1>${t}</h1><p>${d}</p></div>${a}</div>`;
}
function empty(icon, title, text, button = '') {
  return `<div class="empty-state"><div class="empty-icon">${icon}</div><h3>${title}</h3><p>${text}</p>${button}</div>`;
}
function productFinderWidget(partyId, canAddToList = false) {
  const money = (amount) => `${new Intl.NumberFormat(localeOf()).format(Math.round(amount))} Ft`;
  const when = (value) => value
    ? new Intl.DateTimeFormat(localeOf(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
    : 'nincs friss adat';
  const sourceNotice = allapot.productStatus?.sourceError
    ? `<div class="product-source-notice"><strong>Az adatforrás beállítása hibás.</strong><p>${esc(allapot.productStatus.sourceError)}</p></div>`
    : !allapot.productStatus?.sourceConfigured
    ? '<div class="product-source-notice"><strong>A külső adatforrás még nincs összekapcsolva.</strong><p>A rendszer nem használ kitalált árakat és nem olvas nem dokumentált webes végpontokat. Amint hivatalos, géppel olvasható GVH- vagy áruházi feed van beállítva, az új adatok automatikusan bekerülnek.</p><a href="https://arfigyelo.gvh.hu/" target="_blank" rel="noopener noreferrer">GVH Árfigyelő megnyitása ↗</a></div>'
    : `<div class="product-source-note">A termékadatokat először a mentett katalógusból keressük. ${allapot.productStatus.totalProducts || 0} ellenőrzött ajánlat · <a href="https://arfigyelo.gvh.hu/" target="_blank" rel="noopener noreferrer">GVH Árfigyelő ↗</a></div>`;
  const results = allapot.productResults.map((product) => {
    const image = product.offers.find((offer) => offer.imageUrl)?.imageUrl;
    const offers = product.offers.map((offer) => `<li class="product-offer-row ${offer.isCheapest ? 'is-best' : ''}"><div class="product-offer-store"><span class="store-mark">${esc(offer.storeName.slice(0, 1))}</span><span><strong>${esc(offer.storeName)}</strong><small>${esc([offer.brand, offer.packageSize].filter(Boolean).join(' · ') || offer.name)} · ${offer.source === 'gvh' ? 'GVH Árfigyelő' : 'áruházi feed'} · ${when(offer.lastUpdatedAt)}</small></span></div><div class="product-offer-price"><strong>${money(offer.price)}</strong>${offer.promoPrice != null && offer.promoPrice < offer.regularPrice ? `<small class="product-old-price">${money(offer.regularPrice)}</small>` : ''}<button type="button" class="button button-outline button-small" data-action="open-price-watch" data-party="${esc(partyId)}" data-product="${esc(offer.id)}" data-name="${esc(offer.name)}" data-price="${offer.price}">Árfigyelő</button></div></li>`).join('');
    return `<article class="product-result-card"><div class="product-result-heading">${image ? `<img src="${esc(image)}" alt="${esc(product.name)}" loading="lazy">` : '<span class="product-image-placeholder"><i class="fa-solid fa-basket-shopping" aria-hidden="true"></i></span>'}<div><h2>${esc(product.name)}</h2><p>${esc([product.brand, product.packageSize].filter(Boolean).join(' · ') || 'Termékárak üzletenként')}</p><small>Legutóbb frissítve: ${when(product.lastUpdatedAt)}</small></div><strong class="product-from-price">${money(product.priceFrom)}<small> legalacsonyabb ár</small></strong></div><ul class="product-offer-list">${offers}</ul>${canAddToList ? `<button type="button" class="button button-lime button-small product-add-to-list" data-action="add-product-to-list" data-party="${esc(partyId)}" data-name="${esc(product.name)}">＋ Hozzáadás a Ki mit hoz? listához</button>` : ''}</article>`;
  }).join('');
  const watches = allapot.productWatches.map((watch) => `<article class="product-watch-row">${watch.imageUrl ? `<img src="${esc(watch.imageUrl)}" alt="" loading="lazy">` : '<span class="product-image-placeholder"><i class="fa-solid fa-bell" aria-hidden="true"></i></span>'}<div><strong>${esc(watch.name)}</strong><small>${esc(watch.storeName)} · célár: ${money(watch.targetPrice)} · most: ${money(watch.currentPrice)}</small></div><span class="watch-state ${watch.targetReached ? 'is-reached' : ''}">${watch.targetReached ? 'Célár elérve' : 'Figyelés aktív'}</span><button type="button" class="button button-outline button-small" data-action="remove-price-watch" data-watch="${esc(watch.id)}">Törlés</button></article>`).join('');
  const storeStatus = (allapot.productStatus?.stores || []).map((store) => `<span class="product-store-chip ${store.status === 'ok' ? 'is-ready' : ''}" title="${esc(store.error || '')}">${esc(store.name)}</span>`).join('');
  const storeNames = ['Tesco', 'Lidl', 'Penny', 'Aldi', 'Auchan', 'SPAR'];
  return `<div class="party-product-tools"><div class="product-section-heading"><div><span class="product-section-kicker">TERMÉKÁRAK</span><h2>Árösszehasonlítás</h2><p class="muted">Keress terméket, hasonlítsd össze az üzleteket, vagy állíts be célárat.</p></div><span class="product-watch-count">${allapot.productWatches.length}</span></div>${sourceNotice}<form id="product-search-form" class="product-search-form" data-party-id="${esc(partyId)}"><label class="sr-only" for="product-search-input">Terméknév vagy vonalkód</label><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i><input id="product-search-input" name="q" type="search" value="${esc(allapot.productQuery)}" maxlength="100" placeholder="Keress például tejre, kávéra vagy vonalkódra…" required><button class="button button-dark" type="submit" ${allapot.productSearchLoading ? 'disabled' : ''}>${allapot.productSearchLoading ? 'Keresés…' : 'Keresés'}</button></form><div class="product-source-footer"><span>Üzletek</span>${storeStatus || storeNames.map((name) => `<span class="product-store-chip">${esc(name)}</span>`).join('')}</div>${allapot.productSearchMessage ? `<p class="product-search-message" role="status">${esc(allapot.productSearchMessage)}</p>` : ''}<div class="product-results">${results || (allapot.productQuery && !allapot.productSearchLoading ? '<p class="product-empty">Ehhez a kereséshez nincs ellenőrzött ár a mentett katalógusban.</p>' : '<p class="product-empty">Keress a bulihoz kapcsolódó termékre, és válaszd hozzá a legjobb ajánlatot.</p>')}</div><div class="product-watchlist"><h3>Saját árfigyelőid</h3>${watches || '<p class="muted">Még nincs beállított árfigyelőd. Keress egy terméket, majd válaszd az Árfigyelő gombot.</p>'}</div></div>`;
}
async function searchProducts(query, partyId) {
  const trimmed = query.trim();
  if (!trimmed) return;
  allapot.productQuery = trimmed;
  allapot.productSearchMessage = '';
  allapot.productSearchLoading = true;
  await render();
  try {
    const barcode = /^\d{8,32}$/.test(trimmed) ? trimmed : '';
    const params = new URLSearchParams(barcode ? { barcode } : { q: trimmed });
    const result = await api(`/prices/search?${params}`);
    allapot.productResults = result.products || [];
    allapot.productStatus = {
      ...(allapot.productStatus || {}),
      sourceConfigured: result.sourceConfigured,
      sourceError: result.sourceError || '',
      stores: result.stores || allapot.productStatus?.stores || [],
      totalProducts: allapot.productStatus?.totalProducts || 0,
    };
    allapot.productSearchMessage = result.stale
      ? 'Az árak régebbi adatok; ellenőrizd az áruházban a vásárlás előtt.'
      : result.products?.length
        ? ''
        : result.sourceConfigured
          ? 'Nincs egyező termék a jelenlegi adatforrásokban.'
          : 'Nincs egyező mentett adat. Új termék csak hivatalos feed beállítása után tölthető be.';
  } catch (error) {
    allapot.productResults = [];
    allapot.productSearchMessage = error.message;
  } finally {
    allapot.productSearchLoading = false;
    await render();
  }
}
// Közös kártya a kezdőlapon, a bulilistában és a felfedezésnél.
function card(p) {
  const going = (p.members || []).filter((member) => member.status === 'going');
  return `<article class="party-card" data-party="${p._id}">
    <div class="party-cover" style="${partyGradientStyle(p)}">${p.coverImage ? `<img class="party-cover-image" src="${esc(p.coverImage)}" alt="${esc(p.title)} borítóképe" loading="lazy">` : ''}<span class="pill">${p.visibility === 'public' ? 'Nyilvános' : 'Meghívásos'}</span>${p.coverImage ? '' : '<span class="cover-emoji">🎉</span>'}</div>
    <div class="party-card-body"><h3>${userContentMarkup(p.title)}</h3><div class="party-meta"><span><i class="fa-solid fa-clock"></i> ${dateLabel(p.date)}</span><span><i class="fa-solid fa-location-dot"></i> ${userContentMarkup(p.location)}</span></div>
      <div class="party-bottom"><div class="mini-stack">${going
        .slice(0, 4)
        .map((member) => avatarMarkup(member.user, 'mini-avatar'))
        .join('')}</div><small>${going.length} / ${p.maxGuests} fő</small></div>
    </div>
  </article>`;
}
function partyGradientStyle(p) {
  const start = /^#[0-9a-fA-F]{6}$/.test(p?.cardGradientStart || '')
    ? p.cardGradientStart
    : '#654de6';
  const end = /^#[0-9a-fA-F]{6}$/.test(p?.cardGradientEnd || '')
    ? p.cardGradientEnd
    : '#9767dd';
  return `--party-gradient-start:${start};--party-gradient-end:${end}`;
}
// A kezdőoldal tartalmát az aktuális bulikból és értesítésekből állítja össze.
function homePage() {
  const upcoming = allapot.parties
    .filter((party) => new Date(party.date) > new Date() && statusOf(party) !== 'declined')
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  const nextParty = upcoming[0];
  const hero = `<section class="hero-card"><div class="hero-copy">
    <span class="eyebrow">${nextParty ? 'A KÖVETKEZŐ PROGRAMOD' : 'LEGYEN EBBŐL VALAMI'}</span>
    <h2>${nextParty ? userContentMarkup(nextParty.title) : 'A jó esték egy ötlettel kezdődnek.'}</h2>
    <p>${nextParty ? `${dateLabel(nextParty.date)} · ${userContentMarkup(nextParty.location)}` : 'Hívd össze a barátaid, és tervezzétek meg együtt.'}</p>
    <button class="button button-dark button-small" ${nextParty ? `data-action="view-party" data-party="${nextParty._id}"` : 'data-action="create"'}>${nextParty ? 'Részletek megnyitása' : 'Kezdjük el'} →</button>
  </div><span class="hero-shape"></span><span class="hero-emoji">${nextParty ? '🎉' : '🪩'}</span></section>`;
  const stats = `<div class="stats-grid">
    <button type="button" class="stat-card" data-view="parties" aria-label="Közelgő bulik megnyitása"><span class="stat-icon"><i class="fa-solid fa-martini-glass-citrus"></i></span><span><strong>${upcoming.length}</strong><small>Közelgő buli</small></span></button>
    <button type="button" class="stat-card" data-view="friends" aria-label="Barátok megnyitása"><span class="stat-icon"><i class="fa-solid fa-user-friends"></i></span><span><strong>${allapot.friends.length}</strong><small>Barátod van itt</small></span></button>
    <button type="button" class="stat-card" data-view="notifications" aria-label="Értesítések megnyitása"><span class="stat-icon"><i class="fa-solid fa-bell"></i></span><span><strong>${allapot.notifications.filter((item) => !item.read).length}</strong><small>Új értesítés</small></span></button>
  </div>`;
  const partyList = upcoming.length
    ? upcoming.slice(0, 3).map(card).join('')
    : empty(
        '🪩',
        'Még nincs programod',
        'Hozz létre egy bulit, vagy nézz körül a nyilvános események között.',
        '<button class="button button-lime button-small" data-view="discover">Események felfedezése</button>'
      );

  const approvalNotice =
    allapot.user.verificationReviewedAt && allapot.user.verificationStatus === 'approved'
      ? '<section class="surface-card" role="status"><strong>Elfogadtuk a regisztrációs kérelmedet.</strong><p class="muted">A fiókodat most már teljes körűen használhatod.</p></section>'
      : '';
  return `${heading('A TE KÖVETKEZŐ JÓ ESTÉD', `Szia, ${esc(allapot.user.nickname)}!`, 'Készen állsz valami emlékezetesre?', '<button class="button button-dark" data-action="create">＋ Buli szervezése</button>')}${approvalNotice}${hero}${stats}<div class="section-row"><h2>Közelgő bulik</h2><button class="text-button" data-view="parties">Összes buli →</button></div><div class="party-grid">${partyList}</div>`;
}

// A saját és meghívásos bulik listájának oldalát állítja össze.
function partiesPage() {
  const parties = allapot.parties.filter(
    (party) => statusOf(party) !== 'declined' || party.host?._id === allapot.user.id
  );
  const content = parties.length
    ? parties.map(card).join('')
    : empty(
        '<i class="fa-solid fa-calendar-xmark"></i>',
        'Még üres a naptárad',
        'Szervezz egy bulit, vagy csatlakozz meghívóval.',
        '<button class="button button-lime button-small" data-action="join-code">Meghívókód megadása</button>'
      );

  return `${heading('A TI TERVEITEK', 'Bulijaim', 'Minden meghívásod és szervezésed egy helyen.', '<button class="button button-dark" data-action="create">＋ Új buli</button>')}<div class="party-grid">${content}</div>`;
}

function youtubePlayer(track) {
  if (!track || !/^[A-Za-z0-9_-]{11}$/.test(track.videoId || '')) return '';
  const origin = /^https?:$/.test(location.protocol)
    ? `&origin=${encodeURIComponent(location.origin)}`
    : '';
  return `<div class="music-player"><iframe id="youtube-player" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(track.videoId)}?autoplay=1&rel=0&enablejsapi=1${origin}" title="${esc(track.title)} – ${esc(track.artist)}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
}

function musicPlayerBlock(track) {
  return `<div class="music-player-block">${youtubePlayer(track)}<p class="music-provider-note">A keresést a YouTube Data API végzi, a lejátszás pedig beágyazott YouTube-lejátszóban történik.</p></div>`;
}

function loadYouTubeIframeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (youtubeApiPromise) return youtubeApiPromise;
  youtubeApiPromise = new Promise((resolve, reject) => {
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        previousCallback?.();
      } finally {
        resolve(window.YT);
      }
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => {
      youtubeApiPromise = null;
      reject(new Error('A YouTube-lejátszó betöltése nem sikerült.'));
    };
    document.head.append(script);
  });
  return youtubeApiPromise;
}

async function playNextMusicTrack(generation) {
  const current = allapot.playingTrack;
  if (!current || generation !== youtubePlayerGeneration) return;
  const queue =
    current.scope === 'personal'
      ? allapot.musicPlaylists.find((playlist) => playlist._id === current.playlistId)?.tracks || []
      : allapot.activeParty?._id === current.partyId
        ? allapot.activeParty.musicPlaylist?.tracks || []
        : [];
  const currentIndex = queue.findIndex(
    (track) => String(track._id) === String(current.trackId)
  );
  const queueIndex =
    currentIndex < 0 ? queue.findIndex((track) => track.videoId === current.videoId) : currentIndex;
  const nextTrack = queueIndex < 0 ? null : queue[queueIndex + 1];
  let selectedTrack = nextTrack;
  if (current.shuffle && queue.length > 1) {
    let remaining = (current.shuffleRemaining || []).filter((id) =>
      queue.some((track) => String(track._id) === String(id))
    );
      if (!remaining.length) remaining = shuffledTrackIds(queue, current.trackId);
    const nextId = remaining.shift();
    selectedTrack = queue.find((track) => String(track._id) === nextId);
    current.shuffleRemaining = remaining;
  }
  if (!selectedTrack) {
    toast('Vége a műsorlistának.');
    return;
  }
  allapot.playingTrack = {
    ...selectedTrack,
    scope: current.scope,
    playlistId: current.playlistId,
    partyId: current.partyId,
    trackId: selectedTrack._id,
    shuffle: current.shuffle,
    shuffleRemaining: current.shuffleRemaining,
  };
  youtubePlayerInstance?.loadVideoById(selectedTrack.videoId);
}

function musicPlayerControls(track, { partyId = '', playlistId = '' } = {}) {
  const isShuffle = Boolean(track?.shuffle);
  return `<div class="music-player-controls"><button type="button" class="button button-outline button-small music-shuffle ${isShuffle ? 'active' : ''}" data-action="toggle-music-shuffle" data-party="${esc(partyId)}" data-playlist="${esc(playlistId)}" aria-pressed="${isShuffle}" title="Véletlenszerű lejátszás"><i class="fa-solid fa-shuffle" aria-hidden="true"></i><span>Shuffle ${isShuffle ? 'be' : 'ki'}</span></button></div>`;
}

function shuffledTrackIds(tracks, currentTrackId) {
  const ids = tracks
    .filter((track) => String(track._id) !== String(currentTrackId))
    .map((track) => String(track._id));
  for (let index = ids.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [ids[index], ids[swapIndex]] = [ids[swapIndex], ids[index]];
  }
  return ids;
}

async function initializeYouTubePlayer() {
  const track = allapot.playingTrack;
  if (!track || !$('#youtube-player')) return;
  const generation = ++youtubePlayerGeneration;
  try {
    const youtube = await loadYouTubeIframeApi();
    if (generation !== youtubePlayerGeneration || !$('#youtube-player')) return;
    youtubePlayerInstance = new youtube.Player('youtube-player', {
      events: {
        onStateChange: (event) => {
          if (event.data === youtube.PlayerState.ENDED) playNextMusicTrack(generation);
        },
      },
    });
  } catch (error) {
    if (generation === youtubePlayerGeneration) toast(error.message, true);
  }
}

function musicTrackRow(track, { partyId = '', playlistId = '', isHost = false } = {}) {
  const canDelete = playlistId || isHost || (track.addedBy?._id || track.addedBy)?.toString() === allapot.user.id;
  const canPlay = Boolean(playlistId || isHost);
  const playerContext = playlistId
    ? `data-player-scope="personal" data-player-playlist="${esc(playlistId)}"`
    : `data-player-scope="party" data-player-party="${esc(partyId)}"`;
  return `<article class="music-track-row">${track.thumbnail ? `<img class="music-thumbnail" src="${esc(track.thumbnail)}" alt="" loading="lazy">` : '<span class="music-thumbnail music-thumbnail-empty">♫</span>'}<div class="music-track-copy"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}${!playlistId && track.addedBy?.nickname ? ` · ${esc(track.addedBy.nickname)}` : ''}</small></div>${canPlay ? `<button type="button" class="button button-outline button-small" data-action="play-track" data-video-id="${esc(track.videoId)}" data-title="${esc(track.title)}" data-artist="${esc(track.artist)}" data-player-track="${esc(track._id)}" ${playerContext}>Lejátszás</button>` : ''}${canDelete ? `<button type="button" class="button button-outline button-small music-delete" data-action="delete-music-track" data-party="${esc(partyId)}" data-playlist="${esc(playlistId)}" data-track="${esc(track._id)}" aria-label="${esc(track.title)} törlése">×</button>` : ''}</article>`;
}

function musicSearchForm({ playlistId = '', partyId = '' } = {}) {
  return `<form id="music-search-form" class="music-search-form" data-playlist-id="${esc(playlistId)}" data-party-id="${esc(partyId)}"><label class="field">Zene keresése cím vagy előadó alapján<input name="query" type="search" minlength="2" maxlength="100" placeholder="Például: Queen – Don't Stop Me Now" required></label><button class="button button-dark" type="submit">Keresés</button></form><div id="music-search-results" class="music-search-results" aria-live="polite"></div>`;
}

function musicSearchResult(track, action) {
  return `<article class="music-track-row music-search-result">${track.thumbnail ? `<img class="music-thumbnail" src="${esc(track.thumbnail)}" alt="" loading="lazy">` : '<span class="music-thumbnail music-thumbnail-empty">♫</span>'}<div class="music-track-copy"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}</small></div><button type="button" class="button button-lime button-small" data-action="${action}" data-video-id="${esc(track.videoId)}" data-title="${esc(track.title)}" data-artist="${esc(track.artist)}" data-thumbnail="${esc(track.thumbnail || '')}">＋ Hozzáadás</button></article>`;
}

function updatePersonalPlaylistView(playlist) {
  const index = allapot.musicPlaylists.findIndex((item) => item._id === playlist._id);
  if (index >= 0) allapot.musicPlaylists[index] = playlist;
  const list = $('#personal-music-track-list');
  if (list && allapot.selectedMusicPlaylistId === playlist._id) {
    list.innerHTML = playlist.tracks
      .map((track) => musicTrackRow(track, { playlistId: playlist._id }))
      .join('');
    const count = $('#music-playlist-track-count');
    if (count) count.textContent = `${playlist.tracks.length} zeneszám`;
  }
  const sidebarCount = $(`[data-playlist-count="${CSS.escape(playlist._id)}"]`);
  if (sidebarCount) sidebarCount.textContent = String(playlist.tracks.length);
}

function musicPlaylistCardMarkup(playlist, selectedId) {
  return `<article class="music-playlist-card ${selectedId === playlist._id ? 'active' : ''}"><button type="button" class="music-playlist-select" data-action="select-music-playlist" data-playlist="${esc(playlist._id)}"><strong>${userContentMarkup(playlist.title)}</strong><small><span data-playlist-count="${esc(playlist._id)}">${playlist.tracks.length}</span> zeneszám</small></button><button type="button" class="music-playlist-delete" data-action="delete-music-playlist" data-playlist="${esc(playlist._id)}" aria-label="${esc(playlist.title)} törlése" title="Műsorlista törlése"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button></article>`;
}

function playlistInviteSection(playlist) {
  const invitedIds = new Set((playlist.sharedWith || []).map((entry) => (entry.user?._id || entry.user)?.toString()));
  const availableFriends = (allapot.friends || []).filter((friend) => !invitedIds.has(friend.id));
  const people = [
    `<div class="playlist-person" title="Te"><span class="playlist-person-avatar">${avatarMarkup(allapot.user, 'avatar playlist-member-avatar')}</span><small>Te</small></div>`,
    ...(playlist.sharedWith || []).map((entry) => {
      const user = entry.user || {};
      const userId = user._id || user;
      const label = user.nickname || 'Meghívott';
      return `<div class="playlist-person" title="${esc(label)}"><span class="playlist-person-avatar">${avatarMarkup(user, 'avatar playlist-member-avatar')}</span><small>${esc(label)}</small><button type="button" class="playlist-member-remove" data-action="revoke-playlist-invite" data-playlist="${esc(playlist._id)}" data-user="${esc(userId)}" aria-label="${esc(label)} eltávolítása" title="Hozzáférés visszavonása">×</button></div>`;
    }),
  ].join('');
  return `<section id="playlist-sharing" class="playlist-sharing"><div class="playlist-sharing-top"><div><strong>Résztvevők</strong><small>${(playlist.sharedWith || []).length ? 'A meghívottak hozzáadhatják ezt a listát a saját bulijaikhoz.' : 'Egyelőre csak te látod ezt a listát.'}</small></div><button type="button" class="button button-outline button-small playlist-invite-toggle" data-action="toggle-playlist-invite" aria-expanded="false">＋ Meghívás</button></div><div class="playlist-people">${people}</div><form id="playlist-invite-form" data-playlist-id="${esc(playlist._id)}" class="playlist-invite-form hidden"><label class="field">Ismerős kiválasztása<select name="userId" required ${availableFriends.length ? '' : 'disabled'}><option value="">${availableFriends.length ? 'Válassz ismerőst…' : 'Nincs még meghívható ismerősöd'}</option>${availableFriends.map((friend) => `<option value="${esc(friend.id)}">${esc(friend.nickname)} (@${esc(friend.username)})</option>`).join('')}</select></label><button class="button button-lime button-small" type="submit" ${availableFriends.length ? '' : 'disabled'}>Meghívó küldése</button></form></section>`;
}

function sharedPlaylistCard(playlist) {
  const hostedParties = (allapot.parties || []).filter(
    (party) => (party.host?._id || party.host)?.toString() === allapot.user.id
  );
  const tracks = Array.isArray(playlist.tracks) ? playlist.tracks : [];
  return `<article class="shared-playlist-card"><div class="shared-playlist-info"><strong>${userContentMarkup(playlist.title)}</strong><small>Megosztotta: ${esc(playlist.owner?.nickname || 'Ismerős')} · ${tracks.length} zeneszám</small></div>${hostedParties.length ? `<div class="shared-playlist-attach"><label class="field"><span class="sr-only">Buli kiválasztása</span><select data-shared-party-select="${esc(playlist._id)}"><option value="">Válassz saját bulit…</option>${hostedParties.map((party) => `<option value="${esc(party._id)}">${esc(party.title)}</option>`).join('')}</select></label><button type="button" class="button button-lime button-small" data-action="attach-shared-playlist" data-playlist="${esc(playlist._id)}">Hozzáadás</button></div>` : '<small class="muted">Szervezz egy bulit, és hozzáadhatod ezt a listát.</small>'}</article>`;
}

function musicPage() {
  const playlists = Array.isArray(allapot.musicPlaylists) ? allapot.musicPlaylists : [];
  const sharedPlaylists = Array.isArray(allapot.sharedMusicPlaylists)
    ? allapot.sharedMusicPlaylists
    : [];
  const selected = playlists.find(
    (playlist) => playlist._id === allapot.selectedMusicPlaylistId
  ) || playlists[0];
  const selectedTracks = Array.isArray(selected?.tracks) ? selected.tracks : [];
  const playlistCards = playlists
    .map((playlist) => musicPlaylistCardMarkup(playlist, selected?._id))
    .join('');
  const selectedPlaying =
    allapot.playingTrack?.scope === 'personal' && allapot.playingTrack.playlistId === selected?._id;
  const selectedContent = selected
    ? `<section class="surface-card music-library"><div class="music-section-head"><div><span class="greeting-kicker">SAJÁT MŰSORLISTA</span><h2>${userContentMarkup(selected.title)}</h2><p class="muted">A saját listád zenéit a bulidhoz is hozzáadhatod.</p></div><span id="music-playlist-track-count" class="gallery-count">${selectedTracks.length} zeneszám</span></div>${playlistInviteSection(selected)}${musicPlayerControls(selectedPlaying ? allapot.playingTrack : { shuffle: allapot.musicShuffle[`playlist:${selected._id}`] }, { playlistId: selected._id })}${selectedPlaying ? musicPlayerBlock(allapot.playingTrack) : ''}<div id="personal-music-track-list">${selectedTracks.map((track) => musicTrackRow(track, { playlistId: selected._id })).join('') || '<p class="muted">Még nincs zeneszám ebben a listában. Keress cím vagy előadó alapján!</p>'}</div><div class="music-search-block"><h3>Új zene hozzáadása</h3>${musicSearchForm({ playlistId: selected._id })}</div></section>`
    : empty('♫', 'Még nincs műsorlistád', 'Hozz létre egy saját listát, és keress bele zenéket.', '');
  return `${heading('A TE HANGULATOD', 'Zenék és műsorlisták', 'Készíts saját listákat, majd válaszd ki, melyik szóljon a buliban.')}
    <section class="music-library-layout"><aside class="surface-card music-playlists"><div class="music-section-head"><div><h2>Saját listáid</h2><p class="muted">A listák csak neked láthatók.</p></div></div><form id="music-playlist-form" class="music-create-form"><label class="field">Új műsorlista neve<input name="title" maxlength="80" placeholder="Például: Nyári kedvencek" required></label><button class="button button-lime button-small" type="submit">＋ Létrehozás</button></form><div class="spotify-connect-row"><span class="spotify-connect-status ${allapot.spotifyConnected ? 'connected' : ''}">${allapot.spotifyConnected ? 'Spotify csatlakoztatva' : 'Spotify-fiók nincs csatlakoztatva'}</span><button type="button" class="button button-outline button-small" data-action="connect-spotify">${allapot.spotifyConnected ? 'Újracsatlakoztatás' : 'Spotify csatlakoztatása'}</button></div><form id="music-import-form" class="music-import-form"><label class="field">Nyilvános playlist importálása YouTube-ról vagy Spotify-ról<input name="url" type="url" placeholder="Lejátszási lista linkje" required></label><button class="button button-outline button-small" type="submit"><i class="fa-solid fa-download" aria-hidden="true"></i> Importálás</button><small>YouTube-listák közvetlenül importálhatók (max. 100 szám). Spotify-listához csatlakoztasd a tulajdonos vagy egy közreműködő fiókját; Development mode esetén a tesztfelhasználók közé is add hozzá. Spotify-ról minden számot megkeresünk YouTube-on; csak a talált zenék kerülnek be.</small></form><div id="music-playlist-list">${playlistCards || '<p class="muted">A létrehozott listáid itt jelennek meg.</p>'}</div></aside><div class="music-library-main">${sharedPlaylists.length ? `<section class="surface-card shared-playlists"><div class="music-section-head"><div><h2>Veled megosztott listák</h2><p class="muted">Válassz egy bulit, hogy a listát hozzáadd a saját programodhoz.</p></div></div>${sharedPlaylists.map(sharedPlaylistCard).join('')}</section>` : ''}${selectedContent}</div></section>`;
}

function partyMusicContent(p) {
  const isHost = p.host?._id === allapot.user.id || (p.host?._id || p.host)?.toString() === allapot.user.id;
  const playlist = p.musicPlaylist;
  const isPlayingParty =
    allapot.playingTrack?.scope === 'party' && allapot.playingTrack.partyId === p._id;
  const accessiblePlaylists = [
    ...(allapot.musicPlaylists || []).map((item) => ({ ...item, sharedOwner: '' })),
    ...(allapot.sharedMusicPlaylists || []).map((item) => ({
      ...item,
      sharedOwner: item.owner?.nickname || 'Ismerős',
    })),
  ];
  const choosePlaylist = isHost
    ? `<form id="party-music-playlist-form" class="music-attach-form" data-party-id="${esc(p._id)}"><label class="field">Műsorlista kiválasztása<select id="party-music-playlist" name="playlistId"><option value="">Válassz listát…</option>${accessiblePlaylists.map((item) => `<option value="${esc(item._id)}" ${playlist?.sourcePlaylistId === item._id ? 'selected' : ''}>${esc(item.title)}${item.sharedOwner ? ` · megosztotta: ${esc(item.sharedOwner)}` : ''}</option>`).join('')}</select></label>${playlist ? '<button type="button" class="button button-outline button-small" data-action="detach-party-playlist" data-party="' + esc(p._id) + '">Leválasztás</button>' : ''}</form>${accessiblePlaylists.length ? '' : '<p class="muted">Előbb hozz létre saját listát a <button type="button" class="text-button" data-view="music">Zenék</button> fülön, vagy kérj megosztást egy ismerőstől.</p>'}`
    : '';
  const contents = playlist
    ? `<div class="music-section-head"><div><h3>${userContentMarkup(playlist.title)}</h3><p class="muted">A házigazda lejátszhatja, a résztvevők pedig a sor végére tehetnek zenét.</p></div><span class="gallery-count" data-music-count>${playlist.tracks.length} / 250</span></div>${isHost ? musicPlayerControls(isPlayingParty ? allapot.playingTrack : { shuffle: allapot.musicShuffle[`party:${p._id}`] }, { partyId: p._id }) : ''}${isPlayingParty && isHost ? musicPlayerBlock(allapot.playingTrack) : ''}<div id="party-music-track-list" class="music-track-list">${playlist.tracks.map((track) => musicTrackRow(track, { partyId: p._id, isHost })).join('') || '<p class="muted">Még nincs zeneszám. Keressetek zenét a sorhoz!</p>'}</div><div class="music-search-block"><h3>Következő zene hozzáadása</h3>${musicSearchForm({ partyId: p._id })}</div>`
    : `<div class="music-empty-state"><span aria-hidden="true">♫</span><div><strong>Még nincs közös műsorlista</strong><p class="muted">${isHost ? 'Válassz egyet a saját listáid közül.' : 'A házigazda még nem választott műsorlistát.'}</p></div></div>`;
  return `<div class="party-chat-heading"><div><h2>Közös zene</h2><p class="muted">${isHost ? 'A lejátszás ezen az eszközön szól.' : 'Közös sor a buli résztvevőinek.'}</p></div><span class="chat-live-indicator">● Frissül</span></div>${choosePlaylist}<div id="party-music-queue">${playlist ? contents : ''}</div>`;
}

async function refreshPartyMusic(partyId) {
  if (
    allapot.view !== 'party-detail' ||
    allapot.activeParty?._id !== partyId ||
    $('#music-search-form')?.elements.query.value ||
    $('#music-search-results')?.childElementCount ||
    document.activeElement?.matches('#music-search-form input')
  )
    return;
  try {
    const previousPlaylist = allapot.activeParty.musicPlaylist;
    const { musicPlaylist } = await api(`/parties/${encodeURIComponent(partyId)}/music`);
    if (allapot.view !== 'party-detail' || allapot.activeParty?._id !== partyId) return;
    allapot.activeParty.musicPlaylist = musicPlaylist;
    const content = $('#party-music-content');
    if (!content) return;
    if (
      musicPlaylist?.title &&
      previousPlaylist?.title === musicPlaylist.title &&
      String(previousPlaylist.sourcePlaylistId) === String(musicPlaylist.sourcePlaylistId)
    ) {
      const tracks = $('#party-music-track-list', content);
      if (tracks)
        tracks.innerHTML =
          musicPlaylist.tracks
            .map((track) =>
              musicTrackRow(track, {
                partyId,
                isHost:
                  allapot.activeParty.host?._id === allapot.user.id ||
                  (allapot.activeParty.host?._id || allapot.activeParty.host)?.toString() ===
                    allapot.user.id,
              })
            )
            .join('') || '<p class="muted">Még nincs zeneszám. Keressetek zenét a sorhoz!</p>';
      const counter = $('[data-music-count]', content);
      if (counter) counter.textContent = `${musicPlaylist.tracks.length} / 250`;
    } else {
      content.innerHTML = partyMusicContent(allapot.activeParty);
    }
  } catch (_error) {
    // A felület maradjon használható akkor is, ha az időszakos frissítés átmenetileg hibázik.
  }
}
// Betölti és megjeleníti a lezárt bulikhoz tartozó emlékképeket.
async function archivePage() {
  const { parties } = await api('/parties/archive');
  allapot.archivedParties = parties;
  const content = parties.length
    ? parties
        .map((party) => {
          const images = party.galleryImages || [];
          return `<article class="archive-card"><div class="archive-card-head">${party.coverImage ? `<img src="${esc(party.coverImage)}" alt="" loading="lazy">` : '<span aria-hidden="true">🎉</span>'}<div><h2>${userContentMarkup(party.title)}</h2><p>${dateLabel(party.date)} · ${userContentMarkup(party.location)}</p><small>${images.length} / 30 kép · ${esc(party.host?.nickname || '')}</small></div></div>${images.length ? `<div class="party-gallery-grid">${images.map((image) => `<button type="button" class="gallery-photo" data-action="preview-gallery-image" aria-label="${esc(party.title)} – kép megnyitása"><img data-gallery-image="/parties/${encodeURIComponent(party._id)}/gallery/${encodeURIComponent(image._id)}/image" alt="${esc(party.title)} – feltöltött emlék" loading="lazy"></button>`).join('')}</div>` : '<p class="archive-no-images">Ehhez a bulihoz nem került fel kép.</p>'}</article>`;
        })
        .join('')
    : empty(
        '<i class="fa-solid fa-box-archive"></i>',
        'Még nincs archivált buli',
        'A bulik a dátumuk után egy héttel kerülnek ide a képeikkel együtt.'
      );
  return `${heading('KÖZÖS EMLÉKEK', 'Galéria', 'A lezárult bulik és a hozzájuk feltöltött képek egy helyen.')}<div class="archive-grid">${content}</div>`;
}
function releaseGalleryObjectUrls() {
  galleryObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  galleryObjectUrls = [];
}
async function loadGalleryImages() {
  await Promise.all(
    $$('[data-gallery-image]').map(async (image) => {
      try {
        const response = await fetch(`/api${image.dataset.galleryImage}`, {
          headers: { Authorization: `Bearer ${allapot.token}` },
        });
        if (!response.ok) return image.classList.add('gallery-image-error');
        const url = URL.createObjectURL(await response.blob());
        galleryObjectUrls.push(url);
        image.src = url;
      } catch (_error) {
        image.classList.add('gallery-image-error');
      }
    })
  );
}
// Lekéri a nyilvános eseményeket, amelyeket a térképen és a listában mutatunk meg.
async function discoverPage() {
  const { parties } = await api('/parties/discover');
  allapot.discoverParties = parties;
  const partyCards = parties.length
    ? parties.map(card).join('')
    : empty(
        '⌖',
        'Most nincs nyilvános buli',
        'Hozd létre te az elsőt.',
        '<button class="button button-lime button-small" data-action="create">Buli szervezése</button>'
      );

  return `${heading('KÖZELI ÉLMÉNYEK', 'Felfedezés', 'Nyilvános események, új emberek, jó történetek.')}
    <div class="search-row"><input id="invite-code" class="search-input" placeholder="Meghívókód…"><button class="button button-dark" data-action="join-code">Csatlakozás</button></div>
    <section class="map-panel"><div class="map-heading"><div><strong>Bulik a térképen</strong><small>Csak a nyilvános események helyszíne látható.</small></div><span class="map-count">${parties.filter((party) => party.coordinates?.lat != null && party.coordinates?.lng != null).length} helyszín</span></div><div id="discover-map" class="map-canvas" aria-label="Nyilvános bulik térképe"></div></section>
    <div class="section-row"><h2>Nyilvános bulik</h2></div><div class="party-grid">${partyCards}</div>`;
}

function mapStyleForTheme() {
  return `https://tiles.openfreemap.org/styles/${document.body.classList.contains('dark') ? 'dark' : 'positron'}`;
}
function applyMapTheme() {
  const style = mapStyleForTheme();
  if (discoveryMap) discoveryMap.setStyle(style);
  if (partyLocationMap) partyLocationMap.setStyle(style);
}
// A felfedező térképre kizárólag a nyilvános API által visszaadott események kerülhetnek.
// Létrehozza a nyilvános bulik térképét és elhelyezi rajta az eseményjelölőket.
function initDiscoveryMap(parties) {
  const container = $('#discover-map');
  if (discoveryMap) {
    discoveryMap.remove();
    discoveryMap = null;
  }
  if (!container || !window.maplibregl) return;
  discoveryMap = new maplibregl.Map({
    container,
    style: mapStyleForTheme(),
    center: [19.0402, 47.4979],
    zoom: 6,
    attributionControl: true,
  });
  const bounds = new maplibregl.LngLatBounds();
  let markerCount = 0;
  parties
    .filter((p) => Number.isFinite(p.coordinates?.lat) && Number.isFinite(p.coordinates?.lng))
    .forEach((p) => {
      const point = [p.coordinates.lng, p.coordinates.lat];
      const popup = new maplibregl.Popup({ offset: 25, className: 'party-map-popup' }).setHTML(
        `<strong>${esc(p.title)}</strong><br>${esc(p.location)}<br><button class="map-popup-button" data-action="view-party" data-party="${esc(p._id)}">Részletek →</button>`
      );
      new maplibregl.Marker({ color: '#8f2abe' })
        .setLngLat(point)
        .setPopup(popup)
        .addTo(discoveryMap);
      bounds.extend(point);
      markerCount += 1;
    });
  if (markerCount) discoveryMap.fitBounds(bounds, { padding: 48, maxZoom: 13 });
}

// A térképpont a rejtett koordinátamezőket és a cím űrlapmezőt frissíti.
function syncPartyCoordinates(lat, lng) {
  const form = $('#party-form');
  if (!form) return;
  form.elements.coordinatesLat.value = lat.toFixed(6);
  form.elements.coordinatesLng.value = lng.toFixed(6);
  if (!form.elements.location.value.trim())
    form.elements.location.value = `Térképen kijelölt hely: ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  $('#map-selection-status').textContent =
    'Helyszín kijelölve · ' + lat.toFixed(4) + ', ' + lng.toFixed(4);
}

// A kijelölt pontból címet kér az OpenStreetMap Nominatim szolgáltatástól.
// A térképen kijelölt koordinátákból ember által olvasható címet keres.
async function reverseGeocode(lat, lng) {
  const now = Date.now();
  if (now - reverseLookupAt < 1100) return;
  reverseLookupAt = now;
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`
    );
    if (!response.ok) return;
    const result = await response.json();
    if (result.display_name && $('#party-form'))
      $('#party-form').elements.location.value = result.display_name.slice(0, 160);
  } catch (_error) {
    /* A térképpont akkor is használható, ha a címszolgáltatás nem érhető el. */
  }
}

// Csak nyilvános eseménynél jelenik meg; privát buli koordinátát nem tárol.
// A buli szerkesztőjének helyszínválasztó térképét állítja be.
function initPartyLocationMap(party = null) {
  const container = $('#party-location-map');
  if (!container || !window.maplibregl) return;
  if (partyLocationMap) {
    partyLocationMap.remove();
    partyLocationMap = null;
    partyLocationMarker = null;
  }
  const lat = party?.coordinates?.lat;
  const lng = party?.coordinates?.lng;
  const center = Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : [19.0402, 47.4979];
  partyLocationMap = new maplibregl.Map({
    container,
    style: mapStyleForTheme(),
    center,
    zoom: Number.isFinite(lat) && Number.isFinite(lng) ? 14 : 6,
  });
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    partyLocationMarker = new maplibregl.Marker({ color: '#8f2abe' })
      .setLngLat(center)
      .addTo(partyLocationMap);
    syncPartyCoordinates(lat, lng);
  }
  partyLocationMap.on('click', (event) => {
    const { lat: pointLat, lng: pointLng } = event.lngLat;
    if (partyLocationMarker) partyLocationMarker.setLngLat([pointLng, pointLat]);
    else
      partyLocationMarker = new maplibregl.Marker({ color: '#8f2abe' })
        .setLngLat([pointLng, pointLat])
        .addTo(partyLocationMap);
    syncPartyCoordinates(pointLat, pointLng);
    reverseGeocode(pointLat, pointLng);
  });
  setTimeout(() => partyLocationMap?.resize(), 50);
}

// Címkeresés a térképen: a választott pont bekerül a buli űrlapjába.
async function findPartyAddress() {
  const form = $('#party-form');
  const query = form?.elements.location.value.trim();
  if (!query) return toast('Előbb írd be a címet vagy a hely nevét.', true);
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`
    );
    const results = await response.json();
    if (!results.length) return toast('A megadott helyet nem találtam.', true);
    const lat = Number(results[0].lat);
    const lng = Number(results[0].lon);
    partyLocationMap.flyTo({ center: [lng, lat], zoom: 15 });
    if (partyLocationMarker) partyLocationMarker.setLngLat([lng, lat]);
    else
      partyLocationMarker = new maplibregl.Marker({ color: '#8f2abe' })
        .setLngLat([lng, lat])
        .addTo(partyLocationMap);
    syncPartyCoordinates(lat, lng);
  } catch (_error) {
    toast('A címkeresés most nem érhető el.', true);
  }
}
// Kirajzolja az ismerősöket, a beérkezett felkéréseket és a keresőmezőt.
function friendsPage() {
  const people = allapot.friends
    .map(
      (p) =>
        `<div class="person-row friend-profile-link" data-profile-user="${esc(p.id)}" role="button" tabindex="0" aria-label="${esc(p.nickname)} profiljának megnyitása">${avatarMarkup(p)}<div class="person-details"><strong>${esc(p.nickname)}</strong><small>@${esc(p.username)}</small></div><span class="profile-link-arrow" aria-hidden="true">→</span></div>`
    )
    .join('');
  const requests = allapot.requests
    .map(
      (p) =>
        `<div class="person-row">${avatarMarkup(p)}<div class="person-details"><strong>${esc(p.nickname)}</strong><small>@${esc(p.username)} · felkérés</small></div><button class="button button-lime button-small" data-action="accept-friend" data-user="${p.id}">Elfogadás</button></div>`
    )
    .join('');
  return `${heading('JÓ TÁRSASÁG', 'Barátok', 'Találd meg a barátaid, és hívjátok össze a csapatot.')}<div class="content-grid"><section><div class="search-row"><input id="friend-search" class="search-input" placeholder="Keresés név vagy felhasználónév alapján"><button class="button button-dark" data-action="search-friends">Keresés</button></div><div id="friend-results" class="friends-list"></div><div class="friends-list">${people || empty('<i class="fa-solid fa-users"></i>', 'Még nincsenek barátaid', 'Keress rájuk név alapján.')}</div></section><aside class="surface-card"><h2>Felkérések</h2>${requests || '<p class="muted">Nincs új felkérés.</p>'}</aside></div>`;
}
// Egy ismerős nyilvános profiljának megjelenítéséhez készít HTML-t.
function viewedProfilePage() {
  const profile = allapot.viewedProfile;
  const avatar = profile.avatar
    ? `<button type="button" class="profile-image-preview" data-action="preview-profile-image" data-image="${esc(profile.avatar)}" aria-label="Profilkép megtekintése teljes méretben">${avatarMarkup(profile, 'avatar profile-avatar')}<span>Kép megtekintése</span></button>`
    : avatarMarkup(profile, 'avatar profile-avatar');
  const friendAction = profile.isFriend
    ? '<span class="muted">Már barátok vagytok.</span>'
    : profile.requestReceived
      ? `<button class="button button-lime button-small" data-action="accept-friend" data-user="${esc(profile.id)}">Barátfelkérés elfogadása</button>`
      : profile.requestSent
        ? '<button class="button button-outline button-small" disabled>Felkérés elküldve</button>'
        : `<button class="button button-lime button-small" data-action="send-friend" data-user="${esc(profile.id)}">＋ Barátnak jelölöm</button>`;
  return `${heading('FELHASZNÁLÓI PROFIL', esc(profile.nickname), `@${esc(profile.username)}`, '<button class="button button-outline button-small" data-view="friends">← Vissza a barátokhoz</button>')}<section class="surface-card public-profile-card"><div class="profile-heading-row">${avatar}${profileAgeMarkup(profile)}</div><h2>${esc(profile.nickname)}</h2><p class="muted">@${esc(profile.username)}</p><p class="profile-bio">${profile.bio ? userContentMarkup(profile.bio) : 'Ehhez a profilhoz még nincs bemutatkozás.'}</p><div class="profile-friend-action">${friendAction}</div></section>`;
}
// Értesítési sorokat készít, és a még megválaszolható kérésekhez gombokat ad.
function notificationsPage() {
  const rows = allapot.notifications
    .map((notification) => {
      const party =
        notification.party && allapot.parties.find((item) => item._id === notification.party._id);
      const pendingInvite =
        notification.type === 'party-invite' && party && statusOf(party) === 'invited';
      const pendingFriend =
        notification.type === 'friend-request' &&
        notification.sender &&
        allapot.requests.some((request) => request.id === notification.sender._id);
      const inviteRequest =
        notification.type === 'party-invite-request' &&
        notification.inviteRequestStatus === 'pending' &&
        party;
      const actions = inviteRequest
        ? `<div class="notification-actions"><button class="button button-lime button-small" data-action="respond-invite-request" data-party="${notification.party._id}" data-notification="${notification._id}" data-status="accept">Elfogadás</button><button class="button button-outline button-small" data-action="respond-invite-request" data-party="${notification.party._id}" data-notification="${notification._id}" data-status="decline">Elutasítás</button></div>`
        : pendingInvite
          ? `<div class="notification-actions"><button class="button button-lime button-small" data-action="respond" data-party="${party._id}" data-status="going">Csatlakozom</button><button class="button button-outline button-small" data-action="respond" data-party="${party._id}" data-status="declined">Kihagyom</button></div>`
          : pendingFriend
            ? `<button class="button button-lime button-small" data-action="accept-friend" data-user="${notification.sender._id}">Visszaigazolás</button>`
            : '';
      return `<article class="notification-row notification-clickable${notification.read ? '' : ' is-unread'}" data-action="open-notification" data-notification-type="${esc(notification.type)}" data-party="${esc(notification.party?._id || '')}" data-chat-message="${esc(notification.partyMessage?._id || '')}" role="button" tabindex="0" aria-labelledby="notification-message-${esc(notification._id)}">${avatarMarkup(notification.sender || { nickname: 'K' })}<div class="notification-copy"><strong id="notification-message-${esc(notification._id)}">${userContentMarkup(notification.message)}</strong><small>${dateLabel(notification.createdAt)}${notification.read ? '' : ' · Új'}</small>${actions}</div></article>`;
    })
    .join('');

  return `${heading('MARADJ KÉPBEN', 'Értesítések', 'Meghívók és fontos hírek.', '<button class="button button-outline button-small" data-action="read-all">Olvasottnak jelölés</button>')}<div class="notification-list">${rows || empty('✉', 'Minden naprakész', 'Ha meghívnak egy buliba, itt fogod látni.')}</div>`;
}
// A saját profil és a személyes megjelenési beállítások űrlapját készíti el.
function profilePage() {
  const avatar = allapot.user.avatar
    ? `<button type="button" class="profile-image-preview" data-action="preview-profile-image" data-image="${esc(allapot.user.avatar)}" aria-label="Profilkép megtekintése teljes méretben">${avatarMarkup(allapot.user, 'avatar profile-avatar')}<span>Kép megtekintése</span></button>`
    : avatarMarkup(allapot.user, 'avatar profile-avatar');
  const fallbackColors =
    defaultThemeColors[allapot.user.settings?.theme] || defaultThemeColors.light;
  const colors = { ...fallbackColors, ...(allapot.user.settings?.colors || {}) };
  const savedThemes = (allapot.user.settings?.customThemes || []).filter((theme) => theme?.saved);
  const presetMarkup = (presets) =>
    `<div class="theme-preset-list">${presets
      .map(
        ({ theme, ...preset }) =>
          `<button type="button" class="theme-preset" data-theme-preset="${theme}" data-colors="${esc(JSON.stringify(preset))}" aria-label="${esc(preset.name)}"><span class="theme-preset-swatch" style="--preset-primary:${preset.primary};--preset-accent:${preset.accent};--preset-background:${preset.background};--preset-selection:${preset.selection};--preset-field:${preset.field}"></span><span>${esc(preset.name)}</span></button>`
      )
      .join('')}</div>`;
  const presetButtons = `<details class="theme-dropdown"><summary>Világos témák</summary>${presetMarkup([
    ...themePresets.light.map((preset) => ({ ...preset, theme: 'light' })),
    ...themePresets.contrast.map((preset) => ({ ...preset, theme: 'contrast' })),
  ])}</details><details class="theme-dropdown"><summary>Sötét / fekete témák</summary>${presetMarkup([
    ...themePresets.dark.map((preset) => ({ ...preset, theme: 'dark' })),
    ...themePresets['contrast-dark'].map((preset) => ({ ...preset, theme: 'contrast-dark' })),
  ])}</details><details class="theme-dropdown"><summary>Saját témák</summary><div class="custom-theme-slots">${savedThemes.length
    ? savedThemes
        .map(
          (saved, slot) =>
            `<div class="custom-theme-slot"><div><strong>${esc(saved.name || `Saját téma ${slot + 1}`)}</strong><small>Mentett téma elérhető</small></div><div class="custom-theme-actions"><button type="button" class="button button-outline button-small" data-action="rename-theme-slot" data-slot="${slot}">Átnevezés</button><button type="button" class="button button-outline button-small" data-action="save-theme-slot" data-slot="${slot}">Frissítés</button><button type="button" class="button button-outline button-small" data-action="load-theme-slot" data-slot="${slot}">Betöltés</button><button type="button" class="button button-outline button-small custom-theme-delete" data-action="delete-theme-slot" data-slot="${slot}" aria-label="${esc(saved.name || `Saját téma ${slot + 1}`)} törlése" title="Törlés"><i class="fa-regular fa-trash-can" aria-hidden="true"></i></button></div></div>`
        )
        .join('')
    : '<p class="muted custom-theme-empty">Még nincs saját témád. A színbeállításoknál a Mentés gombbal adhatsz hozzá egyet.</p>'}</div></details>`;
  return `${heading('RÓLAD SZÓL', 'Profilom', 'Állítsd be a profilodat.')}<section class="surface-card"><form id="profile-form"><div class="profile-heading-row"><div id="profile-avatar-preview">${avatar}</div>${profileAgeMarkup(allapot.user)}</div><label class="field file-upload-field">Profilkép feltöltése<span class="file-upload-control"><i class="fa-regular fa-image" aria-hidden="true"></i><span class="file-upload-copy"><strong>Válassz egy képet</strong><small class="file-upload-name">JPG, PNG vagy WebP · legfeljebb 5 MB</small></span><i class="fa-solid fa-arrow-up-from-bracket file-upload-arrow" aria-hidden="true"></i></span><input id="profile-avatar-upload" class="file-upload-input" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Profilkép feltöltése"></label><label class="field">Vagy profilkép URL-je<input name="avatar" type="url" maxlength="2048" value="${esc(allapot.user.avatar || '')}" placeholder="https://pelda.hu/profilkep.jpg"><small>URL megadása esetén a Mentés gombbal módosíthatod a képet.</small></label><label class="field">Becenév<input name="nickname" value="${esc(allapot.user.nickname)}" required></label><label class="field">Bemutatkozás<textarea name="bio">${esc(allapot.user.bio || '')}</textarea></label><label class="setting-row"><strong>Sötét megjelenés</strong><input class="setting-switch" type="checkbox" name="theme" aria-label="Sötét megjelenés" ${allapot.user.settings?.theme === 'dark' ? 'checked' : ''}></label><fieldset class="theme-color-settings"><legend>Téma színei</legend><p class="muted">Válassz egy alap palettát, vagy állítsd be külön az öt színt.</p>${presetButtons}<div class="theme-color-row"><div class="theme-color-pickers"><label>Gombok színe<input type="color" name="primaryColor" value="${colors.primary}" aria-label="Gombok színe"></label><label>Kijelölő szín (körvonal)<input type="color" name="accentColor" value="${colors.accent}" aria-label="Kijelölő szín (körvonal)"></label><label>Háttérszín<input type="color" name="backgroundColor" value="${colors.background}" aria-label="Háttérszín"></label><label>Menük színe<input type="color" name="selectionColor" value="${colors.selection}" aria-label="Menük színe"></label><label>Mezők színe<input type="color" name="fieldColor" value="${colors.field}" aria-label="Mezők színe"></label></div><button type="button" class="button button-dark custom-theme-save" data-action="save-current-theme" ${savedThemes.length >= 2 ? 'disabled' : ''}>Mentés a saját témák közé</button></div>
    </fieldset><div class="setting-row"><strong>Chat megnyitó billentyűje</strong><div class="chat-hotkey-setting"><input type="hidden" name="chatHotkey" value="${esc(allapot.user.settings?.chatHotkey || 'Tab')}"><button type="button" class="button button-outline button-small" data-action="capture-chat-hotkey">${esc(allapot.user.settings?.chatHotkey || 'Tab')}</button><small>A buli oldalán ezzel nyithatod meg és zárhatod be a chatet.</small></div></div><div class="setting-row"><strong>Nyelv</strong><select name="language" aria-label="Felület nyelve"><option value="hu" ${allapot.user.settings?.language === 'hu' || !allapot.user.settings?.language ? 'selected' : ''}>Magyar</option><option value="en" ${allapot.user.settings?.language === 'en' ? 'selected' : ''}>English</option><option value="de" ${allapot.user.settings?.language === 'de' ? 'selected' : ''}>Deutsch</option></select></div><label class="setting-row"><strong>Értesítések</strong><input class="setting-switch" type="checkbox" name="notifications" aria-label="Értesítések" ${allapot.user.settings?.notifications !== false ? 'checked' : ''}></label><button class="button button-dark" type="submit">Mentés</button><button class="button button-outline" type="button" data-action="logout">Kijelentkezés</button></form></section>`;
}
// Teljes méretben nyitja meg a profilképet vagy a feltöltött képet.
function openImageViewer(imageUrl) {
  if (typeof imageUrl === 'string' && imageUrl.startsWith('blob:')) {
    $('#modal-root').innerHTML =
      `<div class="image-viewer-backdrop" data-action="dismiss-image-viewer" role="presentation"><button type="button" class="image-viewer-close" data-action="close-image-viewer" aria-label="Bezárás">×</button><img class="image-viewer-image" src="${esc(imageUrl)}" alt="Feltöltött buliemlék teljes méretben"><span class="image-viewer-hint">Kattints a bezáráshoz vagy nyomj Esc-et</span></div>`;
    return;
  }
  let url;
  try {
    url = new URL(imageUrl);
  } catch (_error) {
    return;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return;
  $('#modal-root').innerHTML =
    `<div class="image-viewer-backdrop" data-action="dismiss-image-viewer" role="presentation"><button type="button" class="image-viewer-close" data-action="close-image-viewer" aria-label="Bezárás">×</button><img class="image-viewer-image" src="${esc(url.href)}" alt="Profilkép teljes méretben"><span class="image-viewer-hint">Kattints a bezáráshoz vagy nyomj Esc-et</span></div>`;
}
async function openParty(id, historyMode = 'push') {
  const { party } = await api(`/parties/${encodeURIComponent(id)}`);
  allapot.activeParty = party;
  allapot.view = 'party-detail';
  saveRoute(historyMode);
  await render();
}
function chatTime(value) {
  return new Intl.DateTimeFormat(localeOf(), { hour: '2-digit', minute: '2-digit' }).format(
    new Date(value)
  );
}
// Lekéri a buli chatüzeneteit, és szükség esetén az új üzenethez görget.
async function refreshPartyChat(partyId, scrollToBottom = false, showError = false) {
  if (partyChatLoading || allapot.view !== 'party-detail' || allapot.activeParty?._id !== partyId)
    return;
  const container = $('#party-chat-messages');
  if (!container) return;
  partyChatLoading = true;
  const targetMessageId = allapot.pendingChatMessageId;
  const wasAtBottom =
    scrollToBottom || container.scrollHeight - container.scrollTop - container.clientHeight < 60;
  try {
    const query = targetMessageId ? `?messageId=${encodeURIComponent(targetMessageId)}` : '';
    const { messages } = await api(`/parties/${encodeURIComponent(partyId)}/chat/messages${query}`);
    if (allapot.view !== 'party-detail' || allapot.activeParty?._id !== partyId) return;
    const messageIds = messages.map((message) => String(message._id));
    const firstSnapshot = partyChatTrackedPartyId !== partyId || !partyChatSnapshotReady;
    const messagesChanged =
      firstSnapshot ||
      messageIds.length !== partyChatKnownMessageIds.size ||
      messageIds.some((id) => !partyChatKnownMessageIds.has(id));
    const hasNewIncoming =
      !firstSnapshot &&
      !targetMessageId &&
      messages.some((message) => {
        const id = String(message._id);
        const senderId = (message.sender?._id || message.sender)?.toString();
        return !partyChatKnownMessageIds.has(id) && senderId !== allapot.user.id;
      });
    const chatToggle = $('.party-chat-toggle');
    const drawerIsOpen = $('.party-chat-drawer-shell')?.classList.contains('is-open');
    if (hasNewIncoming && !drawerIsOpen && chatToggle) {
      partyChatHasUnread = true;
      chatToggle.classList.add('has-new-message');
      chatToggle.setAttribute('aria-label', 'Új chatüzenet érkezett – chat megnyitása');
    }
    if (messagesChanged || targetMessageId) {
      container.innerHTML =
        messages
          .map((message) => {
            const own = (message.sender?._id || message.sender)?.toString() === allapot.user.id;
            return `<article id="party-chat-message-${esc(message._id)}" class="chat-message ${own ? 'own' : ''}">${avatarMarkup(message.sender || { nickname: '?' }, 'chat-avatar')}<div class="chat-message-body"><div class="chat-message-meta"><strong>${esc(message.sender?.nickname || 'Résztvevő')}</strong><time datetime="${esc(message.createdAt)}">${chatTime(message.createdAt)}</time></div><p>${chatMessageMarkup(message)}</p></div></article>`;
          })
          .join('') || '<p class="chat-empty">Még nincs üzenet. Kezdd el a beszélgetést!</p>';
      if (targetMessageId) {
        const target = $(`#party-chat-message-${CSS.escape(targetMessageId)}`, container);
        if (target) {
          target.classList.add('chat-message-highlight');
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (allapot.pendingChatMessageId === targetMessageId)
          allapot.pendingChatMessageId = null;
      } else if (wasAtBottom) container.scrollTop = container.scrollHeight;
    }
    if (!targetMessageId) {
      partyChatTrackedPartyId = partyId;
      partyChatKnownMessageIds = new Set(messageIds);
      partyChatSnapshotReady = true;
    }
  } catch (error) {
    if (showError) toast(error.message, true);
  } finally {
    partyChatLoading = false;
  }
}
// Ugyanaz az űrlap hoz létre bulit és szerkeszti a házigazda saját eseményét.
// Új buli létrehozásához vagy egy meglévő buli szerkesztéséhez mutat űrlapot.
function partyModal(p = null) {
  const edit = Boolean(p);
  const guests = p ? p.members.filter((m) => m.status === 'going').length : 2;
  const value = p || {
    title: '',
    coverImage: '',
    cardGradientStart: '#654de6',
    cardGradientEnd: '#9767dd',
    date: '',
    location: '',
    maxGuests: 20,
    ticketPrice: 0,
    minAge: 16,
    description: '',
    visibility: 'private',
  };
  const publicParty = value.visibility === 'public';
  const lat = p?.coordinates?.lat ?? '';
  const lng = p?.coordinates?.lng ?? '';
  const center = Number.isFinite(lat) && Number.isFinite(lng) ? [lng, lat] : [19.0402, 47.4979];
  openModal(
    edit ? 'Buli szerkesztése' : 'Szervezz egy bulit',
    `<form id="party-form" ${edit ? `data-party-id="${p._id}"` : ''}>
    <div class="form-grid">
      <label class="field span-two">A buli neve<input name="title" value="${esc(value.title)}" maxlength="90" required></label>
      <label class="field span-two">Borítókép URL-je<input name="coverImage" id="party-cover-url" type="text" inputmode="url" maxlength="2048" value="${esc(value.coverImage || '')}" placeholder="https://pelda.hu/kep.jpg"><small>Vagy válassz egy JPG, PNG, GIF vagy WebP képet (max. 5 MB).</small></label>
      <fieldset class="party-gradient-settings span-two"><legend>A buli kártyájának színei</legend><p class="muted">A részletek fejlécén és a kártyán is megjelenő színátmenet.</p><div class="party-gradient-pickers"><label>Első szín<input type="color" name="cardGradientStart" value="${esc(value.cardGradientStart || '#654de6')}"></label><label>Második szín<input type="color" name="cardGradientEnd" value="${esc(value.cardGradientEnd || '#9767dd')}"></label></div><div class="party-gradient-preview" data-party-gradient-preview style="${partyGradientStyle(value)}" aria-label="Színátmenet előnézete"></div></fieldset>
      <label class="field span-two">Kép feltöltése<input id="party-cover-upload" type="file" accept="image/jpeg,image/png,image/gif,image/webp"></label>
      <div id="party-cover-preview" class="party-cover-preview span-two ${value.coverImage ? '' : 'hidden'}">${value.coverImage ? `<img src="${esc(value.coverImage)}" alt="Borítókép előnézete">` : ''}</div>
      <label class="field">Dátum és idő<input name="date" type="datetime-local" value="${edit ? dateValue(value.date) : ''}" min="${dateValue(new Date(Date.now() + 3600000))}" required></label>
      <label class="field">Helyszín<input name="location" value="${esc(value.location)}" maxlength="160" placeholder="Cím vagy hely neve" required></label>
      <label class="field">Létszámkorlát<input name="maxGuests" type="number" value="${value.maxGuests}" min="${edit ? Math.max(2, guests) : 2}" max="1000" required></label>
      <label class="field">Belépő (Ft)<input name="ticketPrice" type="number" value="${value.ticketPrice}" min="0" required></label>
      <label class="field">Minimális életkor<input name="minAge" type="number" value="${value.minAge ?? 16}" min="16" max="120" step="1" required></label>
      <label class="field span-two">Leírás<textarea name="description" rows="3" maxlength="1200">${esc(value.description || '')}</textarea></label>
      <label class="field span-two">Láthatóság<select name="visibility" id="party-visibility"><option value="private" ${!publicParty ? 'selected' : ''}>Privát — csak a buli résztvevői láthatják</option><option value="public" ${publicParty ? 'selected' : ''}>Nyilvános — mindenki felfedezheti</option></select></label>
      <div id="party-location-picker" class="location-picker span-two ${publicParty ? '' : 'hidden'}"><p class="muted">Írd be a hely nevét, vagy kattints a térképen a pontos hely kiválasztásához.</p><button type="button" class="button button-outline button-small" data-action="find-address">Cím megkeresése a térképen</button><div id="party-location-map" class="map-canvas map-picker"></div><small id="map-selection-status" class="map-status">${lat !== '' ? `Helyszín kijelölve · ${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}` : 'Nincs térképen kijelölt hely.'}</small></div>
      <input type="hidden" name="coordinatesLat" value="${lat}"><input type="hidden" name="coordinatesLng" value="${lng}">
    </div>
    <div class="modal-actions"><button class="button button-outline" type="button" data-action="close-modal">Mégse</button><button class="button button-dark" type="submit">${edit ? 'Változások mentése' : 'Buli létrehozása'} →</button></div>
  </form>${edit ? `<form id="delete-party-form" class="danger-zone" data-party-id="${p._id}" data-party-title="${esc(p.title)}"><h3>Buli törlése</h3><p>A művelet végleges. A megerősítéshez írd be pontosan a buli nevét: <strong>${esc(p.title)}</strong></p><label class="field">A buli neve<input name="confirmation" autocomplete="off" required></label><button class="button button-outline danger-button" type="submit">Buli végleges törlése</button></form>` : ''}`
  );
  const gradientPreview = $('[data-party-gradient-preview]');
  $$('input[name^="cardGradient"]', $('#party-form')).forEach((input) => {
    input.addEventListener('input', () =>
      gradientPreview?.style.setProperty(
        `--party-gradient-${input.name === 'cardGradientStart' ? 'start' : 'end'}`,
        input.value
      )
    );
  });
  if (publicParty) initPartyLocationMap(p);
}
// A buli részleteit, résztvevőit, tételeit, képeit és chatjét rajzolja ki.
function renderParty(p) {
  const isHost = p.host?._id === allapot.user.id;
  const canChatParty = isHost || statusOf(p) === 'going';
  const attending = p.members.filter((member) => member.status === 'going');
  const mentionCandidates = attending
    .map((member) => member.user)
    .filter((user) => user && (user._id || user).toString() !== allapot.user.id);
  if (
    p.host &&
    p.host._id !== allapot.user.id &&
    !mentionCandidates.some((user) => (user._id || user).toString() === p.host._id)
  )
    mentionCandidates.push(p.host);
  const chatMentionOptions =
    mentionCandidates
      .map(
        (user) =>
          `<button type="button" class="chat-mention-option" data-action="mention-user" data-user="${esc(user._id || user)}" data-username="${esc(user.username || user.nickname)}" data-nickname="${esc(user.nickname || 'Résztvevő')}" aria-pressed="false"><strong>@${esc(user.username || user.nickname)}</strong><small>${esc(user.nickname || 'Résztvevő')}</small></button>`
      )
      .join('') || '<p class="chat-mention-empty">Nincs megjelölhető résztvevő.</p>';
  const formatFt = (amount) => `${new Intl.NumberFormat(localeOf()).format(amount)} Ft`;
  const totalItemPrice = p.contributions.reduce(
    (total, item) => total + (Number(item.price) || 0),
    0
  );
  const baseShare = attending.length ? Math.floor(totalItemPrice / attending.length) : 0;
  const remainder = attending.length ? totalItemPrice % attending.length : 0;
  const costSummary = `<div id="cost-summary" class="cost-summary hidden"><h3>Költségösszegzés</h3><div class="cost-summary-total"><span>Tételek összesen</span><strong>${formatFt(totalItemPrice)}</strong></div><p class="muted">${attending.length ? `A végösszeg ${attending.length} résztvevő között egyenlően osztva (az esetleges maradék forintot az első résztvevők kapják).` : 'A felosztáshoz még nincs résztvevő.'}</p>${attending.map((member, index) => `<div class="cost-person-row">${avatarMarkup(member.user)}<span>${esc(member.user?.nickname || 'Résztvevő')}</span><strong>${formatFt(baseShare + (index < remainder ? 1 : 0))}</strong></div>`).join('')}</div>`;
  const attendees = attending
    .map((member) => {
      const memberId = member.user?._id || member.user;
      const canRemove = isHost && memberId?.toString() !== allapot.user.id;
      const profile = `<button type="button" class="person-profile-link" data-profile-user="${esc(memberId)}" aria-label="${esc(member.user?.nickname || 'Résztvevő')} profiljának megnyitása">${avatarMarkup(member.user)}<span class="person-details"><strong>${esc(member.user?.nickname || '')}</strong></span></button>`;
      return `<div class="person-row">${profile}${canRemove ? `<button class="button button-outline button-small member-remove" data-action="remove-member" data-party="${esc(p._id)}" data-user="${esc(memberId)}">Eltávolítás</button>` : ''}</div>`;
    })
    .join('');
  const items = p.contributions
    .map((item) => {
      const itemOwnerId = item.user?._id || item.user;
      const canDeleteItem = isHost || itemOwnerId?.toString() === allapot.user.id;
      return `<div class="contribution-row">${itemIconMarkup(item.icon || '✳')}<div class="person-details"><strong>${userContentMarkup(item.name)} × ${userContentMarkup(item.quantity)}</strong><small>${esc(item.user?.nickname || '')}</small></div><strong class="contribution-price">${formatFt(Number(item.price) || 0)}</strong>${canDeleteItem ? `<button class="button button-outline button-small music-delete" data-action="delete-item" data-party="${esc(p._id)}" data-item="${esc(item._id)}" aria-label="${esc(item.name)} törlése">×</button>` : ''}</div>`;
    })
    .join('');
  const canInviteFriends = isHost || statusOf(p) === 'going';
  const canLeave = !isHost && statusOf(p) === 'going';
  const canUseGallery = isHost || statusOf(p) === 'going';
  const galleryDeadline = new Date(p.date).getTime() + 7 * 24 * 60 * 60 * 1000;
  const galleryIsOpen =
    Date.now() >= new Date(p.date).getTime() && Date.now() < galleryDeadline && !p.isArchived;
  const galleryImages = p.galleryImages || [];
  const gallerySection = canUseGallery
    ? `<section class="surface-card party-gallery"><div class="party-gallery-heading"><div><h2>Bulifotók</h2><p class="muted">A buli napjától 7 napig tölthettek fel, utána a buli a Galériába kerül.</p></div><span class="gallery-count">${galleryImages.length} / 30</span></div>${galleryIsOpen ? `<label class="button button-lime button-small gallery-upload">＋ Kép feltöltése<input id="party-gallery-upload" data-party="${esc(p._id)}" type="file" accept="image/jpeg,image/png,image/gif,image/webp"></label>` : ''}${galleryImages.length ? `<div class="party-gallery-grid">${galleryImages.map((image) => `<button type="button" class="gallery-photo" data-action="preview-gallery-image" aria-label="${esc(p.title)} – kép megnyitása"><img data-gallery-image="/parties/${encodeURIComponent(p._id)}/gallery/${encodeURIComponent(image._id)}/image" alt="${esc(p.title)} – feltöltött emlék" loading="lazy"></button>`).join('')}</div>` : `<p class="gallery-empty">${galleryIsOpen ? 'Még nincs kép. Töltsétek fel az első közös emléket!' : 'Ehhez a bulihoz még nem töltöttek fel képet.'}</p>`}</section>`
    : '';
  const eligibleFriends = allapot.friends.filter(
    (friend) =>
      !p.members.some(
        (member) =>
          (member.user?._id || member.user)?.toString() === friend.id &&
          ['going', 'invited'].includes(member.status)
      )
  );
  const inviteFriends = canInviteFriends
    ? `<h2>${isHost ? 'Hívd meg a barátaid' : 'Kérj meghívót a barátaidnak'}</h2>${eligibleFriends.map((friend) => `<div class="person-row"><button type="button" class="person-profile-link" data-profile-user="${esc(friend.id)}" aria-label="${esc(friend.nickname)} profiljának megnyitása">${avatarMarkup(friend)}<span class="person-details"><strong>${esc(friend.nickname)}</strong><small>@${esc(friend.username)}</small></span></button><button class="button button-outline button-small" data-action="invite-friend" data-user="${friend.id}" data-party="${p._id}">${isHost ? 'Meghívás' : 'Meghívás kérése'}</button></div>`).join('') || '<p class="muted">Nincs meghívható ismerősöd.</p>'}`
    : '';
  const publicParty = p.visibility === 'public';
  const ticketPurchased = statusOf(p) === 'going' && !isHost;
  const seatsLeft = Math.max(0, p.maxGuests - attending.length - (Number(p.reservedTickets) || 0));
  const ticketAction = isHost
    ? '<p class="ticket-status">Te vagy a buli szervezője.</p>'
    : ticketPurchased
      ? `<p class="ticket-status"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${p.ticketPrice > 0 ? 'A jegyed megvásárolva, a helyed biztosítva.' : 'Már csatlakoztál ehhez az ingyenes bulihoz.'}</p>`
      : new Date(p.date) <= new Date()
        ? '<p class="ticket-status">Az esemény elkezdődött, jegy már nem vásárolható.</p>'
        : seatsLeft === 0
          ? '<button class="button button-dark ticket-buy-button" disabled>Betelt</button>'
          : p.ticketPrice > 0
            ? `<button class="button button-dark ticket-buy-button" data-action="buy-ticket" data-party="${esc(p._id)}">Jegyvásárlás a Stripe biztonságos felületén <span aria-hidden="true">→</span></button>`
            : `<button class="button button-dark ticket-buy-button" data-action="join-public" data-party="${esc(p._id)}">Ingyenes csatlakozás <span aria-hidden="true">→</span></button>`;
  const rightPartyPanel = publicParty
    ? `<section class="surface-card ticket-purchase-card"><span class="ticket-eyebrow">BELÉPŐ</span><h2>${p.ticketPrice > 0 ? 'Vedd meg a jegyed' : 'Csatlakozz ingyen'}</h2><p class="ticket-price">${p.ticketPrice > 0 ? `${new Intl.NumberFormat(localeOf()).format(p.ticketPrice)} Ft` : 'Ingyenes'}</p><p class="muted">${attending.length} / ${p.maxGuests} hely foglalt${p.ticketPrice > 0 ? ' · a fizetés után automatikusan biztosítjuk a helyed' : ''}</p>${ticketAction}${p.ticketPrice > 0 ? '<small class="ticket-secure-note"><i class="fa-solid fa-lock" aria-hidden="true"></i> A fizetés a Stripe biztonságos oldalán történik.</small>' : ''}</section>`
    : `<section class="surface-card"><div class="contribution-heading"><h2>Ki mit hoz?</h2><button type="button" class="button button-outline button-small" data-action="toggle-cost-summary" aria-expanded="false">Összegzés</button></div>${costSummary}${isHost || statusOf(p) === 'going' ? '<form id="item-form" class="form-grid"><label class="field span-two">Tétel neve<input name="name" required maxlength="100"></label><label class="field">Ikon<input name="icon" value="🍽️" maxlength="2048" placeholder="Emoji vagy kép URL-je" aria-label="Tétel ikonja: emoji vagy kép URL-je" required><small>Csak egy emoji vagy http(s) kép URL adható meg.</small></label><label class="field">Mennyiség<input name="quantity" type="number" min="1" max="1000" step="1" value="1" required></label><label class="field">Ár (Ft)<input name="price" type="number" min="0" max="1000000" step="1" value="0" required></label><label class="field">Kategória<select name="category"><option value="étel">Étel</option><option value="ital">Ital</option><option value="egyéb">Egyéb</option></select></label><button class="button button-lime button-small span-two">＋ Hozzáadás</button></form>' : ''}${items || '<p class="muted">Még nincs tétel.</p>'}<div class="contribution-total"><span>Tételek összesen</span><strong>${formatFt(totalItemPrice)}</strong></div>${canChatParty ? productFinderWidget(p._id, true) : ''}</section>`;
  return `${heading('A KÖZÖS TERV', 'Buli részletei', 'Minden fontos tudnivaló egy helyen.', '<button class="button button-outline button-small" data-view="parties">← Vissza</button>')}
    ${p.coverImage ? `<div class="party-detail-cover"><img src="${esc(p.coverImage)}" alt="${esc(p.title)} borítóképe"></div>` : ''}
    <section class="party-detail-head"><div><span class="pill">${p.visibility === 'public' ? 'Nyilvános' : 'Privát buli'}</span><h1>${userContentMarkup(p.title)}</h1><span class="muted">Szervezi: ${esc(p.host?.nickname || '')}</span></div><div>${p.inviteCode ? `<button class="button button-dark button-small" data-action="copy-code" data-code="${p.inviteCode}">Kód: ${p.inviteCode} ⧉</button>` : ''}${canLeave ? `<button class="button button-outline button-small leave-party-button" data-action="leave-party" data-party="${esc(p._id)}">Kilépés a buliból</button>` : ''}${isHost ? '<button class="button button-outline button-small" data-action="edit-party">Szerkesztés</button>' : ''}</div></section>
    <div class="party-detail-columns"><section class="surface-card"><h2>Az eseményről</h2><div class="detail-line"><i class="fa-solid fa-clock"></i> ${dateLabel(p.date)}</div><div class="detail-line"><i class="fa-solid fa-location-dot"></i> ${userContentMarkup(p.location)}</div><div class="detail-line"><i class="fa-solid fa-user-group"></i> ${attending.length} / ${p.maxGuests} fő · ${p.ticketPrice ? `${p.ticketPrice} Ft` : 'Ingyenes'}</div><div class="detail-line"><i class="fa-solid fa-child"></i> Minimum életkor: ${esc(p.minAge || 16)} év</div><div class="detail-line"><i class="fa-solid fa-file-lines"></i> ${p.description ? userContentMarkup(p.description) : 'Nincs leírás.'}</div><h2>Résztvevők</h2>${attendees}${inviteFriends}</section>
    ${rightPartyPanel}</div>
    ${gallerySection}
    ${canChatParty ? `<section class="surface-card party-music"><div id="party-music-content">${partyMusicContent(p)}</div></section>` : ''}
    ${canChatParty ? `<section class="surface-card party-chat"><div class="party-chat-heading"><div><h2>Beszélgetés</h2><p class="muted">A buli résztvevőinek közös chatje</p></div><span class="chat-live-indicator">● Frissül</span></div><div id="party-chat-messages" class="party-chat-messages" role="log" aria-live="polite" aria-label="Buli chat üzenetei"><p class="chat-empty">Üzenetek betöltése…</p></div><form id="party-chat-form" class="party-chat-form" data-party-id="${esc(p._id)}" data-mentioned-user-ids="[]"><div class="chat-composer"><button type="button" class="button button-outline chat-mention-trigger" data-action="toggle-mention-picker" aria-label="Résztvevő megjelölése" aria-expanded="false">@</button><label class="sr-only" for="party-chat-input">Üzenet</label><textarea id="party-chat-input" name="text" rows="2" maxlength="1000" placeholder="Írj üzenetet…" required></textarea><div id="chat-mention-picker" class="chat-mention-picker hidden" role="group" aria-label="Megjelölhető résztvevők">${chatMentionOptions}</div></div><button class="button button-dark" type="submit">Küldés <span aria-hidden="true">→</span></button></form></section>` : ''}`;
}
function openModal(title, content) {
  $('#modal-root').innerHTML =
    `<div class="modal-backdrop" data-action="dismiss-modal"><section class="modal"><div class="modal-head"><h2>${title}</h2><button class="modal-close" data-action="close-modal">×</button></div>${content}</section></div>`;
  enhanceNumberInputs($('#modal-root'));
}
// Az aktuális nézet HTML-jét rajzolja ki, majd szükség esetén inicializálja a térképet.
// Az aktuális nézethez tartozó HTML-t beilleszti, majd elindítja a hozzá tartozó elemeket.
async function render() {
  clearInterval(partyChatTimer);
  clearInterval(partyMusicTimer);
  youtubePlayerGeneration += 1;
  if (youtubePlayerInstance) {
    youtubePlayerInstance.destroy();
    youtubePlayerInstance = null;
  }
  partyChatTimer = null;
  releaseGalleryObjectUrls();
  $$('.nav-link').forEach((link) =>
    link.classList.toggle(
      'active',
      link.dataset.view === allapot.view ||
        (allapot.view === 'friend-profile' && link.dataset.view === 'friends')
    )
  );

  if (
    allapot.view === 'music' ||
    (allapot.view === 'party-detail' &&
      (allapot.activeParty?.host?._id === allapot.user.id || statusOf(allapot.activeParty) === 'going'))
  ) {
    try {
      const musicLibrary = await api('/music/playlists');
      const playlists = Array.isArray(musicLibrary.playlists) ? musicLibrary.playlists : [];
      allapot.musicPlaylists = playlists;
      allapot.sharedMusicPlaylists = Array.isArray(musicLibrary.sharedPlaylists)
        ? musicLibrary.sharedPlaylists
        : [];
      if (!playlists.some((playlist) => playlist._id === allapot.selectedMusicPlaylistId))
        allapot.selectedMusicPlaylistId = playlists[0]?._id || null;
    } catch (error) {
      allapot.musicPlaylists = [];
      allapot.sharedMusicPlaylists = [];
      if (allapot.view === 'music') toast(error.message, true);
    }
  }
  if (allapot.view === 'music') {
    try {
      const { connected } = await api('/music/spotify/status');
      allapot.spotifyConnected = connected;
    } catch (_error) {
      allapot.spotifyConnected = false;
    }
  }
  if (allapot.view === 'party-detail' && allapot.activeParty?._id) {
    const party = allapot.activeParty;
    if (party.host?._id === allapot.user.id || statusOf(party) === 'going') {
      try {
        const { musicPlaylist } = await api(`/parties/${encodeURIComponent(party._id)}/music`);
        party.musicPlaylist = musicPlaylist;
      } catch (_error) {
        party.musicPlaylist = null;
      }
    }
  }
  if (
    allapot.view === 'party-detail' &&
    allapot.activeParty?.visibility !== 'public' &&
    (allapot.activeParty?.host?._id === allapot.user.id || statusOf(allapot.activeParty) === 'going')
  ) {
    try {
      const partyId = encodeURIComponent(allapot.activeParty._id);
      const [status, watchList] = await Promise.all([api('/prices/status'), api(`/prices/watches?partyId=${partyId}`)]);
      allapot.productStatus = status;
      allapot.productWatches = watchList.watches || [];
    } catch (error) {
      allapot.productStatus = allapot.productStatus || { sourceConfigured: false, stores: [] };
      allapot.productWatches = [];
      toast(error.message, true);
    }
  }

  const content =
    allapot.view === 'home'
      ? homePage()
      : allapot.view === 'parties'
        ? partiesPage()
        : allapot.view === 'music'
          ? musicPage()
        : allapot.view === 'discover'
          ? await discoverPage()
          : allapot.view === 'archive'
            ? await archivePage()
            : allapot.view === 'friends'
              ? friendsPage()
              : allapot.view === 'notifications'
                ? notificationsPage()
                : allapot.view === 'profile'
                  ? profilePage()
                  : renderParty(allapot.activeParty);

  $('#page-content').innerHTML = content;
  const partyDetailHeader = $('.party-detail-head');
  if (partyDetailHeader && allapot.activeParty)
    partyDetailHeader.setAttribute('style', partyGradientStyle(allapot.activeParty));
  if (allapot.view === 'party-detail') {
    if (partyChatTrackedPartyId !== allapot.activeParty?._id) partyChatHasUnread = false;
    const partyChat = $('.party-chat');
    if (partyChat) {
      const shell = document.createElement('div');
      const toggle = document.createElement('button');
      shell.className = 'party-chat-drawer-shell';
      shell.style.setProperty('--party-chat-width', 'min(420px, calc(100vw - 54px))');
      partyChat.classList.add('party-chat-drawer');
      partyChat.id = 'party-chat-drawer';
      partyChat.setAttribute('aria-label', 'Buli chat');
      partyChat.setAttribute('aria-hidden', 'true');
      partyChat.inert = true;
      toggle.className = 'party-chat-toggle';
      toggle.type = 'button';
      toggle.textContent = '‹';
      toggle.setAttribute('aria-label', 'Chat megnyitása');
      toggle.setAttribute('aria-controls', partyChat.id);
      toggle.setAttribute('aria-expanded', 'false');
      if (partyChatHasUnread) {
        toggle.classList.add('has-new-message');
        toggle.setAttribute('aria-label', 'Új chatüzenet érkezett – chat megnyitása');
      }
      toggle.addEventListener('click', () => {
        const isOpen = shell.classList.toggle('is-open');
        partyChat.inert = !isOpen;
        partyChat.setAttribute('aria-hidden', String(!isOpen));
        if (isOpen) {
          partyChatHasUnread = false;
          toggle.classList.remove('has-new-message');
        }
        toggle.textContent = isOpen ? '›' : '‹';
        toggle.setAttribute('aria-label', isOpen ? 'Chat bezárása' : 'Chat megnyitása');
        toggle.setAttribute('aria-expanded', String(isOpen));
        if (!isOpen && partyChat.contains(document.activeElement)) toggle.focus();
      });
      shell.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && shell.classList.contains('is-open')) {
          toggle.click();
          toggle.focus();
        }
      });
      shell.append(partyChat, toggle);
      $('#page-content').append(shell);
    }
  }
  if (allapot.view === 'profile') {
    const form = $('#profile-form');
    if (form) form.dataset.themeMode = allapot.user.settings?.theme || 'light';
  }
  enhanceNumberInputs($('#page-content'));
  if ($('#youtube-player')) initializeYouTubePlayer();
  if (allapot.view === 'archive' || allapot.view === 'party-detail') await loadGalleryImages();
  if (allapot.view === 'discover') initDiscoveryMap(allapot.discoverParties);
  if (allapot.view === 'party-detail' && allapot.activeParty?._id && $('#party-chat-messages')) {
    const partyId = allapot.activeParty._id;
    await refreshPartyChat(partyId, true, true);
    if (allapot.view === 'party-detail' && allapot.activeParty?._id === partyId)
      partyChatTimer = setInterval(() => refreshPartyChat(partyId), 2000);
  }
  if (allapot.view === 'party-detail' && allapot.activeParty?._id && $('#party-music-content')) {
    const partyId = allapot.activeParty._id;
    partyMusicTimer = setInterval(() => refreshPartyMusic(partyId), 7000);
  }
}
function joinModal(prefill = '') {
  openModal(
    'Csatlakozás meghívókóddal',
    `<form id="join-form"><label class="field">Meghívókód<input name="inviteCode" value="${esc(prefill)}" required></label><button class="button button-dark">Csatlakozás →</button></form>`
  );
}
// A keresőmezőben megadott név alapján szerveroldali ismerőskeresést végez.
async function searchFriends() {
  const q = $('#friend-search')?.value.trim();
  if (!q) return;
  const { users } = await api(`/users/search?q=${encodeURIComponent(q)}`);
  $('#friend-results').innerHTML =
    users
      .map(
        (p) =>
          `<div class="person-row">${avatarMarkup(p)}<strong>${esc(p.nickname)}</strong><button class="button button-outline button-small" data-action="send-friend" data-user="${p.id}">＋ Barát</button></div>`
      )
      .join('') || '<p class="muted">Nincs találat.</p>';
}
// Navigációs gombok és eseményműveletek közös eseménykezelője.
// Egyetlen kattintásfigyelő kezeli a dinamikusan létrejövő gombokat és linkeket.
document.addEventListener('focusin', (event) => {
  if (event.target.id !== 'party-chat-input') return;
  const form = event.target.closest('#party-chat-form');
  $('#chat-mention-picker', form)?.classList.add('hidden');
  $('[data-action="toggle-mention-picker"]', form)?.setAttribute('aria-expanded', 'false');
});
document.addEventListener('click', async (event) => {
  const preset = event.target.closest('[data-theme-preset]');
  if (preset) {
    const form = preset.closest('#profile-form');
    if (!form) return;
    const colors = JSON.parse(preset.dataset.colors);
    const theme = preset.dataset.themePreset;
    form.dataset.themeMode = theme;
    form.elements.theme.checked = theme === 'dark' || theme === 'contrast-dark';
    form.elements.primaryColor.value = colors.primary;
    form.elements.accentColor.value = colors.accent;
    form.elements.backgroundColor.value = colors.background;
    form.elements.selectionColor.value = colors.selection;
    form.elements.fieldColor.value = colors.field;
    applyThemeColors(theme, colors);
    syncThemeToggle(theme);
    applyMapTheme();
    return;
  }
  const nav = event.target.closest('[data-view]');
  if (nav) {
    if (nav instanceof HTMLAnchorElement) event.preventDefault();
    await navigateView(nav.dataset.view);
    return;
  }
  const friendProfile = event.target.closest('[data-profile-user]');
  if (friendProfile) {
    try {
      const { user } = await api(`/users/${encodeURIComponent(friendProfile.dataset.profileUser)}`);
      allapot.viewedProfile = user;
      allapot.view = 'friend-profile';
      saveRoute();
      await render();
    } catch (error) {
      toast(error.message, true);
    }
    return;
  }
  const partyCard = event.target.closest('.party-card[data-party]');
  if (partyCard) {
    await openParty(partyCard.dataset.party);
    return;
  }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'capture-chat-hotkey') {
    const setting = button.closest('.chat-hotkey-setting');
    button.classList.add('is-capturing');
    button.textContent = 'Nyomj le egy billentyűt…';
    return;
  }
  try {
    if (
      action === 'save-current-theme' ||
      action === 'save-theme-slot' ||
      action === 'load-theme-slot' ||
      action === 'rename-theme-slot' ||
      action === 'delete-theme-slot'
    ) {
      const form = button.closest('#profile-form');
      if (!form) return;
      const slot = Number(button.dataset.slot);
      const customThemes = (allapot.user.settings?.customThemes || []).filter(
        (savedTheme) => savedTheme?.saved
      );
      if (action === 'rename-theme-slot' || action === 'delete-theme-slot') {
        if (!Number.isInteger(slot) || slot < 0 || slot >= customThemes.length) return;
        const themeName = customThemes[slot].name || `Saját téma ${slot + 1}`;
        if (action === 'delete-theme-slot') {
          if (!window.confirm(`Törlöd a(z) „${themeName}” saját témát?`)) return;
          customThemes.splice(slot, 1);
        } else {
          const nextName = window.prompt('A saját téma új neve:', themeName);
          if (nextName === null) return;
          const trimmedName = nextName.trim();
          if (!trimmedName || trimmedName.length > 40)
            return toast('A név 1–40 karakter hosszú legyen.', true);
          customThemes[slot] = { ...customThemes[slot], name: trimmedName };
        }
        const { user } = await api('/users/me', {
          method: 'PATCH',
          body: JSON.stringify({ settings: { customThemes } }),
        });
        allapot.user = { ...user, id: user.id || user._id };
        await render();
        toast(action === 'delete-theme-slot' ? 'A saját téma törölve.' : 'A saját téma átnevezve.');
        return;
      }
      if (action === 'save-current-theme' || action === 'save-theme-slot') {
        if (action === 'save-theme-slot' && (!Number.isInteger(slot) || slot < 0 || slot > 1))
          return;
        const targetSlot = action === 'save-current-theme' ? customThemes.length : slot;
        if (targetSlot > customThemes.length)
          return toast('A témákat sorrendben mentsd el, hogy ne maradjon üres hely.');
        if (targetSlot === customThemes.length && customThemes.length >= 2)
          return toast('Legfeljebb két saját témát menthetsz el.', true);
        const savedTheme = {
          theme: form.dataset.themeMode || allapot.user.settings?.theme || 'light',
          saved: true,
          name: customThemes[targetSlot]?.name || `Saját téma ${targetSlot + 1}`,
          primary: form.elements.primaryColor.value,
          accent: form.elements.accentColor.value,
          background: form.elements.backgroundColor.value,
          selection: form.elements.selectionColor.value,
          field: form.elements.fieldColor.value,
        };
        customThemes[targetSlot] = savedTheme;
        const { user } = await api('/users/me', {
          method: 'PATCH',
          body: JSON.stringify({ settings: { customThemes } }),
        });
        allapot.user = { ...user, id: user.id || user._id };
        await render();
        toast(`A saját téma elmentve (${targetSlot + 1}. hely).`);
        return;
      }
      if (!Number.isInteger(slot) || slot < 0 || slot > 1) return;
      const saved = customThemes[slot];
      if (!saved?.saved) return;
      const colors = {
        primary: saved.primary,
        accent: saved.accent,
        background: saved.background,
        selection: saved.selection,
        field: saved.field,
      };
      const { user } = await api('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ settings: { theme: saved.theme, colors } }),
      });
      allapot.user = { ...user, id: user.id || user._id };
      showApp();
      await render();
      syncThemeToggle(saved.theme);
      applyMapTheme();
      toast(`Saját téma betöltve (${slot + 1}. hely).`);
      return;
    }
    if (action === 'step-number') {
      const input = button.parentElement.querySelector('input[type="number"]');
      const step = input.step === 'any' ? 1 : Number(input.step) || 1;
      const minimum = input.min === '' ? null : Number(input.min);
      const maximum = input.max === '' ? null : Number(input.max);
      const current = input.value === '' ? (minimum ?? 0) : Number(input.value);
      const next = Math.min(
        maximum ?? Infinity,
        Math.max(minimum ?? -Infinity, current + step * Number(button.dataset.step))
      );
      const decimals = input.step.includes('.') ? input.step.split('.')[1].length : 0;
      input.value = String(Number(next.toFixed(decimals)));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    if (action === 'select-music-playlist') {
      allapot.selectedMusicPlaylistId = button.dataset.playlist;
      allapot.musicSearchResults = [];
      await render();
      return;
    }
    if (action === 'toggle-playlist-invite') {
      const section = button.closest('#playlist-sharing');
      const form = $('#playlist-invite-form', section);
      const expanded = form.classList.toggle('hidden') === false;
      button.setAttribute('aria-expanded', String(expanded));
      if (expanded) $('select[name="userId"]', form)?.focus();
      return;
    }
    if (action === 'revoke-playlist-invite') {
      await api(
        `/music/playlists/${encodeURIComponent(button.dataset.playlist)}/invites/${encodeURIComponent(button.dataset.user)}`,
        { method: 'DELETE' }
      );
      const { playlists, sharedPlaylists } = await api('/music/playlists');
      allapot.musicPlaylists = playlists;
      allapot.sharedMusicPlaylists = Array.isArray(sharedPlaylists) ? sharedPlaylists : [];
      const selected = playlists.find((playlist) => playlist._id === button.dataset.playlist);
      const sharing = $('#playlist-sharing');
      if (selected && sharing) sharing.outerHTML = playlistInviteSection(selected);
      toast('A műsorlista hozzáférése visszavonva.');
      return;
    }
    if (action === 'attach-shared-playlist') {
      const selector = $(`[data-shared-party-select="${CSS.escape(button.dataset.playlist)}"]`);
      const partyId = selector?.value;
      if (!partyId) return toast('Válassz egy bulit a hozzáadáshoz.', true);
      await api(`/parties/${encodeURIComponent(partyId)}/music/playlist`, {
        method: 'PUT',
        body: JSON.stringify({ playlistId: button.dataset.playlist }),
      });
      toast('A megosztott műsorlista hozzáadva a bulihoz.');
      await openParty(partyId);
      return;
    }
    if (action === 'play-track') {
      const scope = button.dataset.playerScope;
      const playlistId = button.dataset.playerPlaylist;
      const partyId = button.dataset.playerParty;
      const trackId = button.dataset.playerTrack;
      const queue =
        scope === 'personal'
          ? allapot.musicPlaylists.find((playlist) => playlist._id === playlistId)?.tracks || []
          : allapot.activeParty?.musicPlaylist?.tracks || [];
      const shuffle = Boolean(allapot.musicShuffle[`${scope === 'personal' ? 'playlist' : 'party'}:${scope === 'personal' ? playlistId : partyId}`]);
      allapot.playingTrack = {
        videoId: button.dataset.videoId,
        title: button.dataset.title,
        artist: button.dataset.artist,
        scope,
        playlistId,
        partyId,
        trackId,
        shuffle,
        shuffleRemaining: shuffle ? shuffledTrackIds(queue, trackId) : [],
      };
      await render();
      return;
    }
    if (action === 'connect-spotify') {
      const { url } = await api('/music/spotify/connect');
      location.assign(url);
      return;
    }
    if (action === 'toggle-music-shuffle') {
      const playlistId = button.dataset.playlist;
      const partyId = button.dataset.party;
      const scope = playlistId ? 'personal' : 'party';
      const key = `${scope === 'personal' ? 'playlist' : 'party'}:${playlistId || partyId}`;
      const current =
        allapot.playingTrack?.scope === scope &&
        (scope === 'personal'
          ? allapot.playingTrack.playlistId === playlistId
          : allapot.playingTrack.partyId === partyId)
          ? allapot.playingTrack
          : null;
      const enabled = !(current ? current.shuffle : allapot.musicShuffle[key]);
      allapot.musicShuffle[key] = enabled;
      if (current) {
        current.shuffle = enabled;
        const queue =
          current.scope === 'personal'
            ? allapot.musicPlaylists.find((playlist) => playlist._id === current.playlistId)?.tracks || []
            : allapot.activeParty?.musicPlaylist?.tracks || [];
        current.shuffleRemaining = enabled ? shuffledTrackIds(queue, current.trackId) : [];
      }
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
      button.querySelector('span').textContent = `Shuffle ${enabled ? 'be' : 'ki'}`;
    }
    if (action === 'delete-music-playlist' && window.confirm('Biztosan törlöd ezt a műsorlistát?')) {
      await api(`/music/playlists/${encodeURIComponent(button.dataset.playlist)}`, {
        method: 'DELETE',
      });
      if (allapot.selectedMusicPlaylistId === button.dataset.playlist)
        allapot.selectedMusicPlaylistId = null;
      const { playlists } = await api('/music/playlists');
      allapot.musicPlaylists = playlists;
      await render();
      toast('A műsorlista törölve.');
      return;
    }
    if (action === 'add-personal-track') {
      const form = button.closest('.music-library')?.querySelector('#music-search-form');
      const playlistId = form?.dataset.playlistId;
      const { playlist } = await api(`/music/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: 'POST',
        body: JSON.stringify({
          videoId: button.dataset.videoId,
          title: button.dataset.title,
          artist: button.dataset.artist,
          thumbnail: button.dataset.thumbnail,
        }),
      });
      updatePersonalPlaylistView(playlist);
      form.reset();
      $('#music-search-results', form.parentElement).innerHTML = '';
      toast('A zeneszám hozzáadva a listához.');
      return;
    }
    if (action === 'add-party-track') {
      const form = button.closest('.party-music')?.querySelector('#music-search-form');
      const partyId = form?.dataset.partyId;
      await api(`/parties/${encodeURIComponent(partyId)}/music/tracks`, {
        method: 'POST',
        body: JSON.stringify({
          videoId: button.dataset.videoId,
          title: button.dataset.title,
          artist: button.dataset.artist,
          thumbnail: button.dataset.thumbnail,
        }),
      });
      form.reset();
      $('#music-search-results', form.parentElement).innerHTML = '';
      await refreshPartyMusic(partyId);
      toast('A zeneszám bekerült a közös sor végére.');
      return;
    }
    if (action === 'delete-music-track' && window.confirm('Biztosan törlöd ezt a zeneszámot?')) {
      if (button.dataset.playlist) {
        await api(
          `/music/playlists/${encodeURIComponent(button.dataset.playlist)}/tracks/${encodeURIComponent(button.dataset.track)}`,
          { method: 'DELETE' }
        );
        const { playlists } = await api('/music/playlists');
        allapot.musicPlaylists = playlists;
        await render();
      } else {
        const partyId = button.dataset.party;
        await api(
          `/parties/${encodeURIComponent(partyId)}/music/tracks/${encodeURIComponent(button.dataset.track)}`,
          { method: 'DELETE' }
        );
        const searchForm = $('#music-search-form');
        if (searchForm) {
          searchForm.reset();
          $('#music-search-results', searchForm.parentElement).innerHTML = '';
        }
        await refreshPartyMusic(partyId);
      }
      toast('A zeneszám törölve.');
      return;
    }
    if (action === 'detach-party-playlist') {
      const partyId = button.dataset.party;
      await api(`/parties/${encodeURIComponent(partyId)}/music/playlist`, {
        method: 'PUT',
        body: JSON.stringify({ playlistId: null }),
      });
      await openParty(partyId);
      toast('A közös műsorlista leválasztva.');
      return;
    }
    if (action === 'open-notification') {
      if (button.dataset.notificationType === 'price-watch') {
        if (button.dataset.party) await openParty(button.dataset.party);
        else await navigateView('parties');
        return;
      }
      if (button.dataset.notificationType === 'friend-request') {
        await navigateView('friends');
        return;
      }
      if (!button.dataset.party)
        return toast('Ehhez az értesítéshez nem tartozik megnyitható oldal.');
      allapot.pendingChatMessageId =
        button.dataset.notificationType === 'party-mention'
          ? button.dataset.chatMessage || null
          : null;
      await openParty(button.dataset.party);
      return;
    }
    if (action === 'toggle-mention-picker') {
      const picker = $('#chat-mention-picker');
      const expanded = picker.classList.toggle('hidden') === false;
      button.setAttribute('aria-expanded', String(expanded));
    }
    if (action === 'mention-user') {
      const form = button.closest('#party-chat-form');
      const input = $('#party-chat-input', form);
      const username = button.dataset.username;
      const mentionedUserIds = JSON.parse(form.dataset.mentionedUserIds || '[]');
      const selectedIndex = mentionedUserIds.indexOf(button.dataset.user);
      if (selectedIndex >= 0) {
        const tokenPattern = new RegExp(`(^|\\s)@${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|\\s|[.,!?;:])`, 'i');
        const match = tokenPattern.exec(input.value);
        if (match) {
          let start = match.index + match[1].length;
          let end = start + username.length + 1;
          if (/\s/.test(input.value[end] || '')) end += 1;
          else if (start > 0 && /\s/.test(input.value[start - 1])) start -= 1;
          input.setRangeText('', start, end, 'preserve');
        }
        mentionedUserIds.splice(selectedIndex, 1);
      } else {
        const token = `@${username}`;
        const start = input.selectionStart;
        const end = input.selectionEnd;
        const prefix = start > 0 && !/\s/.test(input.value[start - 1]) ? ' ' : '';
        const suffix = ' ';
        const insertion = `${prefix}${token}${suffix}`;
        if (input.value.length + insertion.length - (end - start) > input.maxLength)
          return toast('Az üzenet elérte a maximális hosszát.', true);
        input.setRangeText(insertion, start, end, 'end');
        mentionedUserIds.push(button.dataset.user);
      }
      form.dataset.mentionedUserIds = JSON.stringify(mentionedUserIds);
      const selected = mentionedUserIds.includes(button.dataset.user);
      button.classList.toggle('is-mentioned', selected);
      button.setAttribute('aria-pressed', String(selected));
      button.innerHTML = selected
        ? `<strong>✓ @${esc(username)}</strong><small>Megjelölve · kattints a kivételhez</small>`
        : `<strong>@${esc(username)}</strong><small>${esc(button.dataset.nickname)}</small>`;
      $('#chat-mention-picker', form).classList.add('hidden');
      $('[data-action="toggle-mention-picker"]', form).setAttribute('aria-expanded', 'false');
      input.focus();
    }
    if (action === 'create') partyModal();
    if (action === 'edit-party' && allapot.activeParty?.host?._id === allapot.user.id)
      partyModal(allapot.activeParty);
    if (action === 'join-code' ) joinModal($('#invite-code')?.value || '');
    if (action === 'find-address') await findPartyAddress();
    if (action === 'view-party') await openParty(button.dataset.party);
    if (action === 'close-modal' || (action === 'dismiss-modal' && event.target === button))
      $('#modal-root').innerHTML = '';
    if (action === 'preview-profile-image') openImageViewer(button.dataset.image);
    if (action === 'preview-gallery-image') {
      const image = $('img[data-gallery-image]', button);
      if (image?.src.startsWith('blob:')) openImageViewer(image.src);
    }
    if (
      action === 'close-image-viewer' ||
      (action === 'dismiss-image-viewer' && event.target === button)
    )
      $('#modal-root').innerHTML = '';
    if (action === 'logout') logout();
    if (action === 'search-friends') await searchFriends();
    if (action === 'send-friend') {
      await api(`/users/friends/request/${button.dataset.user}`, { method: 'POST' });
      button.disabled = true;
      button.textContent = 'Elküldve';
      if (allapot.viewedProfile?.id === button.dataset.user)
        allapot.viewedProfile.requestSent = true;
      toast('Barátfelkérés elküldve.');
    }
    if (action === 'accept-friend') {
      await api(`/users/friends/requests/${button.dataset.user}/accept`, { method: 'POST' });
      await refreshData();
      if (allapot.view === 'friend-profile' && allapot.viewedProfile?.id === button.dataset.user) {
        const { user } = await api(`/users/${encodeURIComponent(button.dataset.user)}`);
        allapot.viewedProfile = user;
      }
      await render();
      toast('Felkérés elfogadva.');
    }
    if (action === 'invite-friend') {
      const id = button.dataset.party || allapot.activeParty?._id;
      if (!id) return toast('Nyisd meg a bulit a meghíváshoz.');
      const result = await api(`/parties/${id}/invite`, {
        method: 'POST',
        body: JSON.stringify({ userId: button.dataset.user }),
      });
      toast(result.message);
    }
    if (action === 'respond-invite-request') {
      const result = await api(
        `/parties/${button.dataset.party}/invite-requests/${button.dataset.notification}/respond`,
        { method: 'POST', body: JSON.stringify({ status: button.dataset.status }) }
      );
      await refreshData();
      await render();
      toast(result.message);
    }
    if (action === 'respond') {
      await api(`/parties/${button.dataset.party}/respond`, {
        method: 'POST',
        body: JSON.stringify({ status: button.dataset.status }),
      });
      await refreshData();
      await render();
    }
    if (action === 'read-all') {
      await api('/notifications/read', { method: 'PATCH' });
      await refreshData();
      await render();
    }
    if (action === 'copy-code') {
      await navigator.clipboard.writeText(button.dataset.code);
      toast('Kód másolva.');
    }
    if (action === 'open-price-watch') {
      const currentPrice = Number(button.dataset.price);
      openModal(
        'Árfigyelő beállítása',
        `<form id="price-watch-form" data-product-id="${esc(button.dataset.product)}" data-party-id="${esc(button.dataset.party)}"><p class="muted">${esc(button.dataset.name)} · jelenlegi ár: ${new Intl.NumberFormat(localeOf()).format(currentPrice)} Ft</p><label class="field">Értesíts, ha az ár legfeljebb<input name="targetPrice" type="number" min="1" max="100000000" step="1" value="${Math.max(1, currentPrice - 100)}" required></label><div class="modal-actions"><button class="button button-outline" type="button" data-action="close-modal">Mégse</button><button class="button button-dark" type="submit">Árfigyelő mentése</button></div></form>`
      );
    }
    if (action === 'add-product-to-list') {
      await api(`/parties/${encodeURIComponent(button.dataset.party)}/items`, {
        method: 'POST',
        body: JSON.stringify({ name: button.dataset.name, quantity: 1, category: 'egyéb', price: 0, icon: '🛒' }),
      });
      await openParty(button.dataset.party);
      toast('A termék bekerült a Ki mit hoz? listába.');
    }
    if (action === 'remove-price-watch') {
      await api(`/prices/watches/${encodeURIComponent(button.dataset.watch)}`, { method: 'DELETE' });
      await render();
      toast('Az árfigyelő törölve.');
    }
    if (action === 'join-public') {
      const { party } = await api(`/parties/${button.dataset.party}/join`, { method: 'POST' });
      await refreshData();
      await openParty(party._id);
    }
    if (action === 'buy-ticket') {
      button.disabled = true;
      button.textContent = 'Biztonságos fizetési oldal megnyitása…';
      const { checkoutUrl } = await api(`/payments/parties/${encodeURIComponent(button.dataset.party)}/checkout`, {
        method: 'POST',
      });
      location.assign(checkoutUrl);
    }
    if (action === 'leave-party' && window.confirm('Biztosan kilépsz ebből a buliból?')) {
      const partyId = button.dataset.party;
      const result = await api(`/parties/${encodeURIComponent(partyId)}/leave`, { method: 'POST' });
      allapot.activeParty = null;
      await refreshData();
      allapot.view = 'parties';
      saveRoute('replace');
      await render();
      toast(result.message);
    }
    if (action === 'toggle-cost-summary') {
      const summary = $('#cost-summary');
      summary.classList.toggle('hidden');
      const expanded = !summary.classList.contains('hidden');
      button.setAttribute('aria-expanded', String(expanded));
      button.textContent = expanded ? 'Összegzés elrejtése' : 'Összegzés';
    }
    if (action === 'delete-item' && window.confirm('Biztosan törlöd ezt a tételt?')) {
      await api(`/parties/${button.dataset.party}/items/${button.dataset.item}`, {
        method: 'DELETE',
      });
      await openParty(button.dataset.party);
      toast('A tétel törölve.');
    }
    if (
      action === 'remove-member' &&
      window.confirm('Biztosan eltávolítod ezt a résztvevőt a buliból?')
    ) {
      await api(`/parties/${button.dataset.party}/members/${button.dataset.user}`, {
        method: 'DELETE',
      });
      await openParty(button.dataset.party);
      toast('A résztvevő eltávolítva a buliból.');
    }
  } catch (error) {
    toast(error.message, true);
  }
});
// Billentyűparancsok: például az Escape bezárja a képnagyítót.
document.addEventListener('keydown', (event) => {
  const captureButton = $('.chat-hotkey-setting .is-capturing');
  if (captureButton) {
    const setting = captureButton.closest('.chat-hotkey-setting');
    const input = $('input[name="chatHotkey"]', setting);
    if (event.key === 'Escape') {
      captureButton.textContent = input.value || 'Tab';
      captureButton.classList.remove('is-capturing');
      event.preventDefault();
      return;
    }
    if (event.ctrlKey || event.altKey || event.metaKey || event.key === 'Shift') return;
    if (
      event.key.length === 1 ||
      event.key === 'Tab' ||
      /^F(?:[1-9]|1[0-2])$/.test(event.key) ||
      /^Arrow(Up|Down|Left|Right)$/.test(event.key)
    ) {
      event.preventDefault();
      input.value = event.key === ' ' ? 'Space' : event.key;
      captureButton.textContent = event.key === ' ' ? 'Space' : event.key;
      captureButton.classList.remove('is-capturing');
    }
    return;
  }
  const drawer = $('#party-chat-drawer');
  const drawerToggle = $('.party-chat-toggle');
  const hotkey = allapot.user?.settings?.chatHotkey || 'Tab';
  const pressedKey = event.key === ' ' ? 'Space' : event.key;
  if (
    allapot.view === 'party-detail' &&
    drawer &&
    drawerToggle &&
    pressedKey === hotkey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    event.preventDefault();
    drawerToggle.click();
    return;
  }
  if (event.key === 'Escape' && $('#modal-root .image-viewer-backdrop'))
    $('#modal-root').innerHTML = '';
  if (
    (event.key === 'Enter' || event.key === ' ') &&
    event.target.matches('.notification-clickable')
  ) {
    event.preventDefault();
    event.target.click();
  }
  if (event.key === 'Enter' && !event.shiftKey && event.target.matches('#party-chat-input')) {
    event.preventDefault();
    event.target.form.requestSubmit();
  }
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-profile-user]')) {
    event.preventDefault();
    event.target.click();
  }
});
// A böngésző vissza/előre gombjaival a korábban megnyitott nézetet állítjuk vissza.
window.addEventListener('popstate', (event) => {
  if (!allapot.user) return;
  restoreRoute(event.state).catch((error) => toast(error.message, true));
});
// Belépés, buli létrehozás/szerkesztés, csatlakozás és profilmentés.
// Az űrlapküldéseket itt irányítjuk a megfelelő API-művelethez.
document.addEventListener('submit', async (event) => {
  const form = event.target;
  try {
    if (form.id === 'product-search-form') {
      event.preventDefault();
      await searchProducts(new FormData(form).get('q'), form.dataset.partyId);
      return;
    }
    if (form.id === 'price-watch-form') {
      event.preventDefault();
      const targetPrice = Number(new FormData(form).get('targetPrice'));
      await api('/prices/watches', {
        method: 'POST',
        body: JSON.stringify({ productId: form.dataset.productId, partyId: form.dataset.partyId, targetPrice }),
      });
      $('#modal-root').innerHTML = '';
      await render();
      toast('Az árfigyelő elmentve.');
      return;
    }
    if (form.id === 'playlist-invite-form') {
      event.preventDefault();
      const userId = new FormData(form).get('userId');
      await api(`/music/playlists/${encodeURIComponent(form.dataset.playlistId)}/invites`, {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      const { playlists, sharedPlaylists } = await api('/music/playlists');
      allapot.musicPlaylists = playlists;
      allapot.sharedMusicPlaylists = Array.isArray(sharedPlaylists) ? sharedPlaylists : [];
      const selected = playlists.find((playlist) => playlist._id === form.dataset.playlistId);
      const sharing = $('#playlist-sharing');
      if (selected && sharing) sharing.outerHTML = playlistInviteSection(selected);
      toast('A műsorlista megosztva az ismerőssel.');
      return;
    }
    if (form.id === 'music-import-form') {
      event.preventDefault();
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      submit.textContent = 'Importálás…';
      try {
        const { playlist, message } = await api('/music/playlists/import', {
          method: 'POST',
          body: JSON.stringify({ url: new FormData(form).get('url') }),
        });
        const { playlists } = await api('/music/playlists');
        allapot.musicPlaylists = playlists;
        const list = $('#music-playlist-list');
        if (list)
          list.innerHTML = playlists
            .map((item) => musicPlaylistCardMarkup(item, allapot.selectedMusicPlaylistId))
            .join('');
        if (!allapot.selectedMusicPlaylistId) {
          allapot.selectedMusicPlaylistId = playlist._id;
          await render();
        } else if (allapot.playingTrack?.scope !== 'personal') {
          allapot.selectedMusicPlaylistId = playlist._id;
          await render();
        }
        form.reset();
        toast(message);
      } finally {
        if (submit.isConnected) {
          submit.disabled = false;
          submit.innerHTML = '<i class="fa-solid fa-download" aria-hidden="true"></i> Importálás';
        }
      }
      return;
    }
    if (form.id === 'music-playlist-form') {
      event.preventDefault();
      const { playlist } = await api('/music/playlists', {
        method: 'POST',
        body: JSON.stringify({ title: new FormData(form).get('title') }),
      });
      const { playlists } = await api('/music/playlists');
      allapot.musicPlaylists = playlists;
      const list = $('#music-playlist-list');
      if (list)
        list.innerHTML = playlists
          .map((item) => musicPlaylistCardMarkup(item, allapot.selectedMusicPlaylistId))
          .join('');
      if (!allapot.playingTrack) {
        allapot.selectedMusicPlaylistId = playlist._id;
        await render();
      }
      form.reset();
      toast('A műsorlista elkészült.');
      return;
    }
    if (form.id === 'music-search-form') {
      event.preventDefault();
      const query = new FormData(form).get('query').trim();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      button.textContent = 'Keresés…';
      try {
        const { tracks } = await api(`/music/search?q=${encodeURIComponent(query)}`);
        if (!form.isConnected) return;
        $('#music-search-results', form.parentElement).innerHTML = tracks
          .map((track) => musicSearchResult(track, form.dataset.partyId ? 'add-party-track' : 'add-personal-track'))
          .join('') || '<p class="muted">Nincs találat. Próbálj más címet vagy előadót.</p>';
      } finally {
        if (button.isConnected) {
          button.disabled = false;
          button.textContent = 'Keresés';
        }
      }
      return;
    }
    if (form.id === 'auth-form') {
      event.preventDefault();
      if (allapot.authMode === 'register') {
        const result = await api('/auth/register', { method: 'POST', body: new FormData(form) });
        form.reset();
        $$('.file-upload-name', form).forEach((label) => {
          label.textContent = 'JPG, PNG vagy WebP · legfeljebb 5 MB';
        });
        setAuthMode('login');
        toast(result.message);
      } else {
        const result = await api('/auth/login', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(new FormData(form))),
        });
        allapot.token = result.token;
        allapot.user = { ...result.user, id: result.user.id || result.user._id };
        localStorage.setItem('KiMitHoz-token', allapot.token);
        if (new URLSearchParams(location.search).has('register'))
          history.replaceState(history.state, '', `${location.pathname}${location.hash}`);
        showApp();
        await refreshData();
        startPresenceHeartbeat();
        allapot.view = 'home';
        saveRoute('replace');
        await render();
      }
    }
    if (form.id === 'party-form') {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      data.maxGuests = Number(data.maxGuests);
      data.ticketPrice = Number(data.ticketPrice);
      data.minAge = Number(data.minAge);
      const lat = data.coordinatesLat;
      const lng = data.coordinatesLng;
      delete data.coordinatesLat;
      delete data.coordinatesLng;
      data.coordinates = lat !== '' && lng !== '' ? { lat: Number(lat), lng: Number(lng) } : null;
      if (data.visibility === 'private') data.coordinates = null;
      const id = form.dataset.partyId;
      if (id) {
        const { party } = await api(`/parties/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(data),
        });
        $('#modal-root').innerHTML = '';
        await refreshData();
        allapot.activeParty = party;
        await render();
        toast('A buli adatai frissültek.');
      } else {
        const { party } = await api('/parties', { method: 'POST', body: JSON.stringify(data) });
        $('#modal-root').innerHTML = '';
        await refreshData();
        await openParty(party._id);
        toast('A buli elkészült!');
      }
    }
    if (form.id === 'delete-party-form') {
      event.preventDefault();
      const confirmation = new FormData(form).get('confirmation').trim();
      if (confirmation !== form.dataset.partyTitle) {
        toast('A beírt név nem egyezik a buli nevével.', true);
        return;
      }
      await api(`/parties/${form.dataset.partyId}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmation }),
      });
      $('#modal-root').innerHTML = '';
      allapot.activeParty = null;
      await refreshData();
      allapot.view = 'parties';
      saveRoute('replace');
      await render();
      toast('A buli törölve.');
    }
    if (form.id === 'join-form') {
      event.preventDefault();
      const { party } = await api('/parties/join', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      $('#modal-root').innerHTML = '';
      await refreshData();
      await openParty(party._id);
    }
    if (form.id === 'item-form') {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      data.price = Number(data.price);
      data.icon = data.icon.trim();
      if (!emojiOnly.test(data.icon) && !isImageUrl(data.icon)) {
        form.elements.icon.setCustomValidity('Adj meg egyetlen emojit vagy http(s) kép URL-t.');
        form.elements.icon.reportValidity();
        return;
      }
      form.elements.icon.setCustomValidity('');
      await api(`/parties/${allapot.activeParty._id}/items`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      await openParty(allapot.activeParty._id);
    }
    if (form.id === 'party-chat-form') {
      event.preventDefault();
      const text = new FormData(form).get('text').trim();
           if (!text) return;
      const mentionedUserIds = JSON.parse(form.dataset.mentionedUserIds || '[]');
      await api(`/parties/${encodeURIComponent(form.dataset.partyId)}/chat/messages`, {
        method: 'POST',
        body: JSON.stringify({ text, mentionedUserIds }),
      });
      form.reset();
      form.dataset.mentionedUserIds = '[]';
      $$('.chat-mention-option', form).forEach((option) => {
        option.classList.remove('is-mentioned');
        option.setAttribute('aria-pressed', 'false');
        option.innerHTML = `<strong>@${esc(option.dataset.username)}</strong><small>${esc(option.dataset.nickname)}</small>`;
      });
      await refreshPartyChat(form.dataset.partyId, true, true);
    }
    if (form.id === 'profile-form') {
      event.preventDefault();
      const d = Object.fromEntries(new FormData(form));
      const { user } = await api('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          nickname: d.nickname,
          avatar: d.avatar.trim(),
          bio: d.bio,
          settings: {
            theme: form.dataset.themeMode || (form.elements.theme.checked ? 'dark' : 'light'),
            language: d.language,
            notifications: form.elements.notifications.checked,
            chatHotkey: d.chatHotkey || 'Tab',
            colors: {
              primary: d.primaryColor,
              accent: d.accentColor,
              background: d.backgroundColor,
              selection: d.selectionColor,
              field: d.fieldColor,
            },
          },
        }),
      });
      allapot.user = { ...user, id: user.id || user._id };
      showApp();
      await refreshData();
      await render();
      toast('A profilod frissült.');
    }
  } catch (error) {
    toast(error.message, true);
  }
});
// A privát/nyilvános kapcsoló vezérli a térképes helyválasztót.
// Fájl- és választómezők változásakor elindítja a feltöltést vagy frissíti a térképet.
document.addEventListener('change', (event) => {
  if (event.target.id === 'party-music-playlist') {
    const form = event.target.form;
    const playlistId = event.target.value;
    if (!playlistId) return;
    api(`/parties/${encodeURIComponent(form.dataset.partyId)}/music/playlist`, {
      method: 'PUT',
      body: JSON.stringify({ playlistId }),
    })
      .then(async () => {
        await openParty(form.dataset.partyId);
        toast('A műsorlista megosztva a buli résztvevőivel.');
      })
      .catch((error) => toast(error.message, true));
    return;
  }
  // A nyelvválasztó azonnali előnézetet ad; a profilmentés tartósítja a beállítást.
  if (event.target.name === 'language' && event.target.form?.id === 'profile-form') {
    window.KiMitHozI18n?.nyelvBeallitasa(event.target.value);
    return;
  }
  if (
    event.target.form?.id === 'profile-form' &&
    event.target.matches('input[type="color"], input[name="theme"]')
  ) {
    const form = event.target.form;
    const currentTheme = form.dataset.themeMode || allapot.user.settings?.theme || 'light';
    const theme = event.target.name === 'theme'
      ? form.elements.theme.checked ? 'dark' : 'light'
      : currentTheme;
    const colors = {
      primary: form.elements.primaryColor.value,
      accent: form.elements.accentColor.value,
      background: form.elements.backgroundColor.value,
      selection: form.elements.selectionColor.value,
      field: form.elements.fieldColor.value,
    };
    if (event.target.name === 'theme') {
      Object.assign(colors, colorsForThemeSwitch(theme, currentTheme, colors));
      form.dataset.themeMode = theme;
      form.elements.primaryColor.value = colors.primary;
      form.elements.accentColor.value = colors.accent;
      form.elements.backgroundColor.value = colors.background;
      form.elements.selectionColor.value = colors.selection;
      form.elements.fieldColor.value = colors.field;
    }
    applyThemeColors(theme, colors);
    syncThemeToggle(theme);
    applyMapTheme();
    return;
  }
  if (event.target.matches('#auth-form input[type="file"]')) {
    const name = event.target.files?.[0]?.name || 'JPG, PNG vagy WebP · legfeljebb 5 MB';
    $('.file-upload-name', event.target.closest('.file-upload-field')).textContent = name;
    return;
  }
  if (event.target.id === 'party-gallery-upload') {
    const file = event.target.files?.[0];
    if (!file) return;
    const partyId = event.target.dataset.party;
    const formData = new FormData();
    formData.append('image', file);
    api(`/parties/${encodeURIComponent(partyId)}/gallery`, { method: 'POST', body: formData })
      .then(async ({ message }) => {
        await openParty(partyId);
        toast(message);
      })
      .catch((error) => toast(error.message, true));
    return;
  }
  if (event.target.id === 'profile-avatar-upload') {
    const file = event.target.files?.[0];
    if (!file) return;
    const fileName = $('.file-upload-name', event.target.closest('.file-upload-field'));
    fileName.textContent = file.name;
    const formData = new FormData();
    formData.append('image', file);
    api('/users/me/avatar', { method: 'POST', body: formData })
      .then(async ({ user }) => {
        allapot.user = { ...user, id: user.id || user._id };
        showApp();
        await refreshData();
        await render();
        toast('A profilképed frissült.');
      })
      .catch((error) => {
        fileName.textContent = 'JPG, PNG vagy WebP · legfeljebb 5 MB';
        toast(error.message, true);
      });
    return;
  }
  if (event.target.id === 'party-cover-upload') {
    const file = event.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('image', file);
    api('/parties/cover-image', { method: 'POST', body: formData })
      .then(({ imageUrl }) => {
        $('#party-cover-url').value = imageUrl;
        $('#party-cover-preview').innerHTML =
          `<img src="${esc(imageUrl)}" alt="Borítókép előnézete">`;
        $('#party-cover-preview').classList.remove('hidden');
        toast('A borítókép feltöltve.');
      })
      .catch((error) => toast(error.message, true));
    return;
  }
  if (event.target.id !== 'party-visibility') return;
  const picker = $('#party-location-picker');
  const publicParty = event.target.value === 'public';
  picker.classList.toggle('hidden', !publicParty);
  if (!publicParty) {
    $('#party-form').elements.coordinatesLat.value = '';
    $('#party-form').elements.coordinatesLng.value = '';
    if (partyLocationMap) {
      partyLocationMap.remove();
      partyLocationMap = null;
      partyLocationMarker = null;
    }
    return;
  }
  initPartyLocationMap();
});
// Gépelés közben ellenőrzi a borítókép URL-jét és frissíti az előnézetet.
document.addEventListener('input', (event) => {
  if (event.target.id !== 'party-cover-url') return;
  const preview = $('#party-cover-preview');
  const value = event.target.value.trim();
  event.target.setCustomValidity(
    !value || isCoverImageValue(value)
      ? ''
      : 'Adj meg érvényes http(s) kép URL-t, vagy tölts fel képet.'
  );
  if (!value) {
    preview.innerHTML = '';
    preview.classList.add('hidden');
    return;
  }
  if (!isCoverImageValue(value)) return;
  preview.innerHTML = `<img src="${esc(value)}" alt="Borítókép előnézete">`;
  preview.classList.remove('hidden');
});
document.addEventListener('input', (event) => {
  if (event.target.name !== 'icon' || event.target.form?.id !== 'item-form') return;
  const value = event.target.value.trim();
  event.target.setCustomValidity(
    !value || emojiOnly.test(value) || isImageUrl(value)
      ? ''
      : 'Adj meg egyetlen emojit vagy http(s) kép URL-t.'
  );
});
function chooseAuthBackground(useVideo) {
  const warning = $('#motion-warning');
  const video = $('#auth-background-video');
  const image = $('#auth-background-image');
  warning.classList.add('hidden');
  if (!useVideo) {
    video.pause();
    video.classList.add('hidden');
    image.classList.remove('hidden');
  } else {
    image.classList.add('hidden');
    video.classList.remove('hidden');
    video.play().catch(() => {
      video.classList.add('hidden');
      image.classList.remove('hidden');
    });
  }
  $('#auth-form input[name="email"]').focus({ preventScroll: true });
}
$('#motion-warning-yes').addEventListener('click', () => chooseAuthBackground(true));
$('#motion-warning-no').addEventListener('click', () => chooseAuthBackground(false));
$('#motion-warning-yes').focus();
$('#motion-warning').addEventListener('keydown', (event) => {
  if (event.key === 'Escape') event.preventDefault();
  if (event.key !== 'Tab') return;
  const yes = $('#motion-warning-yes');
  const no = $('#motion-warning-no');
  if (event.shiftKey && document.activeElement === yes) {
    event.preventDefault();
    no.focus();
  } else if (!event.shiftKey && document.activeElement === no) {
    event.preventDefault();
    yes.focus();
  }
});
$$('.auth-tabs button').forEach((button) =>
  button.addEventListener('click', () => setAuthMode(button.dataset.auth))
);
const authPasswordInput = $('#auth-password');
const authPasswordToggle = $('#auth-password-toggle');
function setAuthPasswordVisibility(visible) {
  authPasswordInput.type = visible ? 'text' : 'password';
  authPasswordToggle.setAttribute('aria-pressed', String(visible));
  authPasswordToggle.setAttribute(
    'aria-label',
    visible ? 'Jelszó elrejtése' : 'Jelszó megjelenítése nyomva tartva'
  );
}
authPasswordToggle.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  setAuthPasswordVisibility(true);
  authPasswordToggle.setPointerCapture(event.pointerId);
});
['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach((eventName) =>
  authPasswordToggle.addEventListener(eventName, () => setAuthPasswordVisibility(false))
);
authPasswordToggle.addEventListener('click', (event) => {
  if (event.detail !== 0) return;
  setAuthPasswordVisibility(authPasswordInput.type !== 'text');
});
authPasswordToggle.addEventListener('contextmenu', (event) => event.preventDefault());
$('#theme-toggle').addEventListener('click', async () => {
  try {
    const currentTheme = allapot.user.settings?.theme || 'light';
    const isDark = currentTheme === 'dark' || currentTheme === 'contrast-dark';
    const theme = isDark ? 'light' : 'dark';
    const colors = colorsForThemeSwitch(
      theme,
      currentTheme,
      allapot.user.settings?.colors || defaultThemeColors[currentTheme]
    );
    const { user } = await api('/users/me', {
      method: 'PATCH',
      body: JSON.stringify({ settings: { theme, colors } }),
    });
    allapot.user = { ...user, id: user.id || user._id };
    applyThemeColors(theme, colors);
    const profileForm = $('#profile-form');
    if (profileForm) {
      profileForm.elements.theme.checked = theme === 'dark';
      profileForm.elements.primaryColor.value = colors.primary;
      profileForm.elements.accentColor.value = colors.accent;
      profileForm.elements.backgroundColor.value = colors.background;
      profileForm.elements.selectionColor.value = colors.selection;
      profileForm.elements.fieldColor.value = colors.field;
    }
    syncThemeToggle(theme);
    applyMapTheme();
  } catch (error) {
    toast(error.message, true);
  }
});
$('#create-party-top').addEventListener('click', () => partyModal());
$('#invite-top').addEventListener('click', async () => {
  const registrationUrl = 'https://kimithoz.onrender.com/';
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(registrationUrl);
    else throw new Error('A vágólap API nem érhető el.');
    toast('A regisztrációs meghívó link a vágólapra került.');
  } catch (_error) {
    const temporaryInput = document.createElement('textarea');
    temporaryInput.value = registrationUrl;
    temporaryInput.setAttribute('readonly', '');
    temporaryInput.style.position = 'fixed';
    temporaryInput.style.opacity = '0';
    document.body.append(temporaryInput);
    temporaryInput.select();
    const copied = document.execCommand('copy');
    temporaryInput.remove();
    toast(
      copied
        ? 'A regisztrációs meghívó link a vágólapra került.'
        : 'A meghívó linket nem sikerült a vágólapra másolni.',
      !copied
    );
  }
});
$('#sidebar-profile').addEventListener('click', async () => navigateView('profile'));
$('#mobile-menu').addEventListener('click', () => $('.sidebar').classList.toggle('open'));
// Induláskor ellenőrzi a mentett munkamenetet, majd betölti az első nézetet.
async function handleTicketRedirect() {
  const params = new URLSearchParams(location.search);
  const result = params.get('ticket_payment');
  if (!result) return;
  const orderId = params.get('order_id');
  const partyId = params.get('party_id');
  history.replaceState(history.state, '', `${location.pathname}${location.hash}`);
  if (result === 'cancel') {
    if (partyId) await openParty(partyId);
    toast('A jegyvásárlást megszakítottad.');
    return;
  }
  if (result !== 'success' || !orderId) return;
  try {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { order } = await api(`/payments/orders/${encodeURIComponent(orderId)}`);
      if (order.status === 'paid') {
        await openParty(order.party);
        toast('Sikeres fizetés — a jegyed megvásárolva, a helyed biztosítva.');
        return;
      }
      if (['failed', 'expired', 'refunded'].includes(order.status)) {
        toast('A fizetés nem fejeződött be. Próbáld meg újra a jegyvásárlást.', true);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    toast('A fizetés visszaigazolása folyamatban van. Hamarosan frissítsd a buli oldalát.');
  } catch (error) {
    toast(error.message, true);
  }
}
async function boot() {
  if (new URLSearchParams(location.search).get('register') === '1') {
    setAuthMode('register');
    return;
  }
  if (!allapot.token) return;
  try {
    const { user } = await api('/auth/me');
    allapot.user = { ...user, id: user.id || user._id };
    showApp();
    await refreshData();
    startPresenceHeartbeat();
    if (history.state?.app === 'kimithoz') await restoreRoute(history.state);
    else {
      allapot.view = 'home';
      saveRoute('replace');
      await render();
    }
    await handleTicketRedirect();
    const spotifyStatus = new URLSearchParams(location.search).get('spotify');
    if (spotifyStatus) {
      history.replaceState(history.state, '', `${location.pathname}${location.hash}`);
      if (spotifyStatus === 'connected') toast('A Spotify-fiók csatlakozott. Most importálhatod a listát.');
      else if (spotifyStatus === 'denied') toast('A Spotify-fiók csatlakoztatását megszakítottad.', true);
      else toast('A Spotify-csatlakozás nem sikerült. Ellenőrizd a beállításokat, majd próbáld újra.', true);
    }
  } catch (_error) {
    logout(false);
  }
}
boot();