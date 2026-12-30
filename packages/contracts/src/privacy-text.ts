import type { ProviderIdT } from './connections.js';

/** T073/FR-016: single source for the per-provider privacy text. The connect card in
 * `apps/web/src/views/ConnectionsView.vue` and the privacy page in
 * `apps/landing/src/pages/privacy.vue` both render this, so the two can never drift out of
 * sync — verification reviewers compare the requested scopes against the privacy text and the
 * demo, and a mismatch fails review (research.md R6). */
export type ProviderPrivacyText = {
  /** What Desk reads from the provider. */
  reads: string;
  /** What Desk stores locally, and the per-account cap. */
  stores: string;
  /** Refresh cadence and the 30-day idle purge (FR-012). */
  retention: string;
  /** How to revoke access, including providers with no revoke API (FR-003). */
  revoke: string;
  /** Exact OAuth scopes (or, for standards-based, what credential is used) — research.md R6. */
  scopes: string[];
};

const STORES =
  'Event title, time, location and status for events; sender, subject, a one-line preview ' +
  'and received time for messages. Never message bodies or attachments. Capped at the newest ' +
  'fifty messages per account.';

const RETENTION =
  'Refreshed every five minutes while you are active, hourly otherwise. If you do not visit ' +
  'Desk for 30 days, every cached message and event is purged; the connection and its ' +
  'credentials stay, and data is refetched the next time you visit.';

export const PROVIDER_PRIVACY_TEXT: Record<ProviderIdT, ProviderPrivacyText> = {
  google: {
    reads:
      'Calendar events on the calendars you enable, and, once Google mail is live for your ' +
      'account, headers and a one-line preview of your inbox.',
    stores: STORES,
    retention: RETENTION,
    revoke:
      'Disconnect the account in Settings — Desk revokes its Google access at the same time. ' +
      'You can also remove Desk yourself at myaccount.google.com/permissions.',
    scopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/gmail.readonly',
    ],
  },
  microsoft: {
    reads:
      'Calendar events on the calendars you enable, and headers and a one-line preview of your inbox.',
    stores: STORES,
    retention: RETENTION,
    revoke:
      'Disconnect the account in Settings, then remove Desk yourself at ' +
      'account.microsoft.com/privacy under "Apps and services" — Desk cannot revoke Microsoft ' +
      'access on its own.',
    scopes: ['Calendars.Read', 'Mail.Read', 'offline_access', 'User.Read'],
  },
  standards: {
    reads:
      'Calendar events over CalDAV and message headers over IMAP, using the app-specific ' +
      'password you provide. Where the provider offers no preview of its own, Desk reads at ' +
      'most the first 200 bytes of the message text to build the one-line preview, then ' +
      'discards the rest (FR-013).',
    stores: STORES,
    retention: RETENTION,
    revoke:
      'Disconnect the account in Settings, then delete or change the app-specific password ' +
      "you created for Desk in your provider's account security settings — Desk cannot " +
      'revoke a standards-based account on its own.',
    scopes: ['The app-specific password you supply — no OAuth scopes are requested.'],
  },
};

/** T048: privacy text for the weather, sunrise, rain and UV, air quality and place-search widgets (ADR-0005). Rendered by
 * `apps/landing/src/pages/privacy.vue`. */
export const WEATHER_PRIVACY_TEXT = {
  sent:
    "Only the place's coarse, two-decimal coordinates (about 1 km) are sent to Open-Meteo, or the " +
    'place name you type when searching. No account or personal data is sent.',
  deviceLocation:
    'If you choose "use my current location", your device coordinates are sent once, rounded to ' +
    'two decimals, to find the nearest place.',
  storage:
    'Device coordinates are never stored. The resolved place is approximate and always confirmed ' +
    'by you before it is saved.',
  attribution:
    'Weather data by Open-Meteo.com, licensed under CC-BY 4.0 (https://open-meteo.com). Air ' +
    'quality by CAMS ENSEMBLE data provider, via Open-Meteo.com.',
};

export type WeatherPrivacyText = typeof WEATHER_PRIVACY_TEXT;

/** Policy text that applies to the whole service, rendered by `apps/web/src/views/PrivacyView.vue`
 * (the public /privacy page Google's consent screen links to) and `apps/landing/src/pages/privacy.vue`. */
export const GENERAL_PRIVACY_TEXT = {
  collect:
    'Your email address, a hash of your password, and your Google account ID if you sign in with ' +
    'Google. The expenses, categories and budgets you enter, and any feedback you send. The ' +
    'widgets you add and what you put in them: places, and the names, dates and cities you type. The IP ' +
    'address, browser and time of each sign-in, to keep your account secure. Data from services ' +
    'you choose to connect, described below.' +
    ' Desk sets cookies only to sign you in and keep you signed in, to protect your requests, and to remember for up to seven days that you signed up in this browser.',
  use:
    'To run the service: show your expenses, convert currencies, and sync with Notion or show ' +
    'your mail and calendar if you ask. Desk does not sell your data, use it for advertising, or ' +
    'run analytics on it.',
  google:
    "Desk's use and transfer of information received from Google APIs follows the Google API " +
    'Services User Data Policy, including the Limited Use requirements.',
  thirdParties: [
    'Fly.io hosts the app and Neon hosts the database, so your data is stored with them.',
    'Resend delivers account emails, such as the one that confirms your address.',
    'Have I Been Pwned receives the first five characters of a hash of a new password, to check ' +
      'it against known leaks. It never receives the password.',
    'Notion, only if you connect it.',
    'Exchange rates (frankfurter.dev, from the European Central Bank), weather and air quality ' +
      '(Open-Meteo, air quality from CAMS), share prices (EODHD) and news (The Guardian) are fetched without sending your account ' +
      'details. What you type when you search for a place or a company goes to Open-Meteo or ' +
      'EODHD. The news topics you choose stay with Desk.',
  ],
  retention:
    'Your data is kept until you delete it or your account. Deleting your account removes it from ' +
    'the live database straight away. Database backups can hold deleted data for up to 30 days, ' +
    'and a pseudonymised security log is kept for up to 12 months.',
  rights: 'Export your data or delete your account at any time in Settings.',
  contact: "Questions or requests: open an issue on the project's GitHub repository.",
};

export type GeneralPrivacyText = typeof GENERAL_PRIVACY_TEXT;
