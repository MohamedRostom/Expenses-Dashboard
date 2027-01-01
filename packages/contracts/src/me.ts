import { z } from 'zod';
import { ACCENT_IDS } from './accent.js';
import { FONT_IDS } from './font.js';
import { CORNER_IDS, DESIGN_IDS, SPACING_IDS } from './look.js';
import { UserResponse as BaseUser } from './auth.js';
import { Capability, ProviderId } from './connections.js';
import { MOTION_PRESET_IDS } from './motion.js';
import { MAX_NEWS_PER_TOPIC, NewsTopic } from './news.js';
import { TemperatureUnit } from './widgets.js';

/** The `/me` user: the auth user plus the weather unit (spec 003). */
const UserResponse = BaseUser.extend({ temperatureUnit: TemperatureUnit });

export const MeResponse = z.object({ user: UserResponse });
export type MeResponseT = z.infer<typeof MeResponse>;

export const PatchMeRequest = z.object({
  theme: z.string().optional(),
  accent: z.enum(ACCENT_IDS).optional(),
  motionPreset: z.enum(MOTION_PRESET_IDS).optional(),
  /** Any case in; the API stores it lowercase (contracts/me-appearance.md). No .transform: JSON Schema can't express it. */
  motionColour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  /** Free colours (ADR-0008): hex in any case, or null to reset; stored lowercase. */
  accentCustom: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  groundTint: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  navColour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable()
    .optional(),
  font: z.enum(FONT_IDS).optional(),
  design: z.enum(DESIGN_IDS).optional(),
  corners: z.enum(CORNER_IDS).optional(),
  spacing: z.enum(SPACING_IDS).optional(),
  panelsTranslucent: z.boolean().optional(),
  motionPaused: z.boolean().optional(),
  panelOpacity: z.number().int().min(0).max(100).optional(),
  defaultCurrency: z.string().length(3).optional(),
  timeZone: z.string().optional(),
  onboardingCompletedAt: z.string().nullable().optional(),
  temperatureUnit: TemperatureUnit.optional(),
  /** Any order and repeats in; stored once each in the fixed order. */
  newsTopics: z.array(NewsTopic).max(8).optional(),
  newsPerTopic: z.number().int().min(1).max(MAX_NEWS_PER_TOPIC).optional(),
});
export type PatchMeRequestT = z.infer<typeof PatchMeRequest>;

export const PatchMeResponse = z.object({
  user: UserResponse,
  job: z.object({ id: z.string() }).optional(),
});
export type PatchMeResponseT = z.infer<typeof PatchMeResponse>;

export const ChangeEmailRequest = z.object({
  newEmail: z.string().email().toLowerCase().trim(),
  password: z.string().optional(),
});
export type ChangeEmailRequestT = z.infer<typeof ChangeEmailRequest>;

export const ConfirmEmailRequest = z.object({ token: z.string() });
export type ConfirmEmailRequestT = z.infer<typeof ConfirmEmailRequest>;
export const ConfirmEmailResponse = z.object({ user: UserResponse });
export type ConfirmEmailResponseT = z.infer<typeof ConfirmEmailResponse>;

export const DeleteMeRequest = z.object({ password: z.string().optional() });
export type DeleteMeRequestT = z.infer<typeof DeleteMeRequest>;

export const SessionSummary = z.object({
  id: z.string(),
  current: z.boolean(),
  lastSeenAt: z.string(),
  userAgent: z.string().nullable(),
});
export type SessionSummaryT = z.infer<typeof SessionSummary>;

export const SessionsResponse = z.object({ sessions: z.array(SessionSummary) });
export type SessionsResponseT = z.infer<typeof SessionsResponse>;

export const CurrencyEntry = z.object({
  code: z.string(),
  name: z.string(),
  exponent: z.number().int(),
});
export type CurrencyEntryT = z.infer<typeof CurrencyEntry>;

export const CurrenciesResponse = z.object({ currencies: z.array(CurrencyEntry) });
export type CurrenciesResponseT = z.infer<typeof CurrenciesResponse>;

/** GET /me/export's connections entry (spec 002 contracts/api.md): no credential or cached
 * items, just enough for the export to show what was connected. */
export const ExportConnectionSummary = z.object({
  provider: ProviderId,
  address: z.string(),
  label: z.string(),
  capabilities: z.array(Capability),
  status: z.enum(['connected', 'reconnect_needed', 'error', 'paused']),
});
export type ExportConnectionSummaryT = z.infer<typeof ExportConnectionSummary>;

/** GET /me/export document (data-model.md). */
export const ExportDocument = z.object({
  exportedAt: z.string(),
  user: UserResponse,
  categories: z.array(z.record(z.string(), z.unknown())),
  expenses: z.array(z.record(z.string(), z.unknown())),
  importBatches: z.array(z.record(z.string(), z.unknown())),
  notion: z.object({
    connected: z.boolean(),
    direction: z.string().nullable(),
    databaseId: z.string().nullable(),
  }),
  connections: z.array(ExportConnectionSummary),
  version: z.literal(1),
});
export type ExportDocumentT = z.infer<typeof ExportDocument>;
