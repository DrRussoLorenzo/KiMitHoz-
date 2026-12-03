const mongoose = require('mongoose');

// Fiókok, ismerősök és felhasználói beállítások.
// A select: false mezők alapból rejtve maradnak, például a jelszóhash és az igazoló dokumentumok.
const felhasznaloAdatSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 24,
    },
    nickname: { type: String, required: true, trim: true, maxlength: 40 },
    role: { type: String, enum: ['user', 'admin'], default: 'user', required: true },
    isBanned: { type: Boolean, default: false },
    lastSeenAt: { type: Date, default: null, index: true },
    banReason: { type: String, default: '', maxlength: 240 },
    bannedAt: { type: Date },
    age: { type: Number, min: 16, max: 120 },
    birthDate: { type: Date, select: false },
    verificationStatus: {
      type: String,
      enum: ['pending', 'approved', 'rejected'],
      default: 'approved',
    },
    verificationReviewedAt: { type: Date },
    verificationDocuments: {
      identityDocument: { type: String, select: false },
      facePhoto: { type: String, select: false },
    },
    passwordHash: { type: String, required: true, select: false },
    spotify: {
      accessToken: { type: String, default: '', select: false },
      refreshToken: { type: String, default: '', select: false },
      expiresAt: { type: Date, select: false },
    },
    avatar: { type: String, default: '' },
    bio: { type: String, default: '', maxlength: 240 },
    friends: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
    settings: {
      theme: {
        type: String,
        enum: ['light', 'dark', 'contrast', 'contrast-dark'],
        default: 'light',
      },
      language: { type: String, enum: ['hu', 'en', 'de'], default: 'hu' },
      notifications: { type: Boolean, default: true },
      chatHotkey: { type: String, default: 'Tab', maxlength: 32 },
      colors: {
        primary: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
        accent: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
        background: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
        selection: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
        field: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
      },
      customThemes: {
        type: [
          {
            theme: { type: String, enum: ['light', 'dark', 'contrast', 'contrast-dark'] },
            saved: { type: Boolean, default: false },
            name: { type: String, trim: true, maxlength: 40 },
            primary: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
            accent: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
            background: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
            selection: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
            field: { type: String, match: /^#[0-9a-fA-F]{6}$/ },
          },
        ],
        default: [],
        validate: (themes) => themes.length <= 2,
      },
    },
  },
  { timestamps: true }
);
// Bulik, résztvevők és a közösen hozott tételek.
// A résztvevők és a felajánlott tételek az adott bulihoz kapcsolódó listák.
const esemenyAdatSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 90 },
    coverImage: { type: String, default: '', maxlength: 2048 },
    cardGradientStart: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '#654de6' },
    cardGradientEnd: { type: String, match: /^#[0-9a-fA-F]{6}$/, default: '#9767dd' },
    description: { type: String, default: '', maxlength: 1200 },
    host: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    visibility: { type: String, enum: ['private', 'public'], default: 'private' },
    inviteCode: { type: String, unique: true, sparse: true },
    date: { type: Date, required: true },
    isArchived: { type: Boolean, default: false, index: true },
    archivedAt: { type: Date },
    galleryImages: [
      {
        filename: { type: String, select: false },
        format: { type: String, select: false },
        version: { type: Number, select: false },
        uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        uploadedAt: { type: Date, default: Date.now },
      },
    ],
    location: { type: String, required: true, trim: true, maxlength: 160 },
    coordinates: {
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
    },
    ticketPrice: { type: Number, default: 0, min: 0 },
    minAge: { type: Number, default: 16, min: 16, max: 120 },
    maxGuests: { type: Number, default: 30, min: 2, max: 1000 },
    reservedTickets: { type: Number, default: 0, min: 0 },
    ticketReservations: { type: [{ type: mongoose.Schema.Types.ObjectId }], default: [], select: false },
    members: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        status: { type: String, enum: ['invited', 'going', 'declined'], default: 'invited' },
      },
    ],
    contributions: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        name: { type: String, required: true, maxlength: 100 },
        quantity: { type: String, default: '1', maxlength: 30 },
        price: { type: Number, default: 0, min: 0 },
        category: { type: String, enum: ['étel', 'ital', 'egyéb'], default: 'egyéb' },
        icon: { type: String, default: '✳', maxlength: 2048 },
      },
    ],
    musicPlaylist: {
      sourcePlaylistId: { type: mongoose.Schema.Types.ObjectId, ref: 'MusicPlaylist' },
      title: { type: String, trim: true, maxlength: 80 },
      tracks: [
        {
          videoId: { type: String, required: true, match: /^[A-Za-z0-9_-]{11}$/ },
          title: { type: String, required: true, trim: true, maxlength: 160 },
          artist: { type: String, required: true, trim: true, maxlength: 120 },
          thumbnail: { type: String, default: '', maxlength: 2048 },
          addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
          addedAt: { type: Date, default: Date.now },
        },
      ],
    },
  },
  { timestamps: true }
);

esemenyAdatSchema.index({ visibility: 1, date: 1 });

// A személyes zenei listák a bulihoz rendeléskor annak saját, közösen bővíthető sorává másolódnak.
const zeneListaAdatSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    tracks: [
      {
        videoId: { type: String, required: true, match: /^[A-Za-z0-9_-]{11}$/ },
        title: { type: String, required: true, trim: true, maxlength: 160 },
        artist: { type: String, required: true, trim: true, maxlength: 120 },
        thumbnail: { type: String, default: '', maxlength: 2048 },
        addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        addedAt: { type: Date, default: Date.now },
      },
    ],
    sharedWith: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        invitedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
zeneListaAdatSchema.index({ owner: 1, updatedAt: -1 });
zeneListaAdatSchema.index({ 'sharedWith.user': 1 });

// Meghívók és barátfelkérések értesítései.
const ertesitesAdatSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    party: { type: mongoose.Schema.Types.ObjectId, ref: 'Party' },
    partyMessage: { type: mongoose.Schema.Types.ObjectId, ref: 'PartyMessage' },
    targetUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    type: {
      type: String,
      enum: [
        'party-invite',
        'party-invite-request',
        'friend-request',
        'party-mention',
        'price-watch',
        'system',
      ],
      default: 'system',
    },
    inviteRequestStatus: { type: String, enum: ['pending', 'accepted', 'declined'] },
    message: { type: String, required: true, maxlength: 240 },
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);
// A type mező határozza meg, milyen eseményről szól az értesítés.

// Bulihoz tartozó, résztvevők számára látható chatüzenetek.
const chatUzenetAdatSchema = new mongoose.Schema(
  {
    party: { type: mongoose.Schema.Types.ObjectId, ref: 'Party', required: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, maxlength: 1000 },
    mentionedUsers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true }
);
chatUzenetAdatSchema.index({ party: 1, createdAt: -1 });
// A party és sender mezők az üzenetet a bulihoz és annak írójához kapcsolják.

// Adminisztrátori módosítások naplója; kérésadatok és személyes tartalmak nélkül.
const adminNaploAdatSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    method: { type: String, enum: ['POST', 'PATCH', 'PUT', 'DELETE'], required: true },
    action: {
      type: String,
      enum: [
        'create',
        'update',
        'delete',
        'approve',
        'reject',
        'ban',
        'unban',
        'grant-admin',
        'revoke-admin',
      ],
      default: 'update',
    },
    description: { type: String, default: '', maxlength: 600 },
    resource: { type: String, required: true, maxlength: 80 },
    resourceId: { type: String, default: '', maxlength: 80 },
    resourceName: { type: String, default: '', maxlength: 240 },
    statusCode: { type: Number, required: true },
  },
  { timestamps: true }
);
adminNaploAdatSchema.index({ createdAt: -1 });
// Csak a művelet követéséhez szükséges leíró adatokat tároljuk.

const jegyRendelesAdatSchema = new mongoose.Schema(
  {
    party: { type: mongoose.Schema.Types.ObjectId, ref: 'Party', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    stripeSessionId: { type: String, unique: true, sparse: true },
    amountHuf: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['pending', 'paid', 'expired', 'failed', 'refunded'],
      default: 'pending',
      index: true,
    },
    paidAt: { type: Date },
  },
  { timestamps: true }
);
jegyRendelesAdatSchema.index({ party: 1, user: 1 }, { unique: true });

// Kereskedői termékajánlatok kizárólag ellenőrzött, jogszerű feedforrásból.
const arfigyeloTermekSchema = new mongoose.Schema(
  {
    store: {
      type: String,
      enum: ['tesco', 'lidl', 'aldi', 'penny', 'spar', 'auchan'],
      required: true,
    },
    source: { type: String, enum: ['gvh', 'retailer-feed', 'manual', 'legacy'], default: 'legacy', index: true },
    sourceUrl: { type: String, default: '', maxlength: 2048 },
    externalId: { type: String, required: true, trim: true, maxlength: 120 },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    normalizedName: { type: String, required: true, index: true },
    barcode: { type: String, default: '', trim: true, maxlength: 32, index: true },
    brand: { type: String, default: '', trim: true, maxlength: 80 },
    packageSize: { type: String, default: '', trim: true, maxlength: 50 },
    imageUrl: { type: String, default: '', maxlength: 2048 },
    regularPrice: { type: Number, required: true, min: 0 },
    promoPrice: { type: Number, default: null, min: 0 },
    promoEndsAt: { type: Date, default: null },
    promoExpiredNotifiedAt: { type: Date, default: null },
    currency: { type: String, default: 'HUF', enum: ['HUF'] },
    lastUpdatedAt: { type: Date, required: true, default: Date.now },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
arfigyeloTermekSchema.index({ store: 1, externalId: 1 }, { unique: true });
arfigyeloTermekSchema.index({ barcode: 1, active: 1 });
arfigyeloTermekSchema.index({ store: 1, normalizedName: 1, active: 1 });

const arfigyeloForrasSchema = new mongoose.Schema(
  {
    store: {
      type: String,
      enum: ['tesco', 'lidl', 'aldi', 'penny', 'spar', 'auchan', 'daily-job'],
      required: true,
      unique: true,
    },
    status: { type: String, enum: ['disabled', 'running', 'ok', 'error'], default: 'disabled' },
    enabled: { type: Boolean, default: true },
    lastAttemptAt: { type: Date, default: null },
    lastSuccessAt: { type: Date, default: null },
    productCount: { type: Number, default: 0, min: 0 },
    error: { type: String, default: '', maxlength: 240 },
    scheduledDate: { type: String, default: '' },
    lastStartedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const arhistorikusAdatSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'RetailProduct', required: true, index: true },
    store: { type: String, enum: ['tesco', 'lidl', 'aldi', 'penny', 'spar', 'auchan'], required: true },
    regularPrice: { type: Number, required: true, min: 0 },
    promoPrice: { type: Number, default: null, min: 0 },
    promoEndsAt: { type: Date, default: null },
    observedAt: { type: Date, required: true, default: Date.now, index: true },
  },
  { timestamps: false }
);
arhistorikusAdatSchema.index({ product: 1, observedAt: -1 });

const arfigyeloKovetesSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    party: { type: mongoose.Schema.Types.ObjectId, ref: 'Party', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'RetailProduct', required: true },
    targetPrice: { type: Number, required: true, min: 1 },
    lastPrice: { type: Number, required: true, min: 0 },
    targetReachedAt: { type: Date, default: null },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);
arfigyeloKovetesSchema.index({ user: 1, party: 1, product: 1 }, { unique: true });

module.exports = {
  User: mongoose.model('User', felhasznaloAdatSchema),
  Party: mongoose.model('Party', esemenyAdatSchema),
  MusicPlaylist: mongoose.model('MusicPlaylist', zeneListaAdatSchema),
  Notification: mongoose.model('Notification', ertesitesAdatSchema),
  PartyMessage: mongoose.model('PartyMessage', chatUzenetAdatSchema),
  AdminAuditLog: mongoose.model('AdminAuditLog', adminNaploAdatSchema),
  TicketOrder: mongoose.model('TicketOrder', jegyRendelesAdatSchema),
  RetailProduct: mongoose.model('RetailProduct', arfigyeloTermekSchema),
  StoreSyncState: mongoose.model('StoreSyncState', arfigyeloForrasSchema),
  RetailPriceHistory: mongoose.model('RetailPriceHistory', arhistorikusAdatSchema),
  PriceWatch: mongoose.model('PriceWatch', arfigyeloKovetesSchema),
};
