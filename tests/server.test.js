process.env.JWT_SECRET ||= 'test-secret-for-gallery-tests';

jest.mock('../src/services/cloudinary', () => ({
  CLOUDINARY_PREFIX: 'cloudinary:',
  uploadImage: jest.fn(),
  destroyImage: jest.fn().mockResolvedValue({ result: 'ok' }),
  isCloudinaryId: jest.fn((value) => typeof value === 'string' && value.startsWith('cloudinary:')),
  toCloudinaryId: jest.fn((value) =>
    value.startsWith('cloudinary:') ? value.slice('cloudinary:'.length) : value
  ),
  sendAuthenticatedImage: jest.fn(async (response) =>
    response.type('image/png').send(Buffer.from('mock cloud image'))
  ),
}));

const {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} = require('@jest/globals');
const jwt = require('jsonwebtoken');
const getRequest = require('./helpers/getRequest');
const {
  clearTestDatabase,
  connectTestDatabase,
  disconnectTestDatabase,
} = require('./helpers/database');
const {
  AdminAuditLog,
  Notification,
  Party,
  PartyMessage,
  MusicPlaylist,
  RetailProduct,
  RetailPriceHistory,
  PriceWatch,
  User,
} = require('../src/models');
const request = require('supertest');
const { app } = require('../server');
const { uploadImage, sendAuthenticatedImage } = require('../src/services/cloudinary');
const { searchMusic } = require('../src/services/youtube');
const { importPlaylist, parsePlaylistUrl } = require('../src/services/musicImport');
const { allowedFeedUrl, compareSecret, localBudapestTime, saveStoreProducts } = require('../src/services/priceCatalog');

describe('Szerver és adatbázis', () => {
  beforeAll(async () => {
    await connectTestDatabase();
  });

  beforeEach(() => {
    uploadImage.mockReset();
    uploadImage.mockResolvedValue({
      publicId: 'kimithoz/party-gallery/mock-photo',
      secureUrl: 'https://res.cloudinary.com/test/image/upload/mock.jpg',
      format: 'png',
      version: 123,
    });
    sendAuthenticatedImage.mockClear();
  });

  afterEach(async () => {
    await clearTestDatabase();
  });

  afterAll(async () => {
    await disconnectTestDatabase();
  });

  it('GET /api/health jelzi a sikeres MongoDB-kapcsolatot', async () => {
    const response = await getRequest('/api/health');

    expect(response.body).toEqual({ ok: true, database: 'connected' });
  });

  it('a termékkeresés az ellenőrzött MongoDB-katalógust használja, és az örökölt árakat kizárja', async () => {
    const user = await User.create({
      email: 'price-watch@example.com',
      username: 'price_watch_user',
      nickname: 'Árfigyelő',
      age: 25,
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Árfigyelős buli',
      host: user._id,
      date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      location: 'Budapest',
      members: [{ user: user._id, status: 'going' }],
    });
    await RetailProduct.create([
      {
        store: 'aldi',
        externalId: 'aldi-1',
        name: 'Teszt termék',
        normalizedName: 'teszt termek',
        source: 'manual',
        regularPrice: 1200,
        promoPrice: 900,
        lastUpdatedAt: new Date(),
      },
      {
        store: 'tesco',
        externalId: 'tesco-1',
        name: 'Teszt termék',
        normalizedName: 'teszt termek',
        source: 'manual',
        regularPrice: 1000,
        lastUpdatedAt: new Date(),
      },
      {
        store: 'spar',
        externalId: 'legacy-feed-1',
        name: 'Teszt termék',
        normalizedName: 'teszt termek',
        source: 'legacy',
        regularPrice: 1,
        lastUpdatedAt: new Date(),
      },
    ]);
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    await request(app).get('/api/prices/search?q=Teszt%20term%C3%A9k').expect(401);
    const response = await request(app)
      .get('/api/prices/search?q=Teszt%20term%C3%A9k')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.products).toHaveLength(1);
    expect(response.body.products[0].offers).toHaveLength(2);
    expect(response.body.products[0].offers[0]).toMatchObject({
      store: 'aldi',
      price: 900,
      promoPrice: 900,
      isCheapest: true,
    });
    expect(response.body.products[0].offers.map((offer) => offer.store)).not.toContain('spar');

    const watch = await request(app)
      .post('/api/prices/watches')
      .set('Authorization', `Bearer ${token}`)
      .send({ productId: response.body.products[0].offers[0].id, partyId: party._id, targetPrice: 800 })
      .expect(201);
    expect(watch.body.watch.targetPrice).toBe(800);
    await saveStoreProducts('aldi', [{
      externalId: 'aldi-1',
      name: 'Teszt termék',
      regularPrice: 1200,
      promoPrice: 700,
    }], { source: 'manual', observedAt: new Date() });
    const watches = await request(app)
      .get(`/api/prices/watches?partyId=${party._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(watches.body.watches).toHaveLength(1);
    expect(watches.body.watches[0]).toMatchObject({ targetPrice: 800, currentPrice: 700, targetReached: true });
    expect(await PriceWatch.countDocuments({ user: user._id })).toBe(1);
    expect(await Notification.countDocuments({ recipient: user._id, type: 'price-watch' })).toBe(1);

    const status = await request(app)
      .get('/api/prices/status')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(status.body.stores).toHaveLength(6);
  });

  it('az adatfeed kizárólag engedélyezett hivatalos HTTPS-hostról fogadható el', () => {
    expect(allowedFeedUrl('https://arfigyelo.gvh.hu/export.json').hostname).toBe('arfigyelo.gvh.hu');
    expect(allowedFeedUrl('https://www.tesco.hu/data.json', 'tesco').hostname).toBe('www.tesco.hu');
    expect(() => allowedFeedUrl('http://arfigyelo.gvh.hu/export.json')).toThrow(/HTTPS/);
    expect(() => allowedFeedUrl('https://example.com/data.json', 'tesco')).toThrow(/hivatalos/);
    expect(() => allowedFeedUrl('https://tesco.hu@evil.example/data.json', 'tesco')).toThrow();
  });

  it('a napi ütemezés a nyári és téli időszámítás mellett is magyar 05:00 órára esik', () => {
    expect(localBudapestTime(new Date('2026-01-15T04:00:00.000Z'))).toMatchObject({ hour: 5 });
    expect(localBudapestTime(new Date('2026-07-15T03:00:00.000Z'))).toMatchObject({ hour: 5 });
    expect(compareSecret('secret-value', 'secret-value')).toBe(true);
    expect(compareSecret('different', 'secret-value')).toBe(false);
  });

  it('a fizetős nyilvános buliba nem lehet jegyvásárlás nélkül csatlakozni', async () => {
    const user = await User.create({
      email: 'ticket-join@example.com',
      username: 'ticket_join_user',
      nickname: 'Jegyvásárló',
      age: 25,
      passwordHash: 'test-password-hash',
    });
    const host = await User.create({
      email: 'ticket-host@example.com',
      username: 'ticket_host_user',
      nickname: 'Szervező',
      age: 30,
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Fizetős buli',
      host: host._id,
      visibility: 'public',
      date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      location: 'Budapest',
      ticketPrice: 2500,
      members: [
        { user: host._id, status: 'going' },
        { user: user._id, status: 'invited' },
      ],
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    await request(app)
      .post(`/api/parties/${party._id}/join`)
      .set('Authorization', `Bearer ${token}`)
      .expect(402);
    await request(app)
      .post(`/api/parties/${party._id}/respond`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'going' })
      .expect(402);
    const unchangedParty = await Party.findById(party._id);
    expect(unchangedParty.members).toHaveLength(2);
    expect(unchangedParty.members.find((member) => member.user.equals(user._id)).status).toBe(
      'invited'
    );
  });

  it('a jegyvásárlási végpont jelzi, ha a Stripe nincs konfigurálva', async () => {
    const previousSecret = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    const user = await User.create({
      email: 'ticket-checkout@example.com',
      username: 'ticket_checkout_user',
      nickname: 'Jegyvásárló',
      age: 25,
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    try {
      await request(app)
        .post('/api/payments/parties/507f1f77bcf86cd799439011/checkout')
        .set('Authorization', `Bearer ${token}`)
        .expect(503);
    } finally {
      if (previousSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = previousSecret;
    }
  });

  it('a folyamatban lévő jegyfoglalás helyét ingyenes csatlakozás sem veheti el', async () => {
    const user = await User.create({
      email: 'reserved-seat@example.com',
      username: 'reserved_seat_user',
      nickname: 'Szabad helyet keres',
      age: 25,
      passwordHash: 'test-password-hash',
    });
    const host = await User.create({
      email: 'reserved-seat-host@example.com',
      username: 'reserved_seat_host',
      nickname: 'Szervező',
      age: 30,
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Foglalt jegy melletti ingyenes buli',
      host: host._id,
      visibility: 'public',
      date: new Date(Date.now() + 24 * 60 * 60 * 1000),
      location: 'Budapest',
      maxGuests: 2,
      reservedTickets: 1,
      members: [{ user: host._id, status: 'going' }],
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    await request(app)
      .post(`/api/parties/${party._id}/join`)
      .set('Authorization', `Bearer ${token}`)
      .expect(409);
    expect((await Party.findById(party._id)).members).toHaveLength(1);
  });

  it('elmenti és visszaolvassa a felhasználót a tesztadatbázisból', async () => {
    const createdUser = await User.create({
      email: 'teszt@example.com',
      username: 'teszt_user',
      nickname: 'Teszt',
      passwordHash: 'test-password-hash',
    });

    const savedUser = await User.findById(createdUser._id);

    expect(savedUser).not.toBeNull();
    expect(savedUser.email).toBe('teszt@example.com');
    expect(savedUser.username).toBe('teszt_user');
  });

  it('a bulik létrehozásakor és szerkesztésekor menti a kártya gradient színeit', async () => {
    const user = await User.create({
      email: 'party-gradient@example.com',
      username: 'party_gradient',
      nickname: 'Gradient teszt',
      age: 25,
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const created = await request(app)
      .post('/api/parties')
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Gradient tesztbuli',
        date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        location: 'Budapest',
        cardGradientStart: '#123456',
        cardGradientEnd: '#abcdef',
      })
      .expect(201);

    expect(created.body.party).toMatchObject({
      cardGradientStart: '#123456',
      cardGradientEnd: '#abcdef',
    });

    const updated = await request(app)
      .patch(`/api/parties/${created.body.party._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cardGradientEnd: '#ff6600' })
      .expect(200);
    expect(updated.body.party.cardGradientEnd).toBe('#ff6600');

    await request(app)
      .patch(`/api/parties/${created.body.party._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ cardGradientStart: 'red' })
      .expect(400);
  });

  it('a jelenlét heartbeat frissíti a barát online állapotát és visszaadja a számát', async () => {
    const user = await User.create({
      email: 'presence@example.com',
      username: 'presence_user',
      nickname: 'Jelenlét teszt',
      passwordHash: 'test-password-hash',
    });
    const friend = await User.create({
      email: 'presence-friend@example.com',
      username: 'presence_friend',
      nickname: 'Online barát',
      passwordHash: 'test-password-hash',
      lastSeenAt: new Date(),
    });
    user.friends.push(friend._id);
    await user.save();
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    const heartbeat = await request(app)
      .post('/api/users/presence')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const friends = await request(app)
      .get('/api/users/friends')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(heartbeat.body.onlineFriends).toBe(1);
    expect(friends.body.onlineFriends).toBe(1);
    expect(friends.body.friends[0]).toMatchObject({ id: friend._id.toString(), online: true });
    expect((await User.findById(user._id)).lastSeenAt).toBeInstanceOf(Date);
  });

  it('GET / kiszolgálja a frontend HTML-oldalát', async () => {
    const response = await getRequest('/');

    expect(response.headers['content-type']).toMatch(/text\/html/);
  });

  it('a 18.png képet a publikus uploads útvonalon szolgálja ki', async () => {
    const response = await getRequest('/uploads/18.png');

    expect(response.headers['content-type']).toMatch(/image\/png/);
    expect(response.body.length).toBeGreaterThan(0);
  });

  it('a hét napnál régebbi bulit archiválja és megjeleníti a Galériában', async () => {
    const user = await User.create({
      email: 'galeria@example.com',
      username: 'galeria_user',
      nickname: 'Galéria teszt',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Lejárt buli',
      host: user._id,
      date: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      location: 'Budapest',
      galleryImages: [{ filename: 'private-test-image.jpg', uploadedBy: user._id }],
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .get('/api/parties/archive')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.parties).toHaveLength(1);
    expect(String(response.body.parties[0]._id)).toBe(String(party._id));
    expect(response.body.parties[0].galleryImages).toHaveLength(1);
    expect(response.body.parties[0].galleryImages[0]._id).toBeTruthy();
    expect(response.body.parties[0].galleryImages[0]).not.toHaveProperty('filename');
    expect((await Party.findById(party._id)).isArchived).toBe(true);
  });

  it('nem enged képet feltölteni az archiválási határidő után', async () => {
    const user = await User.create({
      email: 'feltoltes@example.com',
      username: 'feltolto_user',
      nickname: 'Feltöltő teszt',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Régi buli',
      host: user._id,
      date: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000),
      location: 'Budapest',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .post(`/api/parties/${party._id}/gallery`)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', Buffer.from('fake image data'), {
        filename: 'photo.png',
        contentType: 'image/png',
      })
      .expect(410);

    expect(response.body.message).toMatch(/archiválva/i);
    expect((await Party.findById(party._id)).galleryImages).toHaveLength(0);
  });

  it('feltöltés után a képet csak a buli résztvevői érhetik el', async () => {
    const user = await User.create({
      email: 'resztvevo@example.com',
      username: 'resztvevo_user',
      nickname: 'Résztvevő teszt',
      passwordHash: 'test-password-hash',
    });
    const outsider = await User.create({
      email: 'kivulallo@example.com',
      username: 'kivulallo_user',
      nickname: 'Kívülálló teszt',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Képes buli',
      host: user._id,
      date: new Date(Date.now() - 60 * 60 * 1000),
      location: 'Budapest',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const outsiderToken = jwt.sign({ sub: outsider._id.toString() }, process.env.JWT_SECRET);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
      'base64'
    );

    const upload = await request(app)
      .post(`/api/parties/${party._id}/gallery`)
      .set('Authorization', `Bearer ${token}`)
      .attach('image', png, { filename: 'photo.png', contentType: 'image/png' })
      .expect(201);
    const savedParty = await Party.findById(party._id).select('+galleryImages.filename');
    expect(savedParty.galleryImages[0].filename).toBe(
      'cloudinary:kimithoz/party-gallery/mock-photo'
    );
    expect(uploadImage).toHaveBeenCalledWith(png, {
      folder: `kimithoz/party-gallery/${party._id}`,
      type: 'authenticated',
    });

    await request(app)
      .get(`/api/parties/${party._id}/gallery/${upload.body.imageId}/image`)
      .set('Authorization', `Bearer ${token}`)
      .expect('Content-Type', /image\/png/)
      .expect(200);
    expect(sendAuthenticatedImage).toHaveBeenCalled();

    await request(app)
      .get(`/api/parties/${party._id}/gallery/${upload.body.imageId}/image`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });

  it('a buli borítóképét Cloudinarybe tölti fel', async () => {
    const user = await User.create({
      email: 'borito@example.com',
      username: 'borito_user',
      nickname: 'Borító teszt',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
      'base64'
    );

    const response = await request(app)
      .post('/api/parties/cover-image')
      .set('Authorization', `Bearer ${token}`)
      .attach('image', png, { filename: 'cover.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.imageUrl).toMatch(/^https:\/\/res\.cloudinary\.com\//);
    expect(uploadImage).toHaveBeenCalledWith(png, { folder: 'kimithoz/covers' });
  });

  it('profilképet tölt fel, elmenti a profilra, és elutasítja a nem támogatott formátumot', async () => {
    const user = await User.create({
      email: 'avatar-upload@example.com',
      username: 'avatar_upload',
      nickname: 'Profilkép teszt',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
      'base64'
    );

    const response = await request(app)
      .post('/api/users/me/avatar')
      .set('Authorization', `Bearer ${token}`)
      .attach('image', png, { filename: 'avatar.png', contentType: 'image/png' })
      .expect(201);

    expect(response.body.user.avatar).toBe('https://res.cloudinary.com/test/image/upload/mock.jpg');
    expect((await User.findById(user._id)).avatar).toBe(response.body.user.avatar);
    expect(uploadImage).toHaveBeenCalledWith(png, { folder: 'kimithoz/avatars' });

    await request(app)
      .post('/api/users/me/avatar')
      .set('Authorization', `Bearer ${token}`)
      .attach('image', Buffer.from('not an image'), {
        filename: 'avatar.txt',
        contentType: 'text/plain',
      })
      .expect(400);
  });

  it('a profil nyelvi beállítása magyar, angol és német lehet', async () => {
    const user = await User.create({
      email: 'language-setting@example.com',
      username: 'language_setting',
      nickname: 'Nyelv teszt',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);

    for (const language of ['hu', 'en', 'de']) {
      const response = await request(app)
        .patch('/api/users/me')
        .set('Authorization', `Bearer ${token}`)
        .send({ settings: { language } })
        .expect(200);
      expect(response.body.user.settings.language).toBe(language);
      expect((await User.findById(user._id)).settings.language).toBe(language);
    }
  });

  it('a profilban menthető a chat billentyűparancsa, alapértéke Tab', async () => {
    const user = await User.create({
      email: 'chat-hotkey@example.com',
      username: 'chat_hotkey',
      nickname: 'Chat gyorsbillentyű',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    expect(user.settings.chatHotkey).toBe('Tab');

    const response = await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { chatHotkey: 'g' } })
      .expect(200);
    expect(response.body.user.settings.chatHotkey).toBe('g');
    expect((await User.findById(user._id)).settings.chatHotkey).toBe('g');

    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { chatHotkey: 'Enter' } })
      .expect(400);
  });

  it('hitelesített kérésben lefordítja a kártyák felhasználói szövegét Google Cloud Translationnel', async () => {
    const user = await User.create({
      email: 'translation@example.com',
      username: 'translation_user',
      nickname: 'Fordítás teszt',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const previousKey = process.env.GOOGLE_TRANSLATE_API_KEY;
    process.env.GOOGLE_TRANSLATE_API_KEY = 'test-google-translation-key';
    const googleFetch = jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ data: { translations: [{ translatedText: 'A lovely evening' }] } }),
    });

    try {
      const response = await request(app)
        .post('/api/translate')
        .set('Authorization', `Bearer ${token}`)
        .send({ target: 'en', texts: ['Egy kellemes este'] })
        .expect(200);

      expect(response.body.translations).toEqual(['A lovely evening']);
      expect(googleFetch).toHaveBeenCalledWith(
        expect.stringContaining('translation.googleapis.com/language/translate/v2'),
        expect.objectContaining({ method: 'POST' })
      );
      expect(JSON.parse(googleFetch.mock.calls[0][1].body)).toEqual({
        q: ['Egy kellemes este'],
        target: 'en',
        format: 'text',
      });
    } finally {
      googleFetch.mockRestore();
      if (previousKey === undefined) delete process.env.GOOGLE_TRANSLATE_API_KEY;
      else process.env.GOOGLE_TRANSLATE_API_KEY = previousKey;
    }
  });

  it('elutasítja a fordítási kérést auth, célnyelv vagy Google-kulcs hiányában', async () => {
    const user = await User.create({
      email: 'translation-validation@example.com',
      username: 'translation_validation',
      nickname: 'Fordítás validálás',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const previousKey = process.env.GOOGLE_TRANSLATE_API_KEY;
    delete process.env.GOOGLE_TRANSLATE_API_KEY;

    try {
      await request(app)
        .post('/api/translate')
        .send({ target: 'en', texts: ['Szia'] })
        .expect(401);
      await request(app)
        .post('/api/translate')
        .set('Authorization', `Bearer ${token}`)
        .send({ target: 'fr', texts: ['Szia'] })
        .expect(400);
      await request(app)
        .post('/api/translate')
        .set('Authorization', `Bearer ${token}`)
        .send({ target: 'en', texts: ['Egyedi fordítandó szöveg'] })
        .expect(503);
    } finally {
      if (previousKey === undefined) delete process.env.GOOGLE_TRANSLATE_API_KEY;
      else process.env.GOOGLE_TRANSLATE_API_KEY = previousKey;
    }
  });

  it('a profil öt témaszínét elmenti és csak érvényes hex színeket fogad el', async () => {
    const user = await User.create({
      email: 'theme-colors@example.com',
      username: 'theme_colors',
      nickname: 'Színteszt',
      passwordHash: 'test-password-hash',
    });
    expect(user.settings.customThemes).toEqual([]);
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const colors = {
      primary: '#123abc',
      accent: '#aabbcc',
      background: '#fefefe',
      selection: '#d9e8ff',
      field: '#f0e2d4',
    };
    const customThemes = [
      { theme: 'light', saved: true, ...colors },
      {
        theme: 'contrast-dark',
        saved: true,
        primary: '#ffeb00',
        accent: '#ffffff',
        background: '#000000',
        selection: '#202020',
        field: '#101010',
      },
    ];

    const response = await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { theme: 'contrast', colors, customThemes } })
      .expect(200);

    expect(response.body.user.settings.theme).toBe('contrast');
    expect(response.body.user.settings.colors).toMatchObject(colors);
    expect(response.body.user.settings.customThemes).toHaveLength(2);
    expect(response.body.user.settings.customThemes[1]).toMatchObject(customThemes[1]);
    expect((await User.findById(user._id)).settings.theme).toBe('contrast');
    expect((await User.findById(user._id)).settings.colors).toMatchObject(colors);
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { theme: 'contrast-dark' } })
      .expect(200);
    expect((await User.findById(user._id)).settings.theme).toBe('contrast-dark');
    const renamedThemeResponse = await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { customThemes: [{ ...customThemes[0], name: 'Saját lila' }] } })
      .expect(200);
    expect(renamedThemeResponse.body.user.settings.customThemes[0].name).toBe('Saját lila');
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { colors: { primary: 'red' } } })
      .expect(400);
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { customThemes: [{ ...customThemes[0], name: '   ' }] } })
      .expect(400);
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { customThemes: [...customThemes, customThemes[0]] } })
      .expect(400);
    await request(app)
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { customThemes: [{ ...customThemes[0], saved: false }] } })
      .expect(400);
  });

  it('a tételek mennyiségét 1–1000, árát 0–1 000 000 Ft közé korlátozza', async () => {
    const user = await User.create({
      email: 'tetel@example.com',
      username: 'tetel_user',
      nickname: 'Tétel teszt',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Tételteszt buli',
      host: user._id,
      date: new Date(Date.now() + 60 * 60 * 1000),
      location: 'Budapest',
      members: [{ user: user._id, status: 'going' }],
    });
    const token = jwt.sign({ sub: user._id.toString() }, process.env.JWT_SECRET);
    const endpoint = `/api/parties/${party._id}/items`;

    await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Érvényes tétel', quantity: '1000', price: 1000000 })
      .expect(201);

    await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Túl sok', quantity: '1001', price: 0 })
      .expect(400);

    await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Túl drága', quantity: '1', price: 1000001 })
      .expect(400);
  });

  it('a házigazda saját listát oszt meg, a résztvevők pedig zenét tehetnek a buli sorának végére', async () => {
    const host = await User.create({
      email: 'music-host@example.com',
      username: 'music_host',
      nickname: 'Házigazda',
      passwordHash: 'test-password-hash',
    });
    const guest = await User.create({
      email: 'music-guest@example.com',
      username: 'music_guest',
      nickname: 'Résztvevő',
      passwordHash: 'test-password-hash',
    });
    const outsider = await User.create({
      email: 'music-outsider@example.com',
      username: 'music_outsider',
      nickname: 'Kívülálló',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Zenés buli',
      host: host._id,
      date: new Date(Date.now() + 60 * 60 * 1000),
      location: 'Budapest',
      members: [
        { user: host._id, status: 'going' },
        { user: guest._id, status: 'going' },
      ],
    });
    const hostToken = jwt.sign({ sub: host._id.toString() }, process.env.JWT_SECRET);
    const guestToken = jwt.sign({ sub: guest._id.toString() }, process.env.JWT_SECRET);
    const outsiderToken = jwt.sign({ sub: outsider._id.toString() }, process.env.JWT_SECRET);
    const playlistResponse = await request(app)
      .post('/api/music/playlists')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ title: 'Kedvencek' })
      .expect(201);
    const playlistId = playlistResponse.body.playlist._id;
    const guestPlaylists = await request(app)
      .get('/api/music/playlists')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(guestPlaylists.body.playlists).toHaveLength(0);

    await request(app)
      .post(`/api/music/playlists/${playlistId}/tracks`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        videoId: 'abcdefghijk',
        title: 'Első dal',
        artist: 'Első előadó',
        thumbnail: 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
      })
      .expect(201);
    await request(app)
      .put(`/api/parties/${party._id}/music/playlist`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ playlistId })
      .expect(200);
    await request(app)
      .post(`/api/parties/${party._id}/music/tracks`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        videoId: 'lmnopqrstuv',
        title: 'Következő dal',
        artist: 'Másik előadó',
      })
      .expect(201);

    const queue = await request(app)
      .get(`/api/parties/${party._id}/music`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(queue.body.musicPlaylist.tracks.map((track) => track.title)).toEqual([
      'Első dal',
      'Következő dal',
    ]);
    await request(app)
      .get(`/api/parties/${party._id}/music`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
    expect(await MusicPlaylist.countDocuments({ owner: host._id })).toBe(1);
  });

  it('a műsorlista meghívottja hozzáadhatja a listát a saját bulijához, kívülálló nem', async () => {
    const owner = await User.create({
      email: 'playlist-owner@example.com',
      username: 'playlist_owner',
      nickname: 'Lista tulajdonos',
      passwordHash: 'test-password-hash',
    });
    const invited = await User.create({
      email: 'playlist-invited@example.com',
      username: 'playlist_invited',
      nickname: 'Meghívott',
      passwordHash: 'test-password-hash',
    });
    const outsider = await User.create({
      email: 'playlist-outsider@example.com',
      username: 'playlist_outsider',
      nickname: 'Kívülálló',
      passwordHash: 'test-password-hash',
    });
    owner.friends.addToSet(invited._id);
    await owner.save();
    const party = await Party.create({
      title: 'Meghívott saját bulija',
      host: invited._id,
      date: new Date(Date.now() + 60 * 60 * 1000),
      location: 'Budapest',
      members: [{ user: invited._id, status: 'going' }],
    });
    const ownerToken = jwt.sign({ sub: owner._id.toString() }, process.env.JWT_SECRET);
    const invitedToken = jwt.sign({ sub: invited._id.toString() }, process.env.JWT_SECRET);
    const outsiderToken = jwt.sign({ sub: outsider._id.toString() }, process.env.JWT_SECRET);
    const playlist = await MusicPlaylist.create({
      owner: owner._id,
      title: 'Megosztott kedvencek',
      tracks: [
        {
          videoId: 'abcdefghijk',
          title: 'Megosztott szám',
          artist: 'Előadó',
          addedBy: owner._id,
        },
      ],
    });

    await request(app)
      .post(`/api/music/playlists/${playlist._id}/invites`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ userId: invited._id })
      .expect(201);
    const library = await request(app)
      .get('/api/music/playlists')
      .set('Authorization', `Bearer ${invitedToken}`)
      .expect(200);
    expect(library.body.sharedPlaylists.map((item) => String(item._id))).toContain(
      String(playlist._id)
    );

    await request(app)
      .put(`/api/parties/${party._id}/music/playlist`)
      .set('Authorization', `Bearer ${invitedToken}`)
      .send({ playlistId: String(playlist._id) })
      .expect(200);
    const savedParty = await Party.findById(party._id);
    expect(savedParty.musicPlaylist.title).toBe('Megosztott kedvencek');
    expect(savedParty.musicPlaylist.tracks).toHaveLength(1);
    await request(app)
      .put(`/api/parties/${party._id}/music/playlist`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ playlistId: String(playlist._id) })
      .expect(403);

    await request(app)
      .delete(`/api/music/playlists/${playlist._id}/invites/${invited._id}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    await request(app)
      .put(`/api/parties/${party._id}/music/playlist`)
      .set('Authorization', `Bearer ${invitedToken}`)
      .send({ playlistId: String(playlist._id) })
      .expect(404);
  });

  it('érthető hibát jelez, ha a YouTube Data API nincs engedélyezve', async () => {
    const previousFetch = global.fetch;
    const previousApiKey = process.env.YOUTUBE_API_KEY;
    process.env.YOUTUBE_API_KEY = 'test-key';
    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { errors: [{ reason: 'accessNotConfigured' }] } }),
    });

    try {
      await expect(searchMusic('teszt zene')).rejects.toMatchObject({
        status: 503,
        message: expect.stringContaining('nincs engedélyezve'),
      });
    } finally {
      global.fetch = previousFetch;
      if (previousApiKey === undefined) delete process.env.YOUTUBE_API_KEY;
      else process.env.YOUTUBE_API_KEY = previousApiKey;
    }
  });

  it('felismeri a YouTube/Spotify playlist linkeket és YouTube-listát közvetlenül importál', async () => {
    expect(parsePlaylistUrl('https://www.youtube.com/playlist?list=PLabcdefghijk')).toEqual({
      provider: 'youtube',
      id: 'PLabcdefghijk',
    });
    expect(parsePlaylistUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toEqual({
      provider: 'spotify',
      id: '37i9dQZF1DXcBWIGoYBM5M',
    });
    expect(parsePlaylistUrl('https://example.com/playlist/unknown')).toBeNull();

    const previousFetch = global.fetch;
    const previousApiKey = process.env.YOUTUBE_API_KEY;
    process.env.YOUTUBE_API_KEY = 'test-key';
    global.fetch = async (url) => {
      const requestUrl = new URL(url);
      if (requestUrl.pathname.endsWith('/playlists'))
        return {
          ok: true,
          status: 200,
          json: async () => ({ items: [{ snippet: { title: 'Importált YouTube-lista' } }] }),
        };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              snippet: {
                title: 'Importált dal',
                channelTitle: 'Zenei csatorna',
                resourceId: { videoId: 'abcdefghijk' },
              },
            },
          ],
        }),
      };
    };

    try {
      await expect(
        importPlaylist('https://music.youtube.com/playlist?list=PLabcdefghijk')
      ).resolves.toMatchObject({
        title: 'Importált YouTube-lista',
        tracks: [{ videoId: 'abcdefghijk', title: 'Importált dal' }],
      });
    } finally {
      global.fetch = previousFetch;
      if (previousApiKey === undefined) delete process.env.YOUTUBE_API_KEY;
      else process.env.YOUTUBE_API_KEY = previousApiKey;
    }
  });

  it('Spotify playlist zenéit YouTube-keresési találatokká alakítja', async () => {
    const previousFetch = global.fetch;
    const previousApiKey = process.env.YOUTUBE_API_KEY;
    const previousClientId = process.env.SPOTIFY_CLIENT_ID;
    const previousClientSecret = process.env.SPOTIFY_CLIENT_SECRET;
    process.env.YOUTUBE_API_KEY = 'test-key';
    process.env.SPOTIFY_CLIENT_ID = 'spotify-client';
    process.env.SPOTIFY_CLIENT_SECRET = 'spotify-secret';
    const spotifyUser = await User.create({
      email: 'spotify-import@example.com',
      username: 'spotify_import',
      nickname: 'Spotify import',
      passwordHash: 'test-password-hash',
      spotify: {
        accessToken: 'spotify-token',
        refreshToken: 'spotify-refresh-token',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    global.fetch = async (url) => {
      const requestUrl = new URL(url);
      if (requestUrl.hostname === 'api.spotify.com' && requestUrl.pathname.endsWith('/items'))
      {
        const offset = Number(requestUrl.searchParams.get('offset'));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            items: Array.from({ length: offset === 0 ? 26 : 1 }, (_, index) => ({
              item: {
                name: `Spotify dal ${offset + index}`,
                artists: [{ name: 'Spotify előadó' }],
                is_local: false,
              },
            })),
            next:
              offset === 0
                ? 'https://api.spotify.com/v1/playlists/test/items?offset=26'
                : null,
          }),
        };
      }
      if (requestUrl.hostname === 'api.spotify.com')
        return { ok: true, status: 200, json: async () => ({ name: 'Spotify kedvencek' }) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: { videoId: 'abcdefghijk' },
              snippet: {
                title: 'Spotify dal official video',
                channelTitle: 'Spotify előadó',
                thumbnails: { medium: { url: 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg' } },
              },
            },
          ],
        }),
      };
    };

    try {
      const imported = await importPlaylist(
        'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        spotifyUser._id
      );
      expect(imported).toMatchObject({
        title: 'Spotify kedvencek',
        tracks: [{ videoId: 'abcdefghijk', title: 'Spotify dal official video' }],
      });
      expect(imported.tracks).toHaveLength(27);
    } finally {
      global.fetch = previousFetch;
      if (previousApiKey === undefined) delete process.env.YOUTUBE_API_KEY;
      else process.env.YOUTUBE_API_KEY = previousApiKey;
      if (previousClientId === undefined) delete process.env.SPOTIFY_CLIENT_ID;
      else process.env.SPOTIFY_CLIENT_ID = previousClientId;
      if (previousClientSecret === undefined) delete process.env.SPOTIFY_CLIENT_SECRET;
      else process.env.SPOTIFY_CLIENT_SECRET = previousClientSecret;
    }
  });

  it('érthető üzenettel jelzi, ha a csatlakoztatott Spotify-fiók nem fér hozzá a listához', async () => {
    const previousFetch = global.fetch;
    const previousClientId = process.env.SPOTIFY_CLIENT_ID;
    const previousClientSecret = process.env.SPOTIFY_CLIENT_SECRET;
    process.env.SPOTIFY_CLIENT_ID = 'spotify-client';
    process.env.SPOTIFY_CLIENT_SECRET = 'spotify-secret';
    const spotifyUser = await User.create({
      email: 'spotify-forbidden@example.com',
      username: 'spotify_forbidden',
      nickname: 'Spotify tiltott',
      passwordHash: 'test-password-hash',
      spotify: {
        accessToken: 'spotify-token',
        refreshToken: 'spotify-refresh-token',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    global.fetch = async () => ({
      ok: false,
      status: 403,
      json: async () => ({ error: { status: 403, message: 'Forbidden' } }),
    });

    try {
      await expect(
        importPlaylist('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', spotifyUser._id)
      ).rejects.toMatchObject({
        status: 403,
        message: expect.stringContaining('lista tulajdonosának'),
      });
    } finally {
      global.fetch = previousFetch;
      if (previousClientId === undefined) delete process.env.SPOTIFY_CLIENT_ID;
      else process.env.SPOTIFY_CLIENT_ID = previousClientId;
      if (previousClientSecret === undefined) delete process.env.SPOTIFY_CLIENT_SECRET;
      else process.env.SPOTIFY_CLIENT_SECRET = previousClientSecret;
    }
  });

  it('a chatben megjelölt résztvevők értesítést kapnak, más fiók nem jelölhető meg', async () => {
    const sender = await User.create({
      email: 'chat-sender@example.com',
      username: 'chat_sender',
      nickname: 'Chat küldő',
      passwordHash: 'test-password-hash',
    });
    const mentioned = await User.create({
      email: 'chat-mentioned@example.com',
      username: 'megjelolt',
      nickname: 'Megjelölt',
      passwordHash: 'test-password-hash',
    });
    const muted = await User.create({
      email: 'chat-muted@example.com',
      username: 'nemker',
      nickname: 'Némított',
      passwordHash: 'test-password-hash',
      settings: { notifications: false },
    });
    const invited = await User.create({
      email: 'chat-invited@example.com',
      username: 'meghivott',
      nickname: 'Meghívott',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Chatteszt buli',
      host: sender._id,
      date: new Date(Date.now() + 60 * 60 * 1000),
      location: 'Budapest',
      members: [
        { user: sender._id, status: 'going' },
        { user: mentioned._id, status: 'going' },
        { user: muted._id, status: 'going' },
        { user: invited._id, status: 'invited' },
      ],
    });
    const token = jwt.sign({ sub: sender._id.toString() }, process.env.JWT_SECRET);
    const endpoint = `/api/parties/${party._id}/chat/messages`;

    const sharedProfile = await request(app)
      .get(`/api/users/${mentioned._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(sharedProfile.body.user).toMatchObject({
      id: mentioned._id.toString(),
      isFriend: false,
      requestSent: false,
      requestReceived: false,
    });

    const response = await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({
        text: 'Szia @megjelolt és @nemker!',
        mentionedUserIds: [String(mentioned._id), String(muted._id)],
      })
      .expect(201);

    expect(response.body.message.mentionedUsers.map(String)).toEqual(
      expect.arrayContaining([String(mentioned._id), String(muted._id)])
    );
    const latestMessages = await request(app)
      .get(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(latestMessages.body.messages[0].mentionedUsers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: mentioned._id.toString(), username: 'megjelolt' }),
        expect.objectContaining({ _id: muted._id.toString(), username: 'nemker' }),
      ])
    );
    expect(await PartyMessage.countDocuments({ party: party._id })).toBe(1);
    expect(
      await Notification.countDocuments({
        recipient: mentioned._id,
        type: 'party-mention',
        party: party._id,
      })
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        recipient: muted._id,
        type: 'party-mention',
        party: party._id,
      })
    ).toBe(0);
    const notification = await Notification.findOne({
      recipient: mentioned._id,
      type: 'party-mention',
    });
    expect(notification.message).toContain('Chatteszt buli');
    expect(notification.message).toContain('Szia @megjelolt');
    expect(String(notification.partyMessage)).toBe(String(response.body.message._id));

    await PartyMessage.insertMany(
      Array.from({ length: 105 }, (_, index) => ({
        party: party._id,
        sender: sender._id,
        text: `Későbbi chat ${index}`,
        createdAt: new Date(Date.now() + index * 1000),
        updatedAt: new Date(Date.now() + index * 1000),
      }))
    );
    const mentionedToken = jwt.sign({ sub: mentioned._id.toString() }, process.env.JWT_SECRET);
    const targetChat = await request(app)
      .get(`${endpoint}?messageId=${response.body.message._id}`)
      .set('Authorization', `Bearer ${mentionedToken}`)
      .expect(200);
    expect(targetChat.body.messages).toHaveLength(51);
    expect(
      targetChat.body.messages.find((message) => message._id === response.body.message._id)
        .mentionedUsers
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ _id: mentioned._id.toString(), username: 'megjelolt' }),
      ])
    );
    expect(
      targetChat.body.messages.some((message) => message._id === response.body.message._id)
    ).toBe(true);

    await request(app)
      .post(`/api/users/friends/request/${mentioned._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const pendingProfile = await request(app)
      .get(`/api/users/${mentioned._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(pendingProfile.body.user.requestSent).toBe(true);
    const recipientToken = jwt.sign({ sub: mentioned._id.toString() }, process.env.JWT_SECRET);
    const receivedProfile = await request(app)
      .get(`/api/users/${sender._id}`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .expect(200);
    expect(receivedProfile.body.user.requestReceived).toBe(true);
    await request(app)
      .post(`/api/users/friends/requests/${sender._id}/accept`)
      .set('Authorization', `Bearer ${recipientToken}`)
      .expect(200);
    const friendProfile = await request(app)
      .get(`/api/users/${mentioned._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(friendProfile.body.user.isFriend).toBe(true);

    const inbox = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${mentionedToken}`)
      .expect(200);
    const mentionInboxItem = inbox.body.notifications.find(
      (item) => item.type === 'party-mention'
    );
    expect(mentionInboxItem.partyMessage._id).toBe(response.body.message._id);

    await request(app)
      .post(endpoint)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Szia @meghivott!', mentionedUserIds: [String(invited._id)] })
      .expect(400);
    expect(await PartyMessage.countDocuments({ party: party._id })).toBe(106);
  });

  it('az admin áttekintő számolja és kezeli a galériaképeket', async () => {
    const admin = await User.create({
      email: 'gallery-admin@example.com',
      username: 'gallery_admin',
      nickname: 'Galéria admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const uploader = await User.create({
      email: 'gallery-uploader@example.com',
      username: 'gallery_uploader',
      nickname: 'Feltöltő',
      passwordHash: 'test-password-hash',
    });
    const party = await Party.create({
      title: 'Admin galériateszt',
      host: admin._id,
      date: new Date(Date.now() - 60 * 60 * 1000),
      location: 'Budapest',
      contributions: [{ user: uploader._id, name: 'Üdítő' }],
      galleryImages: [
        { filename: 'cloudinary:gallery/one', format: 'png', uploadedBy: uploader._id },
        { filename: 'cloudinary:gallery/two', format: 'jpg', uploadedBy: uploader._id },
      ],
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(overview.body.stats.items).toBe(1);
    expect(overview.body.stats.galleryImages).toBe(2);

    const gallery = await request(app)
      .get('/api/admin/gallery')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(gallery.body.gallery).toHaveLength(2);
    expect(gallery.body.gallery[0]).toMatchObject({
      partyTitle: 'Admin galériateszt',
      uploadedBy: expect.objectContaining({ nickname: 'Feltöltő' }),
    });
    expect(gallery.body.gallery[0]).not.toHaveProperty('filename');

    await request(app)
      .get(`/api/admin/gallery/${party._id}/${gallery.body.gallery[0]._id}/image`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    await request(app)
      .delete(`/api/admin/gallery/${party._id}/${gallery.body.gallery[0]._id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect((await Party.findById(party._id)).galleryImages).toHaveLength(1);
  });

  it('kiemeli a függő regisztrációkat és naplózza az adminisztrátori döntést', async () => {
    const admin = await User.create({
      email: 'admin-audit@example.com',
      username: 'admin_audit',
      nickname: 'Audit admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const applicant = await User.create({
      email: 'varakozo@example.com',
      username: 'varakozo_user',
      nickname: 'Várakozó',
      passwordHash: 'test-password-hash',
      verificationStatus: 'pending',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const overview = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(overview.body.stats.pendingVerifications).toBe(1);

    const options = await request(app)
      .get('/api/admin/options')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(options.body.users).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          _id: String(applicant._id),
          nickname: 'Várakozó',
          username: 'varakozo_user',
        }),
      ])
    );

    await request(app)
      .post(`/api/admin/verification-requests/${applicant._id}/decision`)
      .set('Authorization', `Bearer ${token}`)
      .send({ decision: 'approved' })
      .expect(200);

    const logs = await request(app)
      .get('/api/admin/audit-logs?q=Várakozó&action=approve')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(logs.body.auditLogs).toHaveLength(1);
    expect(logs.body.auditLogs[0]).toMatchObject({
      method: 'POST',
      action: 'approve',
      description: 'Regisztráció jóváhagyása: Várakozó',
      resource: 'verification-requests',
      resourceId: String(applicant._id),
      resourceName: 'Várakozó',
      statusCode: 200,
    });
    expect(logs.body.auditLogs[0].actor.nickname).toBe('Audit admin');
    expect(await AdminAuditLog.countDocuments()).toBe(1);

    const unmatchedFilter = await request(app)
      .get('/api/admin/audit-logs?action=delete')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(unmatchedFilter.body.auditLogs).toHaveLength(0);
  });

  it('admin jogot adhat egy jóváhagyott felhasználónak és naplózza a műveletet', async () => {
    const admin = await User.create({
      email: 'role-admin@example.com',
      username: 'role_admin',
      nickname: 'Jogosultság admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const target = await User.create({
      email: 'role-target@example.com',
      username: 'role_target',
      nickname: 'Kiválasztott felhasználó',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .patch(`/api/admin/users/${target._id}/role`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'admin' })
      .expect(200);

    expect(response.body.user.role).toBe('admin');
    expect((await User.findById(admin._id)).role).toBe('admin');
    expect((await User.findById(target._id)).role).toBe('admin');

    const logs = await request(app)
      .get('/api/admin/audit-logs?action=grant-admin')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(logs.body.auditLogs).toHaveLength(1);
    expect(logs.body.auditLogs[0]).toMatchObject({
      action: 'grant-admin',
      resource: 'users',
      resourceId: String(target._id),
      resourceName: 'Kiválasztott felhasználó',
      description: 'Admin jogosultság adása: Kiválasztott felhasználó',
    });

    const revokeResponse = await request(app)
      .patch(`/api/admin/users/${target._id}/role`)
      .set('Authorization', `Bearer ${token}`)
      .send({ role: 'user' })
      .expect(200);
    expect(revokeResponse.body.user.role).toBe('user');
    expect((await User.findById(admin._id)).role).toBe('admin');

    const revocations = await request(app)
      .get('/api/admin/audit-logs?action=revoke-admin')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(revocations.body.auditLogs).toHaveLength(1);
    expect(revocations.body.auditLogs[0]).toMatchObject({
      action: 'revoke-admin',
      resourceId: String(target._id),
      description: 'Admin jogosultság elvétele: Kiválasztott felhasználó',
    });
  });

  it('csak admin adhat admin jogot, és az általános szerkesztés nem módosíthat szerepkört', async () => {
    const admin = await User.create({
      email: 'role-guard-admin@example.com',
      username: 'role_guard_admin',
      nickname: 'Jogosultság ellenőrző admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const regularUser = await User.create({
      email: 'role-guard-user@example.com',
      username: 'role_guard_user',
      nickname: 'Normál felhasználó',
      passwordHash: 'test-password-hash',
    });
    const adminToken = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);
    const userToken = jwt.sign({ sub: regularUser._id.toString() }, process.env.JWT_SECRET);

    await request(app)
      .patch(`/api/admin/users/${regularUser._id}/role`)
      .send({ role: 'admin' })
      .expect(401);
    await request(app)
      .patch(`/api/admin/users/${regularUser._id}/role`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ role: 'admin' })
      .expect(403);
    await request(app)
      .patch(`/api/admin/users/${regularUser._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'admin' })
      .expect(200);
    await request(app)
      .patch(`/api/admin/users/${admin._id}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'user' })
      .expect(400);

    expect((await User.findById(regularUser._id)).role).toBe('user');
    expect((await User.findById(admin._id)).role).toBe('admin');
  });

  it('csak a ténylegesen módosult mezőket írja az admin naplóba', async () => {
    const admin = await User.create({
      email: 'audit-editor@example.com',
      username: 'audit_editor',
      nickname: 'Napló admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const target = await User.create({
      email: 'szerkesztett@example.com',
      username: 'szerkesztett_user',
      nickname: 'Eredeti név',
      age: 20,
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    await request(app)
      .patch(`/api/admin/users/${target._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ email: target.email, username: target.username, nickname: 'Új név', age: target.age })
      .expect(200);

    const logs = await request(app)
      .get('/api/admin/audit-logs?action=update')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(logs.body.auditLogs).toHaveLength(1);
    expect(logs.body.auditLogs[0].description).toBe(
      'Felhasználó módosítása: Új név · Módosítás: becenév: „Eredeti név” → „Új név”'
    );
  });

  it('az admin felhasználó-szerkesztője elmenti a német nyelvi beállítást', async () => {
    const admin = await User.create({
      email: 'language-admin@example.com',
      username: 'language_admin',
      nickname: 'Language admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const target = await User.create({
      email: 'language-target@example.com',
      username: 'language_target',
      nickname: 'Language target',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .patch(`/api/admin/users/${target._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ settings: { language: 'de' } })
      .expect(200);

    expect(response.body.user.settings.language).toBe('de');
    expect((await User.findById(target._id)).settings.language).toBe('de');
  });

  it('a listamezőknél az elemek nevét írja ki elemszám helyett', async () => {
    const admin = await User.create({
      email: 'audit-list-admin@example.com',
      username: 'audit_list_admin',
      nickname: 'Lista admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const target = await User.create({
      email: 'lista-cel@example.com',
      username: 'lista_cel',
      nickname: 'Célfiók',
      passwordHash: 'test-password-hash',
    });
    const friend = await User.create({
      email: 'barat@example.com',
      username: 'tesztbarat',
      nickname: 'Tesztbarát',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    await request(app)
      .patch(`/api/admin/users/${target._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ friends: [friend._id.toString()] })
      .expect(200);

    const logs = await request(app)
      .get('/api/admin/audit-logs?action=update')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(logs.body.auditLogs[0].description).toContain(
      'ismerőslista: [] → [„Tesztbarát (@tesztbarat)”]'
    );
    expect(logs.body.auditLogs[0].description).not.toContain('1 elem');
  });

  it('tömeges adminértesítést minden fióknak küld, a függő és kitiltott fiókoknak is', async () => {
    const admin = await User.create({
      email: 'broadcast-admin@example.com',
      username: 'broadcast_admin',
      nickname: 'Broadcast admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const activeOne = await User.create({
      email: 'active-one@example.com',
      username: 'active_one',
      nickname: 'Aktív egy',
      passwordHash: 'test-password-hash',
    });
    const activeTwo = await User.create({
      email: 'active-two@example.com',
      username: 'active_two',
      nickname: 'Aktív kettő',
      passwordHash: 'test-password-hash',
    });
    await User.create({
      email: 'pending@example.com',
      username: 'pending_user',
      nickname: 'Függő',
      passwordHash: 'test-password-hash',
      verificationStatus: 'pending',
    });
    await User.create({
      email: 'banned@example.com',
      username: 'banned_user',
      nickname: 'Kitiltott',
      passwordHash: 'test-password-hash',
      isBanned: true,
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .post('/api/admin/notifications/broadcast')
      .set('Authorization', `Bearer ${token}`)
      .send({ message: 'Fontos közlemény', type: 'system' })
      .expect(201);

    expect(response.body.recipientCount).toBe(5);
    expect(await Notification.countDocuments({ message: 'Fontos közlemény' })).toBe(5);
    expect(
      await Notification.countDocuments({
        recipient: { $in: [activeOne._id, activeTwo._id] },
        message: 'Fontos közlemény',
      })
    ).toBe(2);
    expect(
      await Notification.countDocuments({ message: 'Fontos közlemény', recipient: admin._id })
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        message: 'Fontos közlemény',
        recipient: { $in: await User.find({ verificationStatus: 'pending' }).distinct('_id') },
      })
    ).toBe(1);
    expect(
      await Notification.countDocuments({
        message: 'Fontos közlemény',
        recipient: { $in: await User.find({ isBanned: true }).distinct('_id') },
      })
    ).toBe(1);
  });

  it('az adminpanelről egy felhasználónak is hozzáadható új értesítés', async () => {
    const admin = await User.create({
      email: 'single-notification-admin@example.com',
      username: 'single_notif_admin',
      nickname: 'Értesítés admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const recipient = await User.create({
      email: 'single-notification-user@example.com',
      username: 'single_notif_user',
      nickname: 'Értesítés címzett',
      passwordHash: 'test-password-hash',
    });
    const token = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);

    const response = await request(app)
      .post('/api/admin/notifications')
      .set('Authorization', `Bearer ${token}`)
      .send({
        recipient: String(recipient._id),
        type: 'system',
        message: 'Egyedi adminértesítés',
        read: false,
      })
      .expect(201);

    expect(String(response.body.notification.recipient)).toBe(String(recipient._id));
    expect(
      await Notification.countDocuments({
        recipient: recipient._id,
        message: 'Egyedi adminértesítés',
      })
    ).toBe(1);
  });

  it('a regisztrációs dokumentumokat privát Cloudinary-tárhelyre tölti fel', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=',
      'base64'
    );
    const birthDate = new Date();
    birthDate.setUTCFullYear(birthDate.getUTCFullYear() - 25);
    uploadImage
      .mockResolvedValueOnce({
        publicId: 'kimithoz/verification/id-photo',
        format: 'png',
        version: 456,
      })
      .mockResolvedValueOnce({
        publicId: 'kimithoz/verification/face-photo',
        format: 'png',
        version: 789,
      });

    await request(app)
      .post('/api/auth/register')
      .field('email', 'cloudinary-user@example.com')
      .field('username', 'cloudinary_user')
      .field('nickname', 'Cloudinary')
      .field('birthDate', birthDate.toISOString().slice(0, 10))
      .field('password', 'secure-password')
      .attach('identityDocument', png, { filename: 'id.png', contentType: 'image/png' })
      .attach('facePhoto', png, { filename: 'face.png', contentType: 'image/png' })
      .expect(201);

    const savedUser = await User.findOne({ email: 'cloudinary-user@example.com' }).select(
      '+birthDate +verificationDocuments.identityDocument +verificationDocuments.facePhoto'
    );
    expect(savedUser.age).toBe(25);
    expect(savedUser.birthDate.toISOString().slice(0, 10)).toBe(
      birthDate.toISOString().slice(0, 10)
    );
    expect(await User.findById(savedUser._id).lean()).not.toHaveProperty('birthDate');
    expect(savedUser.verificationDocuments.identityDocument).toBe(
      'cloudinary:kimithoz/verification/id-photo'
    );
    expect(savedUser.verificationDocuments.facePhoto).toBe(
      'cloudinary:kimithoz/verification/face-photo'
    );
    expect(uploadImage).toHaveBeenCalledTimes(2);
    expect(uploadImage).toHaveBeenNthCalledWith(1, png, {
      folder: 'kimithoz/verification',
      type: 'authenticated',
    });

    const admin = await User.create({
      email: 'dob-admin@example.com',
      username: 'dob_admin',
      nickname: 'Dátum admin',
      passwordHash: 'test-password-hash',
      role: 'admin',
    });
    const adminToken = jwt.sign({ sub: admin._id.toString() }, process.env.JWT_SECRET);
    const pending = await request(app)
      .get('/api/admin/verification-requests')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pending.body.requests[0].birthDate).toBe(savedUser.birthDate.toISOString());
  });
});
