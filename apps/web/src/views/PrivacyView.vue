<script setup lang="ts">
import { GENERAL_PRIVACY_TEXT, PROVIDER_PRIVACY_TEXT, WEATHER_PRIVACY_TEXT } from '@desk/contracts';

type ProviderId = keyof typeof PROVIDER_PRIVACY_TEXT;
const PROVIDER_LABEL: Record<ProviderId, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  standards: 'Standards-based (Yahoo, Apple, Fastmail, self-hosted)',
};
const providers = Object.entries(PROVIDER_PRIVACY_TEXT) as [
  ProviderId,
  (typeof PROVIDER_PRIVACY_TEXT)[ProviderId],
][];
</script>

<template>
  <main class="privacy-view surface">
    <h1>Privacy policy</h1>
    <p>Last updated: 22 December 2026.</p>
    <p class="notice">
      This is a test version of Desk. This policy has not been reviewed by a lawyer.
    </p>

    <h2>What we collect</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.collect }}</p>

    <h2>How we use it</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.use }}</p>

    <h2>Google user data</h2>
    <p>
      {{ GENERAL_PRIVACY_TEXT.google }}
      <a
        class="standalone"
        href="https://developers.google.com/terms/api-services-user-data-policy"
        rel="noopener noreferrer"
        >Google API Services User Data Policy</a
      >
    </p>

    <h2>Who else handles your data</h2>
    <ul>
      <li v-for="line in GENERAL_PRIVACY_TEXT.thirdParties" :key="line">{{ line }}</li>
    </ul>

    <h2>Mail and calendar, per provider</h2>
    <section v-for="[id, text] in providers" :key="id" class="provider">
      <h3>{{ PROVIDER_LABEL[id] }}</h3>
      <p><strong>Reads:</strong> {{ text.reads }}</p>
      <p><strong>Stores:</strong> {{ text.stores }}</p>
      <p><strong>Retention:</strong> {{ text.retention }}</p>
      <p><strong>Revoke:</strong> {{ text.revoke }}</p>
      <p><strong>Scopes:</strong> {{ text.scopes.join(', ') }}</p>
    </section>

    <h2>Weather and places</h2>
    <p>{{ WEATHER_PRIVACY_TEXT.sent }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.deviceLocation }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.storage }}</p>
    <p>{{ WEATHER_PRIVACY_TEXT.attribution }}</p>

    <h2>How long we keep it</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.retention }}</p>

    <h2>Your rights</h2>
    <p>{{ GENERAL_PRIVACY_TEXT.rights }}</p>

    <h2>Contact</h2>
    <p>
      {{ GENERAL_PRIVACY_TEXT.contact }}
      <a
        class="standalone"
        href="https://github.com/MohamedRostom/Expenses-Dashboard/issues"
        rel="noopener noreferrer"
        >Open an issue</a
      >
    </p>

    <router-link class="standalone back" to="/">Back to Desk</router-link>
  </main>
</template>

<style scoped>
.privacy-view {
  max-width: 65ch;
  box-sizing: border-box;
  width: calc(100% - 2 * var(--gutter));
  margin: var(--space-8) auto;
  padding: var(--space-5);
  overflow-wrap: anywhere;
}
.privacy-view p,
.privacy-view li {
  line-height: var(--leading-md);
  text-wrap: pretty;
}
.privacy-view h1 {
  margin: 0 0 var(--space-3);
  font-size: var(--text-2xl);
  line-height: var(--leading-2xl);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
}
.privacy-view h2 {
  font-size: var(--text-xl);
  line-height: var(--leading-xl);
  font-weight: 600;
  margin-block: var(--space-5) var(--space-2);
}
.privacy-view h3 {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
  margin-block: var(--space-4) var(--space-2);
}
.notice {
  font-size: var(--text-sm);
  color: var(--color-fg-muted);
}
.provider {
  border-top: 1px solid var(--color-border);
}
.standalone {
  display: flex;
  width: fit-content;
  align-items: center;
  min-height: var(--target-min);
  color: var(--color-fg);
  text-decoration: underline;
}
.back {
  margin-top: var(--space-5);
}
@media (min-width: 1024px) {
  .standalone {
    min-height: 24px;
  }
}
</style>
