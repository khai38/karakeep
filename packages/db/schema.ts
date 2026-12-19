import { createId } from "@paralleldrive/cuid2";
import { relations, sql, SQL } from "drizzle-orm";
import {
  AnySQLiteColumn,
  foreignKey,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import type { ZApiKeyScope } from "@karakeep/shared/types/apiKeys";
import { API_KEY_FULL_ACCESS_SCOPE } from "@karakeep/shared/types/apiKeys";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZReaderViewReason } from "@karakeep/shared/types/bookmarks";

function createdAtField(colName = "createdAt") {
  return integer(colName, { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date());
}

function createdAtMsField() {
  return integer("createdAt", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date());
}

function modifiedAtField() {
  return integer("modifiedAt", { mode: "timestamp" })
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date());
}

function modifiedAtMsField() {
  return integer("modifiedAt", { mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date());
}

export const users = sqliteTable("user", {
  id: text("id")
    .notNull()
    .primaryKey()
    .$defaultFn(() => createId()),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  // Nullable and without a SQL default because SQLite can't add those
  // constraints to an existing column without rebuilding the user table.
  emailVerified: integer("emailVerified", { mode: "boolean" }).$defaultFn(
    () => false,
  ),
  image: text("image"),
  role: text("role", { enum: ["admin", "user"] }).default("user"),
  createdAt: integer("createdAt", { mode: "timestamp_ms" }).$defaultFn(
    () => new Date(),
  ),
  updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date()),

  // Admin Only Settings
  bookmarkQuota: integer("bookmarkQuota"),
  storageQuota: integer("storageQuota"),
  browserCrawlingEnabled: integer("browserCrawlingEnabled", {
    mode: "boolean",
  }),
  // Admin-granted plan label (e.g. a collaborator name). While set, Stripe
  // and in-app purchase syncs don't downgrade the user's entitlements; it's
  // cleared when the user gets an active paid subscription.
  manualTierName: text("manualTierName"),

  // User Settings
  bookmarkClickAction: text("bookmarkClickAction", {
    enum: ["open_original_link", "expand_bookmark_preview"],
  })
    .notNull()
    .default("open_original_link"),
  archiveDisplayBehaviour: text("archiveDisplayBehaviour", {
    enum: ["show", "hide"],
  })
    .notNull()
    .default("show"),
  timezone: text("timezone").default("UTC"),

  // Backup Settings
  backupsEnabled: integer("backupsEnabled", { mode: "boolean" })
    .notNull()
    .default(false),
  backupsFrequency: text("backupsFrequency", {
    enum: ["daily", "weekly"],
  })
    .notNull()
    .default("weekly"),
  backupsRetentionDays: integer("backupsRetentionDays").notNull().default(30),

  // Reader view settings (nullable = opt-in, null means use client default)
  readerFontSize: integer("readerFontSize"),
  readerLineHeight: real("readerLineHeight"),
  readerFontFamily: text("readerFontFamily", {
    enum: ["serif", "sans", "mono"],
  }),

  // AI Settings (nullable = opt-in, null means use server default)
  autoTaggingEnabled: integer("autoTaggingEnabled", { mode: "boolean" }),
  autoSummarizationEnabled: integer("autoSummarizationEnabled", {
    mode: "boolean",
  }),
  tagStyle: text("tagStyle", {
    enum: [
      "lowercase-hyphens",
      "lowercase-spaces",
      "lowercase-underscores",
      "titlecase-spaces",
      "titlecase-hyphens",
      "camelCase",
      "as-generated",
    ],
  }).default("titlecase-spaces"),
  curatedTagIds: text("curatedTagIds", { mode: "json" }).$type<string[]>(),
  inferredTagLang: text("inferredTagLang"),
});

export const accounts = sqliteTable(
  "account",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    accountId: text("accountId").notNull(),
    providerId: text("providerId").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    idToken: text("idToken"),
    accessTokenExpiresAt: integer("accessTokenExpiresAt", {
      mode: "timestamp_ms",
    }),
    refreshTokenExpiresAt: integer("refreshTokenExpiresAt", {
      mode: "timestamp_ms",
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAtMsField(),
    updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (account) => [
    unique("accounts_providerId_accountId_unique").on(
      account.providerId,
      account.accountId,
    ),
    index("accounts_userId_idx").on(account.userId),
  ],
);

export const sessions = sqliteTable(
  "session",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    token: text("token").notNull().unique(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ipAddress"),
    userAgent: text("userAgent"),
    createdAt: createdAtMsField(),
    updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (session) => [index("sessions_userId_idx").on(session.userId)],
);

export const verificationTokens = sqliteTable(
  "verificationToken",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: integer("expiresAt", { mode: "timestamp_ms" }).notNull(),
    createdAt: createdAtMsField(),
    updatedAt: integer("updatedAt", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdate(() => new Date()),
  },
  (verification) => [
    unique("verificationTokens_identifier_value_unique").on(
      verification.identifier,
      verification.value,
    ),
    index("verificationTokens_identifier_idx").on(verification.identifier),
  ],
);

export const apiKeys = sqliteTable(
  "apiKey",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull(),
    createdAt: createdAtField(),
    lastUsedAt: integer("lastUsedAt", { mode: "timestamp" }),
    keyId: text("keyId").notNull().unique(),
    keyHash: text("keyHash").notNull(),
    scopes: text("scopes", { mode: "json" })
      .$type<ZApiKeyScope[]>()
      .notNull()
      .$defaultFn(() => [API_KEY_FULL_ACCESS_SCOPE]),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (ak) => [unique().on(ak.name, ak.userId)],
);

export const bookmarks = sqliteTable(
  "bookmarks",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    // The `createdAt` field and the `createdAt` column intentionally don't
    // match. Re-saving an existing bookmark bumps it back to the top of the
    // list, so the timestamp everything sorts and filters on is now "when was
    // this last saved" and lives in the `lastSavedAt` column. It keeps the
    // `createdAt` field name because that's what the API has always exposed and
    // what every query already orders by. The immutable "when did this row
    // first appear" timestamp stays in the original `createdAt` column, and is
    // exposed to clients as `firstCreatedAt`.
    dbCreatedAt: createdAtField(),
    createdAt: createdAtField("lastSavedAt"),
    modifiedAt: modifiedAtField(),
    title: text("title"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    favourited: integer("favourited", { mode: "boolean" })
      .notNull()
      .default(false),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    taggingStatus: text("taggingStatus", {
      enum: ["pending", "failure", "success"],
    }).default("pending"),
    summarizationStatus: text("summarizationStatus", {
      enum: ["pending", "failure", "success"],
    }).default("pending"),
    embeddingStatus: text("embeddingStatus", {
      enum: ["pending", "failure", "success"],
    }).default("pending"),
    summary: text("summary"),
    note: text("note"),
    type: text("type", {
      enum: [BookmarkTypes.LINK, BookmarkTypes.TEXT, BookmarkTypes.ASSET],
    }).notNull(),
    source: text("source", {
      enum: [
        "api",
        "web",
        "extension",
        "cli",
        "mobile",
        "singlefile",
        "rss",
        "import",
      ],
    }),
    visibility: text("visibility", { enum: ["private", "community"] })
      .notNull()
      .default("private"),
    communityHiddenAt: integer("communityHiddenAt", { mode: "timestamp" }),
    communityHiddenBy: text("communityHiddenBy").references(() => users.id, {
      onDelete: "set null",
    }),
    communityHiddenReason: text("communityHiddenReason"),
  },
  (b) => [
    index("bookmarks_lastSavedAt_idx").on(b.createdAt),
    index("bookmarks_visibility_lastSavedAt_id_idx").on(
      b.visibility,
      b.createdAt,
      b.id,
    ),
    index("bookmarks_visibility_userId_lastSavedAt_id_idx").on(
      b.visibility,
      b.userId,
      b.createdAt,
      b.id,
    ),
    // Composite indexes for optimized pagination queries
    index("bookmarks_userId_lastSavedAt_id_idx").on(
      b.userId,
      b.createdAt,
      b.id,
    ),
    index("bookmarks_userId_archived_lastSavedAt_id_idx").on(
      b.userId,
      b.archived,
      b.createdAt,
      b.id,
    ),
    index("bookmarks_userId_favourited_lastSavedAt_id_idx").on(
      b.userId,
      b.favourited,
      b.createdAt,
      b.id,
    ),
  ],
);

export const bookmarkLinks = sqliteTable(
  "bookmarkLinks",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId())
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    url: text("url").notNull(),

    // Crawled info
    title: text("title"),
    description: text("description"),
    author: text("author"),
    publisher: text("publisher"),
    datePublished: integer("datePublished", { mode: "timestamp" }),
    dateModified: integer("dateModified", { mode: "timestamp" }),
    imageUrl: text("imageUrl"),
    favicon: text("favicon"),
    htmlContent: text("htmlContent"),
    contentAssetId: text("contentAssetId"),
    readerViewStatus: text("readerViewStatus", {
      enum: ["readable", "not_readable", "uncertain", "unavailable"],
    }),
    readerViewScore: integer("readerViewScore"),
    readerViewReasons: text("readerViewReasons", { mode: "json" }).$type<
      ZReaderViewReason[]
    >(),
    readerViewClassifierVersion: integer("readerViewClassifierVersion"),
    crawledAt: integer("crawledAt", { mode: "timestamp" }),
    crawlStatus: text("crawlStatus", {
      enum: ["pending", "failure", "success"],
    }).default("pending"),
    crawlStatusCode: integer("crawlStatusCode").default(200),
    // When the pre-crawl probe last extracted and stored this link's metadata.
    // Lets crawl retries skip re-fetching it.
    probeMetadataAt: integer("probeMetadataAt", { mode: "timestamp" }),
  },
  (bl) => [index("bookmarkLinks_url_idx").on(bl.url)],
);

export const enum AssetTypes {
  LINK_BANNER_IMAGE = "linkBannerImage",
  LINK_SCREENSHOT = "linkScreenshot",
  LINK_PDF = "linkPdf",
  ASSET_SCREENSHOT = "assetScreenshot",
  LINK_FULL_PAGE_ARCHIVE = "linkFullPageArchive",
  LINK_PRECRAWLED_ARCHIVE = "linkPrecrawledArchive",
  LINK_VIDEO = "linkVideo",
  LINK_HTML_CONTENT = "linkHtmlContent",
  BOOKMARK_ASSET = "bookmarkAsset",
  USER_UPLOADED = "userUploaded",
  AVATAR = "avatar",
  BACKUP = "backup",
  UNKNOWN = "unknown",
}

export const assets = sqliteTable(
  "assets",
  {
    // Asset ids don't have a default function as they are generated by the caller
    id: text("id").notNull().primaryKey(),
    assetType: text("assetType", {
      enum: [
        AssetTypes.LINK_BANNER_IMAGE,
        AssetTypes.LINK_SCREENSHOT,
        AssetTypes.LINK_PDF,
        AssetTypes.ASSET_SCREENSHOT,
        AssetTypes.LINK_FULL_PAGE_ARCHIVE,
        AssetTypes.LINK_PRECRAWLED_ARCHIVE,
        AssetTypes.LINK_VIDEO,
        AssetTypes.LINK_HTML_CONTENT,
        AssetTypes.BOOKMARK_ASSET,
        AssetTypes.USER_UPLOADED,
        AssetTypes.AVATAR,
        AssetTypes.BACKUP,
        AssetTypes.UNKNOWN,
      ],
    }).notNull(),
    size: integer("size").notNull().default(0),
    contentType: text("contentType"),
    fileName: text("fileName"),
    bookmarkId: text("bookmarkId").references(() => bookmarks.id, {
      onDelete: "cascade",
    }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },

  (tb) => [
    index("assets_bookmarkId_idx").on(tb.bookmarkId),
    index("assets_assetType_idx").on(tb.assetType),
    // Serves the storage list sorted by size (with id as the tie-break) and
    // anything that filters by userId alone. assetType and bookmarkId make the
    // per-user totals, the per-type stats and the "no bookmark" filter covering
    // scans, so they don't look up every asset in size order.
    index("assets_userId_size_idx").on(
      tb.userId,
      tb.size,
      tb.id,
      tb.assetType,
      tb.bookmarkId,
    ),
  ],
);

export const highlights = sqliteTable(
  "highlights",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    bookmarkId: text("bookmarkId")
      .notNull()
      .references(() => bookmarks.id, {
        onDelete: "cascade",
      }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startOffset: integer("startOffset").notNull(),
    endOffset: integer("endOffset").notNull(),
    color: text("color", {
      enum: ["red", "green", "blue", "yellow"],
    })
      .default("yellow")
      .notNull(),
    text: text("text"),
    prefix: text("prefix"),
    suffix: text("suffix"),
    note: text("note"),
    createdAt: createdAtField(),
  },
  (tb) => [
    index("highlights_bookmarkId_idx").on(tb.bookmarkId),
    // Lets the paginated highlights list walk the index in order and stop at
    // the page size, instead of sorting every highlight the user has.
    index("highlights_userId_createdAt_id_idx").on(
      tb.userId,
      tb.createdAt,
      tb.id,
    ),
  ],
);

export const userReadingProgress = sqliteTable(
  "userReadingProgress",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    bookmarkId: text("bookmarkId")
      .notNull()
      .references(() => bookmarks.id, {
        onDelete: "cascade",
      }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    readingProgressOffset: integer("readingProgressOffset").notNull(),
    readingProgressAnchor: text("readingProgressAnchor"),
    readingProgressPercent: integer("readingProgressPercent"),
    modifiedAt: modifiedAtField(),
  },
  (tb) => [
    unique().on(tb.bookmarkId, tb.userId),
    index("userReadingProgress_bookmarkId_idx").on(tb.bookmarkId),
    index("userReadingProgress_userId_idx").on(tb.userId),
  ],
);

export const bookmarkTexts = sqliteTable("bookmarkTexts", {
  id: text("id")
    .notNull()
    .primaryKey()
    .$defaultFn(() => createId())
    .references(() => bookmarks.id, { onDelete: "cascade" }),
  text: text("text"),
  sourceUrl: text("sourceUrl"),
});

export const bookmarkAssets = sqliteTable("bookmarkAssets", {
  id: text("id")
    .notNull()
    .primaryKey()
    .$defaultFn(() => createId())
    .references(() => bookmarks.id, { onDelete: "cascade" }),
  assetType: text("assetType", { enum: ["image", "pdf"] }).notNull(),
  assetId: text("assetId").notNull(),
  content: text("content"),
  metadata: text("metadata"),
  fileName: text("fileName"),
  sourceUrl: text("sourceUrl"),
});

export const bookmarkTags = sqliteTable(
  "bookmarkTags",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull(),
    normalizedName: text("normalizedName").generatedAlwaysAs(
      (): SQL =>
        // This function needs to be in sync with the tagNormalizer function in tagging.ts
        sql`lower(replace(replace(replace(${bookmarkTags.name}, ' ', ''), '-', ''), '_', ''))`,
      {
        mode: "virtual",
      },
    ),
    createdAt: createdAtField(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (bt) => [
    unique().on(bt.userId, bt.name),
    unique("bookmarkTags_userId_id_idx").on(bt.userId, bt.id),
    index("bookmarkTags_name_idx").on(bt.name),
    index("bookmarkTags_normalizedName_idx").on(bt.normalizedName),
  ],
);

export const tagsOnBookmarks = sqliteTable(
  "tagsOnBookmarks",
  {
    bookmarkId: text("bookmarkId")
      .notNull()
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    tagId: text("tagId")
      .notNull()
      .references(() => bookmarkTags.id, { onDelete: "cascade" }),

    attachedAt: integer("attachedAt", { mode: "timestamp" }).$defaultFn(
      () => new Date(),
    ),
    attachedBy: text("attachedBy", { enum: ["ai", "human"] }).notNull(),
  },
  (tb) => [
    primaryKey({ columns: [tb.bookmarkId, tb.tagId] }),
    // Composite index for tag-first queries (when filtering by tagId)
    index("tagsOnBookmarks_tagId_bookmarkId_idx").on(tb.tagId, tb.bookmarkId),
  ],
);

export const bookmarkLists = sqliteTable(
  "bookmarkLists",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull(),
    description: text("description"),
    icon: text("icon").notNull(),
    createdAt: createdAtField(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["manual", "smart"] }).notNull(),
    // Only applicable for smart lists
    query: text("query"),
    parentId: text("parentId").references(
      (): AnySQLiteColumn => bookmarkLists.id,
      { onDelete: "set null" },
    ),
    // Whoever have access to this token can read the content of this list
    rssToken: text("rssToken"),
    public: integer("public", { mode: "boolean" }).notNull().default(false),
  },
  (bl) => [
    index("bookmarkLists_userId_idx").on(bl.userId),
    unique("bookmarkLists_userId_id_idx").on(bl.userId, bl.id),
  ],
);

export const bookmarksInLists = sqliteTable(
  "bookmarksInLists",
  {
    bookmarkId: text("bookmarkId")
      .notNull()
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    listId: text("listId")
      .notNull()
      .references(() => bookmarkLists.id, { onDelete: "cascade" }),
    addedAt: integer("addedAt", { mode: "timestamp" }).$defaultFn(
      () => new Date(),
    ),
    // Tie the list's existence to the user's membership
    // of this list.
    listMembershipId: text("listMembershipId").references(
      () => listCollaborators.id,
      {
        onDelete: "cascade",
      },
    ),
  },
  (tb) => [
    primaryKey({ columns: [tb.bookmarkId, tb.listId] }),
    // Composite index for list-first queries (when filtering by listId)
    index("bookmarksInLists_listId_bookmarkId_idx").on(
      tb.listId,
      tb.bookmarkId,
    ),
  ],
);

export const listCollaborators = sqliteTable(
  "listCollaborators",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    listId: text("listId")
      .notNull()
      .references(() => bookmarkLists.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["viewer", "editor"] }).notNull(),
    addedAt: createdAtField(),
    addedBy: text("addedBy").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (lc) => [
    unique().on(lc.listId, lc.userId),
    index("listCollaborators_listId_idx").on(lc.listId),
    index("listCollaborators_userId_idx").on(lc.userId),
  ],
);

export const listInvitations = sqliteTable(
  "listInvitations",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    listId: text("listId")
      .notNull()
      .references(() => bookmarkLists.id, { onDelete: "cascade" }),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["viewer", "editor"] }).notNull(),
    status: text("status", { enum: ["pending", "declined"] })
      .notNull()
      .default("pending"),
    invitedAt: integer("invitedAt", { mode: "timestamp" })
      .notNull()
      .$defaultFn(() => new Date()),
    invitedEmail: text("invitedEmail"),
    invitedBy: text("invitedBy").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (li) => [
    unique().on(li.listId, li.userId),
    index("listInvitations_listId_idx").on(li.listId),
    index("listInvitations_userId_idx").on(li.userId),
    index("listInvitations_status_idx").on(li.status),
  ],
);

export const customPrompts = sqliteTable(
  "customPrompts",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    text: text("text").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    appliesTo: text("appliesTo", {
      enum: ["all_tagging", "text", "images", "summary"],
    }).notNull(),
    createdAt: createdAtField(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (bl) => [index("customPrompts_userId_idx").on(bl.userId)],
);

export const chatSessions = sqliteTable(
  "chatSessions",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    title: text("title").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAtMsField(),
    modifiedAt: modifiedAtMsField(),
  },
  (cs) => [
    index("chatSessions_userId_idx").on(cs.userId),
    index("chatSessions_userId_modifiedAt_idx").on(cs.userId, cs.modifiedAt),
  ],
);

export const chatMessages = sqliteTable(
  "chatMessages",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    chatId: text("chatId")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["user", "assistant", "toolResult"] }).notNull(),
    content: text("content").notNull(),
    metadata: text("metadata", { mode: "json" }).$type<unknown>(),
    createdAt: createdAtMsField(),
  },
  (cm) => [
    index("chatMessages_chatId_idx").on(cm.chatId),
    index("chatMessages_chatId_createdAt_idx").on(cm.chatId, cm.createdAt),
  ],
);

export const rssFeedsTable = sqliteTable(
  "rssFeeds",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull(),
    url: text("url").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    importTags: integer("importTags", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: createdAtField(),
    lastFetchedAt: integer("lastFetchedAt", { mode: "timestamp" }),
    lastSuccessfulFetchAt: integer("lastSuccessfulFetchAt", {
      mode: "timestamp",
    }),
    lastFetchedStatus: text("lastFetchedStatus", {
      enum: ["pending", "failure", "success"],
    }).default("pending"),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (bl) => [index("rssFeeds_userId_idx").on(bl.userId)],
);

export const webhooksTable = sqliteTable(
  "webhooks",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    createdAt: createdAtField(),
    url: text("url").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    events: text("events", { mode: "json" })
      .notNull()
      .$type<("created" | "edited" | "crawled" | "ai tagged" | "deleted")[]>(),
    token: text("token"),
  },
  (bl) => [index("webhooks_userId_idx").on(bl.userId)],
);

export const rssFeedImportsTable = sqliteTable(
  "rssFeedImports",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    createdAt: createdAtField(),
    entryId: text("entryId").notNull(),
    rssFeedId: text("rssFeedId")
      .notNull()
      .references(() => rssFeedsTable.id, { onDelete: "cascade" }),
    bookmarkId: text("bookmarkId").references(() => bookmarks.id, {
      onDelete: "set null",
    }),
  },
  (bl) => [
    index("rssFeedImports_feedIdIdx_idx").on(bl.rssFeedId),
    index("rssFeedImports_entryIdIdx_idx").on(bl.entryId),
    unique().on(bl.rssFeedId, bl.entryId),
    index("rssFeedImports_bookmarkId_idx").on(bl.bookmarkId),
    // Composite index for RSS feed filter queries (when filtering by rssFeedId)
    index("rssFeedImports_rssFeedId_bookmarkId_idx").on(
      bl.rssFeedId,
      bl.bookmarkId,
    ),
  ],
);

export const backupsTable = sqliteTable(
  "backups",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assetId: text("assetId").references(() => assets.id, {
      onDelete: "cascade",
    }),
    createdAt: createdAtField(),
    size: integer("size").notNull(),
    bookmarkCount: integer("bookmarkCount").notNull(),
    status: text("status", {
      enum: ["pending", "success", "failure"],
    })
      .notNull()
      .default("pending"),
    errorMessage: text("errorMessage"),
  },
  (b) => [
    index("backups_userId_idx").on(b.userId),
    index("backups_createdAt_idx").on(b.createdAt),
  ],
);

export const config = sqliteTable("config", {
  key: text("key").notNull().primaryKey(),
  value: text("value").notNull(),
});

export const ruleEngineRulesTable = sqliteTable(
  "ruleEngineRules",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    name: text("name").notNull(),
    description: text("description"),
    event: text("event").notNull(),
    condition: text("condition").notNull(),

    // References
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tagId: text("tagId"),
  },
  (rl) => [
    index("ruleEngine_userId_idx").on(rl.userId),

    // Ensures correct ownership
    foreignKey({
      columns: [rl.userId, rl.tagId],
      foreignColumns: [bookmarkTags.userId, bookmarkTags.id],
      name: "ruleEngineRules_userId_tagId_fk",
    }).onDelete("cascade"),
  ],
);

export const ruleEngineActionsTable = sqliteTable(
  "ruleEngineActions",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ruleId: text("ruleId")
      .notNull()
      .references(() => ruleEngineRulesTable.id, { onDelete: "cascade" }),
    action: text("action").notNull(),

    // References
    listId: text("listId"),
    tagId: text("tagId"),
  },
  (rl) => [
    index("ruleEngineActions_userId_idx").on(rl.userId),
    index("ruleEngineActions_ruleId_idx").on(rl.ruleId),
    // Ensures correct ownership
    foreignKey({
      columns: [rl.userId, rl.tagId],
      foreignColumns: [bookmarkTags.userId, bookmarkTags.id],
      name: "ruleEngineActions_userId_tagId_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [rl.userId, rl.listId],
      foreignColumns: [bookmarkLists.userId, bookmarkLists.id],
      name: "ruleEngineActions_userId_listId_fk",
    }).onDelete("cascade"),
  ],
);

export const invites = sqliteTable("invites", {
  id: text("id")
    .notNull()
    .primaryKey()
    .$defaultFn(() => createId()),
  email: text("email").notNull(),
  token: text("token").notNull().unique(),
  createdAt: createdAtField(),
  usedAt: integer("usedAt", { mode: "timestamp" }),
  invitedBy: text("invitedBy")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
});

export const subscriptions = sqliteTable(
  "subscriptions",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" })
      .unique(),
    stripeCustomerId: text("stripeCustomerId").notNull(),
    stripeSubscriptionId: text("stripeSubscriptionId"),
    status: text("status", {
      enum: [
        "active",
        "canceled",
        "past_due",
        "unpaid",
        "incomplete",
        "trialing",
        "incomplete_expired",
        "paused",
      ],
    }).notNull(),
    tier: text("tier", {
      enum: ["free", "paid"],
    })
      .notNull()
      .default("free"),
    priceId: text("priceId"),
    cancelAtPeriodEnd: integer("cancelAtPeriodEnd", {
      mode: "boolean",
    }).default(false),
    startDate: integer("startDate", { mode: "timestamp" }),
    endDate: integer("endDate", { mode: "timestamp" }),
    createdAt: createdAtField(),
    modifiedAt: modifiedAtField(),
  },
  (s) => [
    index("subscriptions_userId_idx").on(s.userId),
    index("subscriptions_stripeCustomerId_idx").on(s.stripeCustomerId),
  ],
);

// Subscriptions purchased through the mobile app stores (App Store / Google
// Play). These are managed by RevenueCat, which is the source of truth; this
// table mirrors the state of the configured RevenueCat entitlement.
export const inAppSubscriptions = sqliteTable("inAppSubscriptions", {
  id: text("id")
    .notNull()
    .primaryKey()
    .$defaultFn(() => createId()),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" })
    .unique(),
  // The RevenueCat store identifier (e.g. "app_store", "play_store").
  store: text("store"),
  productId: text("productId"),
  status: text("status", {
    enum: ["active", "expired"],
  }).notNull(),
  cancelAtPeriodEnd: integer("cancelAtPeriodEnd", { mode: "boolean" })
    .notNull()
    .default(false),
  billingIssue: integer("billingIssue", { mode: "boolean" })
    .notNull()
    .default(false),
  isSandbox: integer("isSandbox", { mode: "boolean" }).notNull().default(false),
  startDate: integer("startDate", { mode: "timestamp" }),
  endDate: integer("endDate", { mode: "timestamp" }),
  createdAt: createdAtField(),
  modifiedAt: modifiedAtField(),
});

export const importSessions = sqliteTable(
  "importSessions",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    name: text("name").notNull(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    message: text("message"),
    rootListId: text("rootListId").references(() => bookmarkLists.id, {
      onDelete: "set null",
    }),
    status: text("status", {
      enum: [
        "staging",
        "pending",
        "running",
        "paused",
        "completed",
        "failed",
        "archived",
      ],
    })
      .notNull()
      .default("staging"),
    lastProcessedAt: integer("lastProcessedAt", { mode: "timestamp" }),
    completedAt: integer("completedAt", { mode: "timestamp" }),
    totalBookmarks: integer("totalBookmarks").notNull().default(0),
    completedBookmarks: integer("completedBookmarks").notNull().default(0),
    failedBookmarks: integer("failedBookmarks").notNull().default(0),
    pendingBookmarks: integer("pendingBookmarks").notNull().default(0),
    processingBookmarks: integer("processingBookmarks").notNull().default(0),
    createdAt: createdAtField(),
    modifiedAt: modifiedAtField(),
  },
  (is) => [
    index("importSessions_userId_idx").on(is.userId),
    index("importSessions_status_idx").on(is.status),
    index("importSessions_status_completedAt_idx").on(
      is.status,
      is.completedAt,
    ),
  ],
);

export const importSessionBookmarks = sqliteTable(
  "importSessionBookmarks",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    importSessionId: text("importSessionId")
      .notNull()
      .references(() => importSessions.id, { onDelete: "cascade" }),
    bookmarkId: text("bookmarkId")
      .notNull()
      .references(() => bookmarks.id, { onDelete: "cascade" }),
    createdAt: createdAtField(),
  },
  (isb) => [
    index("importSessionBookmarks_bookmarkId_idx").on(isb.bookmarkId),
    unique().on(isb.importSessionId, isb.bookmarkId),
  ],
);

export const importStagingBookmarks = sqliteTable(
  "importStagingBookmarks",
  {
    id: text("id")
      .notNull()
      .primaryKey()
      .$defaultFn(() => createId()),
    importSessionId: text("importSessionId")
      .notNull()
      .references(() => importSessions.id, { onDelete: "cascade" }),

    // Bookmark data to create
    type: text("type", { enum: ["link", "text", "asset"] }).notNull(),
    url: text("url"),
    title: text("title"),
    content: text("content"),
    note: text("note"),
    tags: text("tags", { mode: "json" }).$type<string[]>(),
    listIds: text("listIds", { mode: "json" }).$type<string[]>(),
    sourceAddedAt: integer("sourceAddedAt", { mode: "timestamp" }),
    archived: integer("archived", { mode: "boolean" }),
    visibility: text("visibility", { enum: ["private", "community"] })
      .notNull()
      .default("private"),

    // Processing state
    status: text("status", {
      enum: ["pending", "processing", "completed", "failed"],
    })
      .notNull()
      .default("pending"),
    processingStartedAt: integer("processingStartedAt", {
      mode: "timestamp",
    }),

    // Result (for observability)
    result: text("result", {
      enum: ["accepted", "rejected", "skipped_duplicate"],
    }),
    resultReason: text("resultReason"),
    resultBookmarkId: text("resultBookmarkId").references(() => bookmarks.id, {
      onDelete: "set null",
    }),

    createdAt: createdAtField(),
    completedAt: integer("completedAt", { mode: "timestamp" }),
  },
  (isb) => [
    index("importStaging_session_status_createdAt_idx").on(
      isb.importSessionId,
      isb.status,
      isb.createdAt,
    ),
    index("importStaging_completedAt_idx").on(isb.completedAt),
    index("importStaging_resultBookmarkId_idx").on(isb.resultBookmarkId),
    index("importStaging_status_idx").on(isb.status),
    index("importStaging_status_processingStartedAt_idx").on(
      isb.status,
      isb.processingStartedAt,
    ),
  ],
);

// ---------------------------------------------------------------------------
// TopicScanner domain (V6 port). Integer autoincrement ids mirror the legacy
// Postgres schema so the V5 -> V6 migration can preserve ids.
// ---------------------------------------------------------------------------

const tsCreatedAt = () =>
  integer("created_at", { mode: "timestamp_ms" }).$defaultFn(() => new Date());
const tsUpdatedAt = () =>
  integer("updated_at", { mode: "timestamp_ms" })
    .$defaultFn(() => new Date())
    .$onUpdate(() => new Date());

export const tsTopics = sqliteTable(
  "ts_topics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    rawInput: text("raw_input"),
    brief: text("brief", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    queries: text("queries", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default([]),
    timeWindow: text("time_window", {
      enum: ["24h", "7d", "30d", "all"],
    })
      .notNull()
      .default("7d"),
    mode: text("mode", { enum: ["once", "watch"] })
      .notNull()
      .default("once"),
    frequencyHours: integer("frequency_hours"),
    watchUntil: integer("watch_until", { mode: "timestamp_ms" }),
    status: text("status", { enum: ["active", "stopped"] })
      .notNull()
      .default("active"),
    nextScanAt: integer("next_scan_at", { mode: "timestamp_ms" }),
    lastYoutubeScanAt: integer("last_youtube_scan_at", {
      mode: "timestamp_ms",
    }),
    searchNorm: text("search_norm").notNull().default(""),
    visibility: text("visibility", { enum: ["private", "community"] })
      .notNull()
      .default("private"),
    communityHiddenAt: integer("community_hidden_at", { mode: "timestamp_ms" }),
    communityHiddenBy: text("community_hidden_by").references(() => users.id, {
      onDelete: "set null",
    }),
    communityHiddenReason: text("community_hidden_reason"),
    createdAt: tsCreatedAt(),
    updatedAt: tsUpdatedAt(),
  },
  (t) => [
    index("ts_topics_owner_idx").on(t.ownerId),
    index("ts_topics_status_next_idx").on(t.status, t.nextScanAt),
    index("ts_topics_visibility_idx").on(
      t.visibility,
      t.communityHiddenAt,
      t.createdAt,
    ),
  ],
);

export const tsTopicShares = sqliteTable(
  "ts_topic_shares",
  {
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    primaryKey({ columns: [t.topicId, t.userId] }),
    index("ts_topic_shares_user_idx").on(t.userId),
  ],
);

export const tsTopicViews = sqliteTable(
  "ts_topic_views",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    lastSeenScanId: integer("last_seen_scan_id").references(() => tsScans.id, {
      onDelete: "set null",
    }),
    updatedAt: tsUpdatedAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.topicId] })],
);

export const tsDocuments = sqliteTable(
  "ts_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    canonicalUrl: text("canonical_url").notNull().unique(),
    url: text("url").notNull(),
    source: text("source").notNull(),
    domain: text("domain").notNull(),
    title: text("title").notNull(),
    text: text("text").notNull().default(""),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    publishedDateOnly: integer("published_date_only", { mode: "boolean" })
      .notNull()
      .default(false),
    author: text("author"),
    contentHash: text("content_hash").notNull(),
    fullText: integer("full_text", { mode: "boolean" })
      .notNull()
      .default(false),
    etag: text("etag"),
    lastModified: text("last_modified"),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    searchNorm: text("search_norm").notNull().default(""),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    index("ts_documents_domain_idx").on(t.domain),
    index("ts_documents_content_hash_idx").on(t.contentHash),
  ],
);

export const tsDocumentSnapshots = sqliteTable(
  "ts_document_snapshots",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    contentHash: text("content_hash").notNull(),
    url: text("url").notNull(),
    source: text("source").notNull(),
    domain: text("domain").notNull(),
    title: text("title").notNull(),
    author: text("author"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    publishedDateOnly: integer("published_date_only", { mode: "boolean" })
      .notNull()
      .default(false),
    text: text("text").notNull().default(""),
    fullText: integer("full_text", { mode: "boolean" })
      .notNull()
      .default(false),
    fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    unique("ts_snapshots_doc_hash_uq").on(t.documentId, t.contentHash),
    unique("ts_snapshots_doc_version_uq").on(t.documentId, t.version),
    unique("ts_snapshots_id_doc_uq").on(t.id, t.documentId),
    index("ts_snapshots_document_idx").on(t.documentId),
  ],
);

export const tsTopicDocuments = sqliteTable(
  "ts_topic_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "cascade" }),
    refNo: integer("ref_no").notNull(),
    firstSeenAt: tsCreatedAt(),
  },
  (t) => [
    unique("ts_topic_documents_topic_ref_uq").on(t.topicId, t.refNo),
    unique("ts_topic_documents_topic_doc_uq").on(t.topicId, t.documentId),
  ],
);

export const tsTopicSeenUrls = sqliteTable(
  "ts_topic_seen_urls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    canonicalUrl: text("canonical_url").notNull(),
    firstSeenAt: tsCreatedAt(),
  },
  (t) => [
    unique("ts_topic_seen_urls_topic_url_uq").on(t.topicId, t.canonicalUrl),
  ],
);

export const tsScans = sqliteTable(
  "ts_scans",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    trigger: text("trigger", {
      enum: ["manual", "schedule", "broaden"],
    }).notNull(),
    requestedBy: text("requested_by").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status", {
      enum: [
        "queued",
        "running",
        "done",
        "partial",
        "failed",
        "insufficient_data",
      ],
    })
      .notNull()
      .default("queued"),
    progress: text("progress", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    counts: text("counts", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    error: text("error"),
    createdAt: tsCreatedAt(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("ts_scans_topic_status_idx").on(t.topicId, t.status),
    index("ts_scans_requested_created_idx").on(t.requestedBy, t.createdAt),
  ],
);

export const tsScanDocuments = sqliteTable(
  "ts_scan_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scanId: integer("scan_id")
      .notNull()
      .references(() => tsScans.id, { onDelete: "cascade" }),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "restrict" }),
    relevance: integer("relevance").notNull().default(0),
    readFull: integer("read_full", { mode: "boolean" })
      .notNull()
      .default(false),
    contentHash: text("content_hash").notNull(),
    changeKind: text("change_kind").notNull().default("new"),
    dateVerified: integer("date_verified", { mode: "boolean" })
      .notNull()
      .default(false),
    snapshotId: integer("snapshot_id").references(
      () => tsDocumentSnapshots.id,
      { onDelete: "restrict" },
    ),
  },
  (t) => [
    unique("ts_scan_documents_scan_doc_uq").on(t.scanId, t.documentId),
    index("ts_scan_documents_snapshot_idx").on(t.snapshotId),
  ],
);

export const tsSummaries = sqliteTable(
  "ts_summaries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scanId: integer("scan_id")
      .notNull()
      .references(() => tsScans.id, { onDelete: "cascade" }),
    format: text("format", {
      enum: ["key_points", "timeline", "viewpoints", "article"],
    }).notNull(),
    content: text("content", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    verifyReport: text("verify_report", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    model: text("model").notNull(),
    createdBy: text("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    searchNorm: text("search_norm").notNull().default(""),
    createdAt: tsCreatedAt(),
  },
  (t) => [unique("ts_summaries_scan_format_uq").on(t.scanId, t.format)],
);

export const tsExtractions = sqliteTable(
  "ts_extractions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    contentHash: text("content_hash").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    claims: text("claims", { mode: "json" })
      .$type<Record<string, unknown>[]>()
      .notNull(),
  },
  (t) => [
    unique("ts_extractions_cache_uq").on(
      t.contentHash,
      t.promptVersion,
      t.model,
    ),
  ],
);

export const tsExtractionAttempts = sqliteTable(
  "ts_extraction_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    contentHash: text("content_hash").notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    updatedAt: tsUpdatedAt(),
  },
  (t) => [
    unique("ts_extraction_attempts_uq").on(
      t.contentHash,
      t.promptVersion,
      t.model,
    ),
  ],
);

export const tsUsage = sqliteTable(
  "ts_usage",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind", { enum: ["llm", "source"] }).notNull(),
    provider: text("provider").notNull(),
    model: text("model"),
    step: text("step").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    costUsd: real("cost_usd").notNull().default(0),
    userId: text("user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    topicId: integer("topic_id"),
    scanId: integer("scan_id"),
    relatedWatchId: integer("related_watch_id"),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    index("ts_usage_created_idx").on(t.createdAt),
    index("ts_usage_scan_idx").on(t.scanId),
  ],
);

export const tsModelPrices = sqliteTable("ts_model_prices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  model: text("model").notNull().unique(),
  inputUsdPer1m: real("input_usd_per_1m").notNull().default(0),
  outputUsdPer1m: real("output_usd_per_1m").notNull().default(0),
  cachedInputUsdPer1m: real("cached_input_usd_per_1m"),
  updatedAt: tsUpdatedAt(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

export const tsSourcePrices = sqliteTable("ts_source_prices", {
  source: text("source").primaryKey(),
  unitCostUsd: real("unit_cost_usd").notNull().default(0),
  updatedAt: tsUpdatedAt(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

export const tsRateLimits = sqliteTable(
  "ts_rate_limits",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    bucket: integer("bucket").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.action, t.bucket] }),
    index("ts_rate_limits_bucket_idx").on(t.bucket),
  ],
);

export const tsAppSettings = sqliteTable("ts_app_settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }).$type<unknown>().notNull(),
  updatedAt: tsUpdatedAt(),
  updatedBy: text("updated_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

export const tsSourceConfigs = sqliteTable("ts_source_configs", {
  name: text("name").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  config: text("config", { mode: "json" })
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  updatedAt: tsUpdatedAt(),
});

export const tsDomainBlocks = sqliteTable("ts_domain_blocks", {
  domain: text("domain").primaryKey(),
  createdAt: tsCreatedAt(),
});

export const tsYoutubeChannels = sqliteTable("ts_youtube_channels", {
  channelId: text("channel_id").primaryKey(),
  title: text("title").notNull(),
  createdAt: tsCreatedAt(),
});

export const tsUserQuotas = sqliteTable("ts_user_quotas", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  maxWatched: integer("max_watched").notNull().default(30),
  manualPerDay: integer("manual_per_day").notNull().default(30),
  minFrequencyHours: integer("min_frequency_hours").notNull().default(1),
});

export const tsInputArchives = sqliteTable(
  "ts_input_archives",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => tsTopics.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    inputUrl: text("input_url").notNull(),
    url: text("url").notNull(),
    platform: text("platform"),
    kind: text("kind").notNull(),
    status: text("status", {
      enum: ["pending", "done", "partial", "failed"],
    })
      .notNull()
      .default("pending"),
    error: text("error"),
    title: text("title"),
    author: text("author"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    text: text("text").notNull().default(""),
    attempts: integer("attempts").notNull().default(0),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    unique("ts_input_archives_topic_pos_uq").on(t.topicId, t.position),
    index("ts_input_archives_topic_idx").on(t.topicId),
  ],
);

export const tsSavedSources = sqliteTable(
  "ts_saved_sources",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "restrict" }),
    snapshotId: integer("snapshot_id")
      .notNull()
      .references(() => tsDocumentSnapshots.id, { onDelete: "restrict" }),
    sharedTopicId: integer("shared_topic_id").references(() => tsTopics.id, {
      onDelete: "set null",
    }),
    note: text("note").notNull().default(""),
    visibility: text("visibility", { enum: ["private", "community"] })
      .notNull()
      .default("private"),
    communityHiddenAt: integer("community_hidden_at", { mode: "timestamp_ms" }),
    communityHiddenBy: text("community_hidden_by").references(() => users.id, {
      onDelete: "set null",
    }),
    communityHiddenReason: text("community_hidden_reason"),
    origin: text("origin", { enum: ["topic", "related", "bookmark"] }),
    originId: integer("origin_id"),
    createdAt: tsCreatedAt(),
    updatedAt: tsUpdatedAt(),
    deletedAt: integer("deleted_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("ts_saved_sources_visibility_idx").on(
      t.visibility,
      t.communityHiddenAt,
      t.createdAt,
    ),
    uniqueIndex("ts_saved_sources_owner_doc_active_uq")
      .on(t.ownerId, t.documentId)
      .where(sql`${t.deletedAt} is null`),
    index("ts_saved_sources_owner_deleted_idx").on(t.ownerId, t.deletedAt),
    index("ts_saved_sources_shared_topic_idx").on(t.sharedTopicId),
  ],
);

export const tsAnnotations = sqliteTable(
  "ts_annotations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    savedSourceId: integer("saved_source_id").references(
      () => tsSavedSources.id,
      { onDelete: "cascade" },
    ),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "restrict" }),
    snapshotId: integer("snapshot_id")
      .notNull()
      .references(() => tsDocumentSnapshots.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: ["note", "highlight"] }).notNull(),
    body: text("body").notNull().default(""),
    quote: text("quote"),
    charStart: integer("char_start"),
    charEnd: integer("char_end"),
    searchNorm: text("search_norm").notNull().default(""),
    createdAt: tsCreatedAt(),
    updatedAt: tsUpdatedAt(),
  },
  (t) => [
    index("ts_annotations_owner_doc_idx").on(t.ownerId, t.documentId),
    index("ts_annotations_saved_source_idx").on(t.savedSourceId),
  ],
);

export const tsNotifications = sqliteTable(
  "ts_notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topicId: integer("topic_id").references(() => tsTopics.id, {
      onDelete: "cascade",
    }),
    scanId: integer("scan_id").references(() => tsScans.id, {
      onDelete: "set null",
    }),
    kind: text("kind", {
      enum: [
        "scan_done",
        "scan_partial",
        "scan_failed",
        "new_points",
        "budget_alert",
      ],
    }).notNull(),
    payload: text("payload", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    dedupeKey: text("dedupe_key"),
    readAt: integer("read_at", { mode: "timestamp_ms" }),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    uniqueIndex("ts_notifications_user_dedupe_uq")
      .on(t.userId, t.dedupeKey)
      .where(sql`${t.dedupeKey} is not null`),
    index("ts_notifications_user_read_created_idx").on(
      t.userId,
      t.readAt,
      t.createdAt,
    ),
  ],
);

export const tsRelatedWatches = sqliteTable(
  "ts_related_watches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subjectKind: text("subject_kind", {
      enum: ["topic", "saved_source", "bookmark"],
    }).notNull(),
    subjectId: text("subject_id").notNull(),
    topicId: integer("topic_id").references(() => tsTopics.id, {
      onDelete: "cascade",
    }),
    savedSourceId: integer("saved_source_id").references(
      () => tsSavedSources.id,
      { onDelete: "cascade" },
    ),
    bookmarkId: text("bookmark_id").references(() => bookmarks.id, {
      onDelete: "cascade",
    }),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
    frequencyHours: integer("frequency_hours").notNull().default(24),
    lookbackDays: integer("lookback_days").notNull().default(7),
    seedJson: text("seed_json", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    seedUpdatedAt: integer("seed_updated_at", { mode: "timestamp_ms" }),
    nextRunAt: integer("next_run_at", { mode: "timestamp_ms" }),
    lastRunAt: integer("last_run_at", { mode: "timestamp_ms" }),
    lastStatus: text("last_status"),
    lastError: text("last_error"),
    createdAt: tsCreatedAt(),
    updatedAt: tsUpdatedAt(),
  },
  (t) => [
    unique("ts_related_watches_subject_uq").on(
      t.ownerId,
      t.subjectKind,
      t.subjectId,
    ),
    index("ts_related_watches_due_idx").on(t.enabled, t.nextRunAt),
    index("ts_related_watches_topic_idx").on(t.topicId),
    index("ts_related_watches_saved_idx").on(t.savedSourceId),
    index("ts_related_watches_bookmark_idx").on(t.bookmarkId),
  ],
);

export const tsRelatedRuns = sqliteTable(
  "ts_related_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    watchId: integer("watch_id")
      .notNull()
      .references(() => tsRelatedWatches.id, { onDelete: "cascade" }),
    trigger: text("trigger", {
      enum: ["manual", "schedule", "create"],
    }).notNull(),
    requestedBy: text("requested_by").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status", {
      enum: [
        "queued",
        "running",
        "done",
        "partial",
        "failed",
        "budget_blocked",
        "empty",
      ],
    })
      .notNull()
      .default("queued"),
    queryPlan: text("query_plan", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    counts: text("counts", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    error: text("error"),
    createdAt: tsCreatedAt(),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("ts_related_runs_watch_created_idx").on(t.watchId, t.createdAt),
    index("ts_related_runs_requested_created_idx").on(
      t.requestedBy,
      t.createdAt,
    ),
  ],
);

export const tsRelatedItems = sqliteTable(
  "ts_related_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    watchId: integer("watch_id")
      .notNull()
      .references(() => tsRelatedWatches.id, { onDelete: "cascade" }),
    runId: integer("run_id").references(() => tsRelatedRuns.id, {
      onDelete: "set null",
    }),
    documentId: integer("document_id")
      .notNull()
      .references(() => tsDocuments.id, { onDelete: "restrict" }),
    snapshotId: integer("snapshot_id")
      .notNull()
      .references(() => tsDocumentSnapshots.id, { onDelete: "restrict" }),
    canonicalUrl: text("canonical_url").notNull(),
    title: text("title").notNull(),
    domain: text("domain").notNull(),
    source: text("source").notNull(),
    author: text("author"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    relevance: integer("relevance").notNull().default(0),
    reason: text("reason").notNull(),
    evidenceQuote: text("evidence_quote"),
    matchedOn: text("matched_on", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    contentHash: text("content_hash").notNull(),
    refNo: integer("ref_no").notNull(),
    status: text("status", { enum: ["new", "saved", "dismissed"] })
      .notNull()
      .default("new"),
    savedSourceId: integer("saved_source_id").references(
      () => tsSavedSources.id,
      { onDelete: "set null" },
    ),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).$defaultFn(
      () => new Date(),
    ),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    unique("ts_related_items_watch_url_uq").on(t.watchId, t.canonicalUrl),
    unique("ts_related_items_watch_hash_uq").on(t.watchId, t.contentHash),
    unique("ts_related_items_watch_ref_uq").on(t.watchId, t.refNo),
    index("ts_related_items_watch_status_idx").on(
      t.watchId,
      t.status,
      t.createdAt,
    ),
    index("ts_related_items_run_idx").on(t.runId),
  ],
);

export const tsRelatedSeenUrls = sqliteTable(
  "ts_related_seen_urls",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    watchId: integer("watch_id")
      .notNull()
      .references(() => tsRelatedWatches.id, { onDelete: "cascade" }),
    canonicalUrl: text("canonical_url").notNull(),
    contentHash: text("content_hash"),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).$defaultFn(
      () => new Date(),
    ),
  },
  (t) => [
    unique("ts_related_seen_urls_watch_url_uq").on(t.watchId, t.canonicalUrl),
    index("ts_related_seen_urls_watch_hash_idx").on(t.watchId, t.contentHash),
  ],
);

export const tsAuditLogs = sqliteTable(
  "ts_audit_logs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    actorUserId: text("actor_user_id"),
    action: text("action").notNull(),
    resourceType: text("resource_type").notNull(),
    resourceId: text("resource_id"),
    metadata: text("metadata", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    requestId: text("request_id"),
    createdAt: tsCreatedAt(),
  },
  (t) => [index("ts_audit_logs_created_idx").on(t.createdAt)],
);

export const tsAnalyticsEvents = sqliteTable(
  "ts_analytics_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id"),
    event: text("event").notNull(),
    props: text("props", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: tsCreatedAt(),
  },
  (t) => [
    index("ts_analytics_events_event_created_idx").on(t.event, t.createdAt),
    index("ts_analytics_events_created_idx").on(t.createdAt),
    index("ts_analytics_events_user_created_idx").on(t.userId, t.createdAt),
  ],
);

// Relations

export const userRelations = relations(users, ({ many, one }) => ({
  tags: many(bookmarkTags),
  bookmarks: many(bookmarks),
  webhooks: many(webhooksTable),
  rules: many(ruleEngineRulesTable),
  chatSessions: many(chatSessions),
  invites: many(invites),
  subscription: one(subscriptions),
  inAppSubscription: one(inAppSubscriptions),
  importSessions: many(importSessions),
  listCollaborations: many(listCollaborators),
  backups: many(backupsTable),
  listInvitations: many(listInvitations),
}));

export const bookmarkRelations = relations(bookmarks, ({ many, one }) => ({
  user: one(users, {
    fields: [bookmarks.userId],
    references: [users.id],
  }),
  link: one(bookmarkLinks, {
    fields: [bookmarks.id],
    references: [bookmarkLinks.id],
  }),
  text: one(bookmarkTexts, {
    fields: [bookmarks.id],
    references: [bookmarkTexts.id],
  }),
  asset: one(bookmarkAssets, {
    fields: [bookmarks.id],
    references: [bookmarkAssets.id],
  }),
  tagsOnBookmarks: many(tagsOnBookmarks),
  bookmarksInLists: many(bookmarksInLists),
  assets: many(assets),
  rssFeeds: many(rssFeedImportsTable),
  importSessionBookmarks: many(importSessionBookmarks),
}));

export const assetRelations = relations(assets, ({ one }) => ({
  bookmark: one(bookmarks, {
    fields: [assets.bookmarkId],
    references: [bookmarks.id],
  }),
}));

export const bookmarkTagsRelations = relations(
  bookmarkTags,
  ({ many, one }) => ({
    user: one(users, {
      fields: [bookmarkTags.userId],
      references: [users.id],
    }),
    tagsOnBookmarks: many(tagsOnBookmarks),
  }),
);

export const tagsOnBookmarksRelations = relations(
  tagsOnBookmarks,
  ({ one }) => ({
    tag: one(bookmarkTags, {
      fields: [tagsOnBookmarks.tagId],
      references: [bookmarkTags.id],
    }),
    bookmark: one(bookmarks, {
      fields: [tagsOnBookmarks.bookmarkId],
      references: [bookmarks.id],
    }),
  }),
);

export const apiKeyRelations = relations(apiKeys, ({ one }) => ({
  user: one(users, {
    fields: [apiKeys.userId],
    references: [users.id],
  }),
}));

export const bookmarkListsRelations = relations(
  bookmarkLists,
  ({ one, many }) => ({
    bookmarksInLists: many(bookmarksInLists),
    collaborators: many(listCollaborators),
    invitations: many(listInvitations),
    user: one(users, {
      fields: [bookmarkLists.userId],
      references: [users.id],
    }),
    parent: one(bookmarkLists, {
      fields: [bookmarkLists.parentId],
      references: [bookmarkLists.id],
    }),
  }),
);

export const bookmarksInListsRelations = relations(
  bookmarksInLists,
  ({ one }) => ({
    bookmark: one(bookmarks, {
      fields: [bookmarksInLists.bookmarkId],
      references: [bookmarks.id],
    }),
    list: one(bookmarkLists, {
      fields: [bookmarksInLists.listId],
      references: [bookmarkLists.id],
    }),
  }),
);

export const listCollaboratorsRelations = relations(
  listCollaborators,
  ({ one }) => ({
    list: one(bookmarkLists, {
      fields: [listCollaborators.listId],
      references: [bookmarkLists.id],
    }),
    user: one(users, {
      fields: [listCollaborators.userId],
      references: [users.id],
    }),
    addedByUser: one(users, {
      fields: [listCollaborators.addedBy],
      references: [users.id],
    }),
  }),
);

export const listInvitationsRelations = relations(
  listInvitations,
  ({ one }) => ({
    list: one(bookmarkLists, {
      fields: [listInvitations.listId],
      references: [bookmarkLists.id],
    }),
    user: one(users, {
      fields: [listInvitations.userId],
      references: [users.id],
    }),
    invitedByUser: one(users, {
      fields: [listInvitations.invitedBy],
      references: [users.id],
    }),
  }),
);

export const webhooksRelations = relations(webhooksTable, ({ one }) => ({
  user: one(users, {
    fields: [webhooksTable.userId],
    references: [users.id],
  }),
}));

export const ruleEngineRulesRelations = relations(
  ruleEngineRulesTable,
  ({ one, many }) => ({
    user: one(users, {
      fields: [ruleEngineRulesTable.userId],
      references: [users.id],
    }),
    actions: many(ruleEngineActionsTable),
  }),
);

export const ruleEngineActionsTableRelations = relations(
  ruleEngineActionsTable,
  ({ one }) => ({
    rule: one(ruleEngineRulesTable, {
      fields: [ruleEngineActionsTable.ruleId],
      references: [ruleEngineRulesTable.id],
    }),
  }),
);

export const rssFeedImportsTableRelations = relations(
  rssFeedImportsTable,
  ({ one }) => ({
    rssFeed: one(rssFeedsTable, {
      fields: [rssFeedImportsTable.rssFeedId],
      references: [rssFeedsTable.id],
    }),
    bookmark: one(bookmarks, {
      fields: [rssFeedImportsTable.bookmarkId],
      references: [bookmarks.id],
    }),
  }),
);

export const invitesRelations = relations(invites, ({ one }) => ({
  invitedBy: one(users, {
    fields: [invites.invitedBy],
    references: [users.id],
  }),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, {
    fields: [subscriptions.userId],
    references: [users.id],
  }),
}));

export const inAppSubscriptionsRelations = relations(
  inAppSubscriptions,
  ({ one }) => ({
    user: one(users, {
      fields: [inAppSubscriptions.userId],
      references: [users.id],
    }),
  }),
);

export const chatSessionsRelations = relations(
  chatSessions,
  ({ one, many }) => ({
    user: one(users, {
      fields: [chatSessions.userId],
      references: [users.id],
    }),
    messages: many(chatMessages),
  }),
);

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  chat: one(chatSessions, {
    fields: [chatMessages.chatId],
    references: [chatSessions.id],
  }),
}));

export const importSessionsRelations = relations(
  importSessions,
  ({ one, many }) => ({
    user: one(users, {
      fields: [importSessions.userId],
      references: [users.id],
    }),
    bookmarks: many(importSessionBookmarks),
  }),
);

export const importSessionBookmarksRelations = relations(
  importSessionBookmarks,
  ({ one }) => ({
    importSession: one(importSessions, {
      fields: [importSessionBookmarks.importSessionId],
      references: [importSessions.id],
    }),
    bookmark: one(bookmarks, {
      fields: [importSessionBookmarks.bookmarkId],
      references: [bookmarks.id],
    }),
  }),
);

export const backupsRelations = relations(backupsTable, ({ one }) => ({
  user: one(users, {
    fields: [backupsTable.userId],
    references: [users.id],
  }),
  asset: one(assets, {
    fields: [backupsTable.assetId],
    references: [assets.id],
  }),
}));

export const userReadingProgressRelations = relations(
  userReadingProgress,
  ({ one }) => ({
    bookmark: one(bookmarks, {
      fields: [userReadingProgress.bookmarkId],
      references: [bookmarks.id],
    }),
    user: one(users, {
      fields: [userReadingProgress.userId],
      references: [users.id],
    }),
  }),
);
