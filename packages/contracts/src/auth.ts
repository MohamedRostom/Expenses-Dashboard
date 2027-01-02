import { z } from 'zod';
import { ACCENT_IDS } from './accent.js';
import { FONT_IDS } from './font.js';
import { CORNER_IDS, DESIGN_IDS, SPACING_IDS } from './look.js';
import { MOTION_PRESET_IDS } from './motion.js';
import { MAX_NEWS_PER_TOPIC, NewsTopic } from './news.js';

/** Shape of the `user` object returned by auth and /me endpoints. */
export const UserResponse = z.object({
  id: z.string(),
  email: z.string(),
  defaultCurrency: z.string(),
  theme: z.string(),
  accent: z.enum(ACCENT_IDS),
  motionPreset: z.enum(MOTION_PRESET_IDS),
  motionColour: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  panelsTranslucent: z.boolean(),
  motionPaused: z.boolean(),
  /** Glass panel opacity, 0 (no fill, no blur) to 100 (the glass as designed). */
  panelOpacity: z.number().int().min(0).max(100),
  /** Free colours (ADR-0008): hex, or null for the default. */
  accentCustom: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  groundTint: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  navColour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  /** Page font preset; 'system' is the default. */
  font: z.enum(FONT_IDS),
  /** Dashboard look: how screens are drawn, their corners and their spacing. */
  design: z.enum(DESIGN_IDS),
  corners: z.enum(CORNER_IDS),
  spacing: z.enum(SPACING_IDS),
  /** Topics on the News tab, in the fixed order; empty means none chosen. */
  newsTopics: z.array(NewsTopic),
  /** Stories shown under each of them. */
  newsPerTopic: z.number().int().min(1).max(MAX_NEWS_PER_TOPIC),
  timeZone: z.string(),
  onboardingCompletedAt: z.string().nullable(),
  /** False until the address is confirmed; Settings shows it and offers a resend (FR-001). */
  emailVerified: z.boolean(),
  createdAt: z.string(),
});
export type UserResponseT = z.infer<typeof UserResponse>;

export const RegisterRequest = z.object({
  email: z.string().email().toLowerCase().trim(),
  password: z.string().min(12).max(128),
  defaultCurrency: z.string().length(3),
  timeZone: z.string(),
});
export type RegisterRequestT = z.infer<typeof RegisterRequest>;

/** `password` is needed only when the link is opened in a browser that neither signed up nor is
 * signed in to the account; without it the API answers 401 and the link stays usable. */
export const VerifyRequest = z.object({
  token: z.string(),
  password: z.string().min(1).optional(),
});
export type VerifyRequestT = z.infer<typeof VerifyRequest>;
export const VerifyResponse = z.object({ user: UserResponse });
export type VerifyResponseT = z.infer<typeof VerifyResponse>;

export const LoginRequest = z.object({
  email: z.string().email().toLowerCase().trim(),
  password: z.string().min(1),
});
export type LoginRequestT = z.infer<typeof LoginRequest>;
export const LoginResponse = z.object({ user: UserResponse });
export type LoginResponseT = z.infer<typeof LoginResponse>;

export const ForgotPasswordRequest = z.object({ email: z.string().email().toLowerCase().trim() });
export type ForgotPasswordRequestT = z.infer<typeof ForgotPasswordRequest>;

export const ResetPasswordRequest = z.object({
  token: z.string(),
  password: z.string().min(12).max(128),
});
export type ResetPasswordRequestT = z.infer<typeof ResetPasswordRequest>;
