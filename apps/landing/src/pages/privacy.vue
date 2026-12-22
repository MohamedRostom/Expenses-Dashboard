<script setup lang="ts">
import { GENERAL_PRIVACY_TEXT, PROVIDER_PRIVACY_TEXT, WEATHER_PRIVACY_TEXT } from '@desk/contracts';

const PROVIDER_LABEL: Record<keyof typeof PROVIDER_PRIVACY_TEXT, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  standards: 'Standards-based (Yahoo, Apple, Fastmail, self-hosted)',
};
const providers = Object.entries(PROVIDER_PRIVACY_TEXT) as [
  keyof typeof PROVIDER_PRIVACY_TEXT,
  (typeof PROVIDER_PRIVACY_TEXT)[keyof typeof PROVIDER_PRIVACY_TEXT],
][];
</script>

<template>
  <main class="page surface">
    <p class="draft-notice">
      Draft placeholder — not reviewed by counsel. Replace before any production launch.
    </p>
    <h1>Privacy Policy</h1>
    <p>Last updated: placeholder date.</p>

    <h2>What we collect</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.collect }}</p>

    <h2>How we use it</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.use }}</p>

    <h2>Google user data</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.google }}</p>

    <h2>Who else handles your data</h2>
    <ul>
      <li v-for="line in GENERAL_PRIVACY_TEXT.thirdParties" :key="line">{{ line }}</li>
    </ul>

    <h2>Mail and calendar panels, per provider</h2>
    <p>
      If you connect a mail or calendar account, Desk reads and stores only what is described below
      for that provider, and the same text appears on the connect screen before you consent.
    </p>
    <section v-for="[id, text] in providers" :key="id" class="provider">
      <h3>{{ PROVIDER_LABEL[id] }}</h3>
      <p><strong>Reads:</strong> {{ text.reads }}</p>
      <p><strong>Stores:</strong> {{ text.stores }}</p>
      <p><strong>Retention:</strong> {{ text.retention }}</p>
      <p><strong>Revoke:</strong> {{ text.revoke }}</p>
      <p><strong>Scopes:</strong> {{ text.scopes.join(', ') }}</p>
    </section>

    <h2 id="weather-privacy">Weather and places</h2>
    <p>{{ WEATHER_PRIVACY_TEXT.sent }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.deviceLocation }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.storage }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.attribution }}</p>

    <h2>How long we keep it</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.retention }}</p>

    <h2>Your rights</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.rights }}</p>

    <h2>Contact</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.contact }}</p>

    <router-link to="/">Back home</router-link>
  </main>
</template>

<style scoped>
.page {
  overflow-wrap: anywhere;
  max-width: 65ch;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  margin-block: var(--space-6);
  font-family: var(--font-sans);
  color: var(--color-fg);
}
.provider {
  border-top: 1px solid var(--color-border);
  padding-top: var(--space-3);
  margin-bottom: var(--space-4);
}
.draft-notice {
  background: color-mix(in srgb, var(--color-warn) 15%, transparent);
  border: 1px solid var(--color-warn);
  border-radius: var(--radius-field);
  padding: var(--space-3);
  font-size: var(--text-sm);
}
</style>
