import { Hono, type Context } from 'hono';
import { setCookie, deleteCookie, getCookie } from 'hono/cookie';
import type { users } from '@desk/db';
import {
  RegisterRequest,
  VerifyRequest,
  LoginRequest,
  ForgotPasswordRequest,
  ResetPasswordRequest,
  type UserResponseT,
  type AccentId,
  type FontId,
  type NewsTopicId,
  type MotionPresetId,
  type DesignId,
  type CornerId,
  type SpacingId,
} from '@desk/contracts';
import type { AppDeps, AppVariables } from '../app.js';
import { ApiError } from '../lib/api-error.js';
import { afterResponse } from '../lib/after-response.js';
import { clientIp } from '../lib/client-ip.js';
import { SESSION_COOKIE } from '../middleware/session.js';
import * as auth from '../services/auth.js';
import type { ClaimDeps } from '../services/claim-account.js';

const CSRF_COOKIE = '__Host-desk_csrf';
/** Marks the browser an account was signed up in, for services/auth.ts verify(). */
const SIGNUP_COOKIE = '__Host-desk_signup';

type UserRow = typeof users.$inferSelect;

function toUserResponse(user: UserRow): UserResponseT {
  return {
    id: user.id,
    email: user.email,
    defaultCurrency: user.defaultCurrency,
    theme: user.theme,
    accent: user.accent as AccentId,
    motionPreset: user.motionPreset as MotionPresetId,
    motionColour: user.motionColour,
    panelsTranslucent: user.panelsTranslucent,
    motionPaused: user.motionPaused,
    panelOpacity: user.panelOpacity,
    accentCustom: user.accentCustom,
    groundTint: user.groundTint,
    navColour: user.navColour,
    font: user.font as FontId,
    design: user.design as DesignId,
    corners: user.corners as CornerId,
    spacing: user.spacing as SpacingId,
    newsTopics: user.newsTopics as NewsTopicId[],
    newsPerTopic: user.newsPerTopic,
    timeZone: user.timeZone,
    onboardingCompletedAt: user.onboardingCompletedAt?.toISOString() ?? null,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
  };
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Rate-limits `key` and throws 429 "Too many attempts" if `limit` is exceeded (research.md R2). */
async function guard(deps: AppDeps, key: string, limit: number, windowMs: number): Promise<void> {
  const ok = await deps.limiter.hit(key, limit, windowMs);
  if (!ok) {
    throw new ApiError('rate_limited', 'Too many attempts', 429);
  }
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** One budget for every place a password can be tried. */
async function guardPassword(
  deps: AppDeps,
  c: Context<{ Variables: AppVariables }>,
  email: string,
): Promise<void> {
  await guard(deps, `login:email:${email}`, 10, 15 * MINUTE);
  await guard(deps, `login:ip:${clientIp(c) ?? 'unknown'}`, 100, HOUR);
}

export function readSignupCookie(c: Context<{ Variables: AppVariables }>): string | null {
  const value = getCookie(c, SIGNUP_COOKIE);
  return value && auth.isToken(value) ? value : null;
}

function setSessionCookies(c: Context<{ Variables: AppVariables }>, token: string): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 90 * 24 * 60 * 60,
  });
  setCookie(c, CSRF_COOKIE, crypto.randomUUID(), {
    httpOnly: false,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: 90 * 24 * 60 * 60,
  });
}

/** Mounted at /auth by app.ts. */
export function authRoutes(deps: AppDeps, claimDeps: ClaimDeps) {
  const app = new Hono<{ Variables: AppVariables }>();
  const authDeps: auth.AuthDeps = {
    ...claimDeps,
    hasher: deps.hasher,
    mailer: deps.mailer,
    breachChecker: deps.breachChecker,
    appOrigin: deps.appOrigin,
  };

  app.post('/register', async (c) => {
    const input = RegisterRequest.parse(await c.req.json());
    await guard(deps, `register:email:${input.email}`, 5, 15 * MINUTE);
    await guard(
      deps,
      `register:ip:${clientIp(c) ?? 'unknown'}`,
      deps.registerIpLimitPerHour ?? 20,
      HOUR,
    );
    // Set on every 202, known address or not, so the response never tells them apart.
    const signupToken = readSignupCookie(c) ?? auth.newToken();
    const sendMail = await auth.register(authDeps, input, signupToken);
    afterResponse(c, 'register: verify mail', sendMail);
    setCookie(c, SIGNUP_COOKIE, signupToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
      path: '/',
      maxAge: auth.UNVERIFIED_GRACE_MS / 1000,
    });
    return c.body(null, 202);
  });

  app.post('/verify', async (c) => {
    const input = VerifyRequest.parse(await c.req.json());
    const meta = { userAgent: c.req.header('user-agent') ?? null, ip: clientIp(c) };
    const proof: auth.VerifyProof = {
      sessionUserId: c.get('user')?.id ?? null,
      signupToken: readSignupCookie(c),
      guardPassword: (email) => guardPassword(deps, c, email),
    };
    const { user, sessionToken } = await auth.verify(authDeps, input, proof, meta);
    setSessionCookies(c, sessionToken);
    return c.json({ user: toUserResponse(user) }, 200);
  });

  app.post('/login', async (c) => {
    const input = LoginRequest.parse(await c.req.json());
    await guardPassword(deps, c, input.email);
    const meta = { userAgent: c.req.header('user-agent') ?? null, ip: clientIp(c) };
    const { user, sessionToken } = await auth.login(authDeps, input, meta);
    setSessionCookies(c, sessionToken);
    return c.json({ user: toUserResponse(user) }, 200);
  });

  app.post('/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    const userId = c.get('user')?.id ?? null;
    if (token) {
      await auth.logout(authDeps, await hashToken(token), userId);
    }
    deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true });
    deleteCookie(c, CSRF_COOKIE, { path: '/', secure: true });
    return c.body(null, 204);
  });

  app.post('/verify/resend', async (c) => {
    const input = ForgotPasswordRequest.parse(await c.req.json()); // same {email} shape
    await guard(deps, `resend-verify:email:${input.email}`, 5, 15 * MINUTE);
    await guard(deps, `resend-verify:ip:${clientIp(c) ?? 'unknown'}`, 20, HOUR);
    // The look-up included: the answer must not depend on whether the address has an account.
    afterResponse(c, 'resend: verify mail', () => auth.resendVerification(authDeps, input));
    return c.body(null, 202);
  });

  app.post('/password/forgot', async (c) => {
    const input = ForgotPasswordRequest.parse(await c.req.json());
    await guard(deps, `forgot:email:${input.email}`, 5, 15 * MINUTE);
    await guard(deps, `forgot:ip:${clientIp(c) ?? 'unknown'}`, 20, HOUR);
    afterResponse(c, 'forgot: reset mail', () => auth.forgotPassword(authDeps, input));
    return c.body(null, 202);
  });

  app.post('/password/reset', async (c) => {
    const input = ResetPasswordRequest.parse(await c.req.json());
    await auth.resetPassword(authDeps, input);
    return c.body(null, 204);
  });

  return app;
}
