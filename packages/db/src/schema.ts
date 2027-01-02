import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  inet,
  integer,
  smallint,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** Raw bytes column (token hashes, encrypted secrets) — drizzle-orm has no built-in `bytea`.
 * Typed as Uint8Array, not Buffer: apps/api's services are shared with worker.ts (Cloudflare
 * Workers, no Node Buffer global) — Buffer is a subtype of Uint8Array, so a caller that does
 * have Buffer (Node) can still pass one. */
const bytea = customType<{ data: Uint8Array }>({
  dataType() {
    return 'bytea';
  },
});

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email').notNull().unique(),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    passwordHash: text('password_hash'),
    defaultCurrency: text('default_currency').notNull(),
    theme: text('theme').notNull().default('system'),
    accent: text('accent').notNull().default('signal-green'),
    motionPreset: text('motion_preset').notNull().default('particles'),
    motionColour: text('motion_colour').notNull().default('#7fd1a8'),
    panelsTranslucent: boolean('panels_translucent').notNull().default(true),
    motionPaused: boolean('motion_paused').notNull().default(false),
    // Glass panel opacity, 0-100 (migration 0019 CHECK); 100 is the glass as designed.
    panelOpacity: smallint('panel_opacity').notNull().default(100),
    // Free colours (ADR-0008): lowercase #rrggbb, NULL = the default.
    accentCustom: text('accent_custom'),
    groundTint: text('ground_tint'),
    navColour: text('nav_colour'),
    // Page font preset (FONT_IDS); words and figures both use it.
    font: text('font').notNull().default('system'),
    // Dashboard look (migration 0031 CHECKs); the defaults are what Desk looked like before it.
    design: text('design').notNull().default('glassy'),
    corners: text('corners').notNull().default('own'),
    spacing: text('spacing').notNull().default('comfortable'),
    timeZone: text('time_zone').notNull().default('UTC'),
    temperatureUnit: text('temperature_unit').notNull().default('C'),
    // Stocks tab period (migration 0022 CHECK): 1W, 1M, 6M or 1Y.
    stocksPeriod: text('stocks_period').notNull().default('1M'),
    // News tab topics (NEWS_TOPIC_IDS), in the fixed order; empty means none chosen.
    newsTopics: text('news_topics').array().notNull().default(['money', 'business', 'world']),
    // Stories shown per topic, 1-10 (migration 0025 CHECK).
    newsPerTopic: smallint('news_per_topic').notNull().default(3),
    onboardingCompletedAt: timestamp('onboarding_completed_at', { withTimezone: true }),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Housekeeping sweeps (migration 0016): idle purge, unverified-account sweep.
    index('users_last_active_at_idx').on(t.lastActiveAt),
    index('users_unverified_created_at_idx')
      .on(t.createdAt)
      .where(sql`email_verified_at IS NULL`),
    check('users_stocks_period_check', sql`${t.stocksPeriod} IN ('1W', '1M', '6M', '1Y')`),
    check('users_news_per_topic_check', sql`${t.newsPerTopic} BETWEEN 1 AND 10`),
  ],
);

export const oauthAccounts = pgTable(
  'oauth_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerSubject: text('provider_subject').notNull(),
    emailAtLink: text('email_at_link').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('oauth_accounts_user_id_idx').on(t.userId),
    uniqueIndex('oauth_accounts_provider_subject_unique').on(t.provider, t.providerSubject),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    userAgent: text('user_agent'),
    ip: inet('ip'),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('sessions_user_id_expires_at_idx').on(t.userId, t.expiresAt)],
);

export const emailTokens = pgTable(
  'email_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('email_tokens_user_id_idx').on(t.userId)],
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    key: text('key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.key, t.windowStart] }),
    index('rate_limits_window_start_idx').on(t.windowStart),
  ],
);

export const fxRates = pgTable(
  'fx_rates',
  {
    rateDate: date('rate_date').notNull(),
    base: text('base').notNull(),
    quote: text('quote').notNull(),
    rate: numeric('rate', { precision: 20, scale: 10 }).notNull(),
    source: text('source').notNull(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.rateDate, t.base, t.quote] }),
    // Lookups are by pair, newest date first; the PK leads with the date.
    index('fx_rates_base_quote_rate_date_idx').on(t.base, t.quote, t.rateDate),
  ],
);

export const jobs = pgTable(
  'jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    payload: jsonb('payload').notNull(),
    status: text('status').notNull().default('queued'),
    runAfter: timestamp('run_after', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    progressDone: integer('progress_done').notNull().default(0),
    progressTotal: integer('progress_total'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
  },
  (t) => [
    index('jobs_status_run_after_idx').on(t.status, t.runAfter),
    // cancelForUser() (jobs/runner.ts) and DELETE /me both query/update by user_id — unindexed.
    index('jobs_user_id_idx').on(t.userId),
    index('jobs_name_status_idx').on(t.name, t.status),
  ],
);

export const flags = pgTable('flags', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
  defaultOn: boolean('default_on').notNull().default(false),
  // Value rows (e.g. widgets.weather_paused_until) carry data here; resolveAllFlags skips them.
  value: jsonb('value'),
});

export const userFlags = pgTable(
  'user_flags',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    key: text('key')
      .notNull()
      .references(() => flags.key, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index('user_flags_user_id_idx').on(t.userId)],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Deliberately NOT cascaded: data-model.md requires audit rows to survive account
    // deletion, pseudonymised (see DELETE /me in routes/me.ts, which nulls this column and
    // records a one-way hash in `details` before the user row is deleted).
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    subject: text('subject').notNull(),
    details: jsonb('details'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_user_id_idx').on(t.userId),
    index('audit_log_created_at_idx').on(t.createdAt),
  ],
);

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    colour: text('colour').notNull(),
    defaultKind: text('default_kind'),
    budgetMinor: bigint('budget_minor', { mode: 'number' }),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('categories_user_id_idx').on(t.userId),
    uniqueIndex('categories_user_id_name_unique').on(t.userId, t.name),
  ],
);

export const importProfiles = pgTable(
  'import_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mapping: jsonb('mapping').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('import_profiles_user_id_idx').on(t.userId),
    uniqueIndex('import_profiles_user_id_name_unique').on(t.userId, t.name),
  ],
);

export const importBatches = pgTable(
  'import_batches',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id').references(() => importProfiles.id, { onDelete: 'set null' }),
    fileName: text('file_name').notNull(),
    rowCount: integer('row_count').notNull(),
    status: text('status').notNull().default('previewing'),
    createdExpenses: integer('created_expenses').notNull().default(0),
    duplicates: integer('duplicates').notNull().default(0),
    errors: integer('errors').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('import_batches_user_id_idx').on(t.userId)],
);

export const importRows = pgTable(
  'import_rows',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    batchId: uuid('batch_id')
      .notNull()
      .references(() => importBatches.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rowNumber: integer('row_number').notNull(),
    raw: jsonb('raw').notNull(),
    parsed: jsonb('parsed'),
    fingerprint: text('fingerprint'),
    externalId: text('external_id'),
    status: text('status').notNull(),
    error: text('error'),
    expenseId: uuid('expense_id'),
  },
  (t) => [
    index('import_rows_batch_id_idx').on(t.batchId),
    index('import_rows_user_id_fingerprint_idx').on(t.userId, t.fingerprint),
  ],
);

export const expenses = pgTable(
  'expenses',
  {
    // Client-generated UUID v7; no defaultRandom so an insert without an id fails loudly.
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id').references(() => categories.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    expenseDate: date('expense_date').notNull(),
    paidWith: text('paid_with').notNull(),
    kind: text('kind').notNull(),
    notes: text('notes'),
    amountOriginal: bigint('amount_original', { mode: 'number' }).notNull(),
    currencyOriginal: text('currency_original').notNull(),
    rateToDefault: numeric('rate_to_default', { precision: 20, scale: 10 }),
    rateDate: date('rate_date'),
    rateSource: text('rate_source'),
    amountDefault: bigint('amount_default', { mode: 'number' }),
    rateOverridden: boolean('rate_overridden').notNull().default(false),
    addedVia: text('added_via').notNull(),
    importBatchId: uuid('import_batch_id'),
    notionPageId: text('notion_page_id'),
    notionLastEditedAt: timestamp('notion_last_edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('expenses_user_id_expense_date_idx').on(t.userId, t.expenseDate),
    index('expenses_user_id_deleted_at_idx').on(t.userId, t.deletedAt),
    index('expenses_user_id_category_id_idx').on(t.userId, t.categoryId),
    // List paging and the currency re-derive sort by id within a user.
    index('expenses_user_id_id_idx').on(t.userId, t.id),
    uniqueIndex('expenses_user_id_notion_page_id_unique')
      .on(t.userId, t.notionPageId)
      .where(sql`notion_page_id IS NOT NULL`),
    // Zero is never valid (a negative amount is — see contracts/capture.ts's refund case), and
    // these two are app-level enums (packages/contracts/src/expenses.ts) with nothing at the DB
    // level stopping a bad direct insert (e.g. a manual fixup query) from writing garbage.
    check('expenses_amount_original_nonzero', sql`${t.amountOriginal} <> 0`),
    check(
      'expenses_paid_with_check',
      sql`${t.paidWith} IN ('card','cash','bank_transfer','other')`,
    ),
    check('expenses_kind_check', sql`${t.kind} IN ('fixed','variable','one_off')`),
  ],
);

// T086: Phase 3 capture (data-model.md "Phase 3: Notion and capture").
export const captureTokens = pgTable(
  'capture_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: bytea('token_hash').notNull().unique(),
    label: text('label').notNull().default('generic'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('capture_tokens_user_id_idx').on(t.userId)],
);

export const captureReceipts = pgTable(
  'capture_receipts',
  {
    tokenId: uuid('token_id')
      .notNull()
      .references(() => captureTokens.id, { onDelete: 'cascade' }),
    receiptKey: text('receipt_key').notNull(),
    expenseId: uuid('expense_id').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.tokenId, t.receiptKey] })],
);

export const captureCategoryMap = pgTable(
  'capture_category_map',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.label] })],
);

// T077: Phase 3 Notion sync (data-model.md "Phase 3: Notion and capture").
export const notionConnections = pgTable(
  'notion_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').notNull(),
    workspaceName: text('workspace_name').notNull(),
    botId: text('bot_id').notNull(),
    accessTokenEnc: bytea('access_token_enc').notNull(),
    refreshTokenEnc: bytea('refresh_token_enc'),
    databaseId: text('database_id'),
    dataSourceId: text('data_source_id'),
    direction: text('direction').notNull(),
    status: text('status').notNull().default('connected'),
    lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
    lastError: text('last_error'),
    cursor: timestamp('cursor', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('notion_connections_user_id_idx').on(t.userId)],
);

export const expenseVersions = pgTable(
  'expense_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    expenseId: uuid('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('expense_versions_expense_id_created_at_idx').on(t.expenseId, t.createdAt),
    index('expense_versions_created_at_idx').on(t.createdAt),
    index('expense_versions_user_id_idx').on(t.userId),
  ],
);

// T112: beta feedback widget submissions. user_id is nullable — anonymous visitors can submit.
// user_agent (and any future identifying metadata) is only populated when contactOk is true
// (consent-gated per data-model.md/POST /feedback design notes).
export const feedback = pgTable(
  'feedback',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    page: text('page').notNull(),
    message: text('message').notNull(),
    contactOk: boolean('contact_ok').notNull().default(false),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('feedback_created_at_idx').on(t.createdAt)],
);

// T011: Mail and calendar panels (Phase 2, Slice A).
export const connectedAccounts = pgTable(
  'connected_accounts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    address: text('address').notNull(),
    label: text('label').notNull(),
    colour: text('colour'),
    capabilities: text('capabilities')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    grantedScopes: text('granted_scopes')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    credentialEnc: bytea('credential_enc').notNull(),
    status: text('status').notNull(),
    pausedAt: timestamp('paused_at', { withTimezone: true }),
    lastRefreshAt: timestamp('last_refresh_at', { withTimezone: true }),
    lastError: text('last_error'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    nextRefreshAt: timestamp('next_refresh_at', { withTimezone: true }).notNull(),
    mailCursor: text('mail_cursor'),
    unreadTotal: integer('unread_total'),
    cachePurgedAt: timestamp('cache_purged_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('connected_accounts_user_id_idx').on(t.userId),
    uniqueIndex('connected_accounts_user_id_provider_address_unique').on(
      t.userId,
      t.provider,
      t.address,
    ),
    index('connected_accounts_next_refresh_at_idx').on(t.nextRefreshAt),
  ],
);

export const accountCalendars = pgTable(
  'account_calendars',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => connectedAccounts.id, { onDelete: 'cascade' }),
    providerCalendarId: text('provider_calendar_id').notNull(),
    name: text('name').notNull(),
    isPrimary: boolean('is_primary').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    colour: text('colour'),
    cursor: text('cursor'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('account_calendars_user_id_idx').on(t.userId),
    uniqueIndex('account_calendars_account_id_provider_calendar_id_unique').on(
      t.accountId,
      t.providerCalendarId,
    ),
  ],
);

export const cachedEvents = pgTable(
  'cached_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => connectedAccounts.id, { onDelete: 'cascade' }),
    calendarId: uuid('calendar_id')
      .notNull()
      .references(() => accountCalendars.id, { onDelete: 'cascade' }),
    providerEventId: text('provider_event_id').notNull(),
    title: text('title').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    allDay: boolean('all_day').notNull(),
    timeZone: text('time_zone'),
    location: text('location'),
    tentative: boolean('tentative').notNull().default(false),
    link: text('link'),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cached_events_user_id_idx').on(t.userId),
    uniqueIndex('cached_events_calendar_id_provider_event_id_unique').on(
      t.calendarId,
      t.providerEventId,
    ),
    index('cached_events_user_id_starts_at_idx').on(t.userId, t.startsAt),
    index('cached_events_account_id_starts_at_idx').on(t.accountId, t.startsAt),
  ],
);

export const cachedMessages = pgTable(
  'cached_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => connectedAccounts.id, { onDelete: 'cascade' }),
    providerMessageId: text('provider_message_id').notNull(),
    fromName: text('from_name'),
    fromAddress: text('from_address').notNull(),
    subject: text('subject').notNull(),
    preview: text('preview').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    unread: boolean('unread').notNull(),
    link: text('link'),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cached_messages_user_id_idx').on(t.userId),
    uniqueIndex('cached_messages_account_id_provider_message_id_unique').on(
      t.accountId,
      t.providerMessageId,
    ),
    index('cached_messages_user_id_received_at_idx').on(t.userId, t.receivedAt),
  ],
);

export const places = pgTable(
  'places',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    admin1: text('admin1'),
    country: text('country').notNull(),
    timeZone: text('time_zone').notNull(),
    lat: numeric('lat', { precision: 5, scale: 2 }).notNull(),
    lon: numeric('lon', { precision: 5, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('places_user_id_lat_lon_unique').on(t.userId, t.lat, t.lon)],
);

export const widgets = pgTable(
  'widgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    position: integer('position').notNull(),
    // Set = starred on Month, and Month's order. Also UNIQUE per user, DEFERRABLE (0026).
    monthPosition: integer('month_position'),
    settings: jsonb('settings').notNull().default({}),
    placeId: uuid('place_id').references(() => places.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // UNIQUE (user_id, position) is DEFERRABLE INITIALLY DEFERRED so a reorder is one transaction;
  // drizzle can't express that, so it is hand-edited into the migration (0010_widgets.sql).
  // It also serves as the index starting on user_id.
  (t) => [index('widgets_user_id_position_idx').on(t.userId, t.position)],
);

export const stockListings = pgTable(
  'stock_listings',
  {
    id: text('id').primaryKey(),
    ticker: text('ticker').notNull(),
    exchange: text('exchange').notNull(),
    name: text('name').notNull(),
    unit: text('unit').notNull(),
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
    goneAt: timestamp('gone_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('stock_listings_exchange_check', sql`${t.exchange} IN ('US', 'LSE')`),
    check('stock_listings_unit_check', sql`${t.unit} IN ('USD', 'GBP', 'GBX')`),
  ],
);

export const stockCloses = pgTable(
  'stock_closes',
  {
    listingId: text('listing_id')
      .notNull()
      .references(() => stockListings.id, { onDelete: 'cascade' }),
    tradeDate: date('trade_date').notNull(),
    closeUnits: bigint('close_units', { mode: 'number' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.listingId, t.tradeDate] }),
    check('stock_closes_close_units_check', sql`${t.closeUnits} > 0`),
  ],
);

/** A person's stock list (migration 0022), in position order. */
export const stockListEntries = pgTable(
  'stock_list_entries',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    listingId: text('listing_id')
      .notNull()
      .references(() => stockListings.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.listingId] }),
    index('stock_list_entries_listing_idx').on(t.listingId),
  ],
);

export const stockSearchCache = pgTable('stock_search_cache', {
  query: text('query').primaryKey(),
  results: jsonb('results').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
});

export const weatherReadings = pgTable(
  'weather_readings',
  {
    lat: numeric('lat', { precision: 5, scale: 2 }).notNull(),
    lon: numeric('lon', { precision: 5, scale: 2 }).notNull(),
    timeZone: text('time_zone').notNull(),
    current: jsonb('current'),
    daily: jsonb('daily'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    error: text('error'),
  },
  (t) => [primaryKey({ columns: [t.lat, t.lon] })],
);

export const airReadings = pgTable(
  'air_readings',
  {
    lat: numeric('lat', { precision: 5, scale: 2 }).notNull(),
    lon: numeric('lon', { precision: 5, scale: 2 }).notNull(),
    current: jsonb('current'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    error: text('error'),
  },
  (t) => [primaryKey({ columns: [t.lat, t.lon] })],
);

export const geocodeCache = pgTable('geocode_cache', {
  query: text('query').primaryKey(),
  results: jsonb('results').notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull().defaultNow(),
});

export const widgetSourceUsage = pgTable(
  'widget_source_usage',
  {
    day: date('day').notNull(),
    source: text('source').notNull(),
    calls: integer('calls').notNull().default(0),
    failures: integer('failures').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.source] })],
);

export const widgetSourceState = pgTable('widget_source_state', {
  source: text('source').primaryKey(),
  consecutiveFailures: integer('consecutive_failures').notNull().default(0),
  lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
  lastFailureAt: timestamp('last_failure_at', { withTimezone: true }),
});
