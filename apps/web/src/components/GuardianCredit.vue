<script setup lang="ts">
/** The Guardian's terms: this logo unaltered and linked, beside their stories and nothing else. */
</script>

<template>
  <span class="desk-news-credit">
    <a
      href="https://www.theguardian.com/"
      target="_blank"
      rel="noopener noreferrer"
      class="desk-news-logo"
    >
      <img
        v-for="ink in ['black', 'white']"
        :key="ink"
        :class="`desk-news-logo-${ink}`"
        :src="`/brand/powered-by-guardian-${ink}.png`"
        alt="Powered by The Guardian"
        width="140"
        height="45"
      />
    </a>
    <span>© Guardian News &amp; Media Limited</span>
  </span>
</template>

<style scoped>
.desk-news-credit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  font-size: var(--text-xs);
}
.desk-news-logo {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
}
.desk-news-logo:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-news-logo-white {
  display: none;
}
/* The dark palette's three triggers, as in tokens.css: system, chosen, and the Event horizon ground. */
@media (prefers-color-scheme: dark) {
  :global(:root:not([data-theme='light']) .desk-news-logo-black) {
    display: none;
  }
  :global(:root:not([data-theme='light']) .desk-news-logo-white) {
    display: block;
  }
}
:global(:root[data-theme='dark'] .desk-news-logo-black),
:global(:root[data-motion='event-horizon'] .desk-news-logo-black) {
  display: none;
}
:global(:root[data-theme='dark'] .desk-news-logo-white),
:global(:root[data-motion='event-horizon'] .desk-news-logo-white) {
  display: block;
}
</style>
