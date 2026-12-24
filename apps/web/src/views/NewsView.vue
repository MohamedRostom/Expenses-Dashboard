<script setup lang="ts">
/** The News tab: the newest Guardian stories for each topic ticked in Settings, on one page that ends. */
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { Button, EmptyState, PanelFrame } from '@desk/ui';
import {
  DEFAULT_NEWS_TOPICS,
  NEWS_TOPICS,
  type NewsResponseT,
  type NewsTopicId,
} from '@desk/contracts';
import { getNews } from '../api/news.js';
import { useSessionStore } from '../stores/session.js';
import { toPanelErrorKind, type PanelErrorKind } from '../utils/errors.js';
import { formatAge, formatDateTime } from '../utils/format.js';

/** The server refreshes stale stories after it answers; one later read picks them up. */
const REREAD_MS = 10_000;
/** The server serves stories up to 20 hours old and the Guardian allows 24, so a page that can't
 * read again stops showing them after 4. */
const KEEP_MS = 4 * 60 * 60_000;
const SETTINGS = '/settings#st-news';

type Cause = NonNullable<NewsResponseT['cause']>;
const STALE_COPY: Record<Cause, string> = {
  source_unreachable: "The Guardian can't be reached. Showing earlier stories.",
  source_limit_reached: 'The news limit is reached for now. Showing earlier stories.',
};
const NOTHING_COPY: Record<Cause, { title: string; description: string }> = {
  source_unreachable: {
    title: "The Guardian can't be reached",
    description: 'Try again in about 15 minutes.',
  },
  source_limit_reached: {
    title: 'The news limit is reached',
    description: 'Desk has used its allowance for now. Try again later.',
  },
};

const session = useSessionStore();
const news = ref<NewsResponseT | null>(null);
const failed = ref<PanelErrorKind | null>(null);
const loading = ref(true);
const readAt = ref(new Date());
let timer: ReturnType<typeof setTimeout> | undefined;
let left = false;

const label = (id: NewsTopicId) => NEWS_TOPICS.find((t) => t.id === id)!.label;
const expected = computed(() => session.user?.newsTopics ?? DEFAULT_NEWS_TOPICS);
const topics = computed(() => news.value?.topics ?? []);
const error = computed(() => {
  if (failed.value) return { code: failed.value };
  if (news.value && news.value.topics === null)
    return NOTHING_COPY[news.value.cause ?? 'source_unreachable'];
  return null;
});

async function read() {
  const fresh = await getNews();
  if (left) return;
  news.value = fresh;
  failed.value = null;
  readAt.value = new Date();
}

/** Reads, then once more in 10 seconds when the server says it is refreshing. */
async function readAndFollowUp() {
  clearTimeout(timer);
  await read();
  if (news.value?.refreshing && !left)
    timer = setTimeout(() => void read().catch(() => {}), REREAD_MS); // a failed re-read keeps the stories
}

async function load() {
  loading.value = true;
  failed.value = null;
  try {
    await readAndFollowUp();
  } catch (err) {
    failed.value = toPanelErrorKind(err);
  } finally {
    loading.value = false;
  }
}

/** Someone came back to a page left open: newer stories and right ages, without a skeleton. */
async function onVisibility() {
  if (document.visibilityState !== 'visible' || loading.value) return;
  try {
    await readAndFollowUp();
  } catch (err) {
    if (Date.now() - readAt.value.getTime() >= KEEP_MS) failed.value = toPanelErrorKind(err);
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility);
  void load();
});
onUnmounted(() => {
  left = true;
  document.removeEventListener('visibilitychange', onVisibility);
  clearTimeout(timer);
});
</script>

<template>
  <main class="desk-news">
    <div v-if="loading" class="desk-news-grid" aria-busy="true">
      <PanelFrame v-for="id in expected" :key="id" :heading="label(id)" kind="loading" />
    </div>

    <PanelFrame v-else-if="error" heading="News" kind="error" v-bind="error">
      <template #action><Button type="button" @click="load">Retry</Button></template>
    </PanelFrame>

    <EmptyState
      v-else-if="topics.length === 0"
      title="No topics chosen"
      description="Pick the topics you want to read about."
    >
      <template #action>
        <RouterLink :to="SETTINGS" class="desk-news-link">Choose topics</RouterLink>
      </template>
    </EmptyState>

    <template v-else>
      <p v-if="news?.cause" role="status" class="desk-news-note">{{ STALE_COPY[news.cause] }}</p>
      <div class="desk-news-grid">
        <PanelFrame v-for="t in topics" :key="t.id" :heading="label(t.id)">
          <p v-if="t.stories.length === 0" class="desk-news-none">No stories right now.</p>
          <ol v-else class="desk-news-list">
            <li v-for="s in t.stories" :key="s.url">
              <a :href="s.url" target="_blank" rel="noopener noreferrer" class="desk-news-headline">
                <span>{{ s.headline }}<span class="desk-sr-only"> (opens in a new tab)</span></span>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M8 16 17 7M9 7h8v8" />
                </svg>
              </a>
              <p class="desk-news-meta">
                <template v-if="s.byline">{{ s.byline }} · </template
                ><time :datetime="s.publishedAt" :title="formatDateTime(s.publishedAt)">{{
                  formatAge(s.publishedAt, readAt)
                }}</time>
              </p>
            </li>
          </ol>
        </PanelFrame>
      </div>
      <!-- The Guardian's terms: this logo unaltered and linked, beside their stories and nothing else. -->
      <footer class="desk-news-foot">
        <RouterLink :to="SETTINGS" class="desk-news-link">Choose topics</RouterLink>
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
      </footer>
    </template>
  </main>
</template>

<style scoped>
.desk-news {
  padding: var(--space-4) var(--gutter);
  max-width: var(--content-max);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.desk-news-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
}
@media (min-width: 768px) {
  .desk-news-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (min-width: 1280px) {
  .desk-news-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
/* Panels side by side end on the same line. */
.desk-news-grid :deep(.desk-panel-frame-flap) {
  flex: 1;
}
.desk-news-note,
.desk-news-none {
  margin: 0;
  font-size: var(--text-sm);
}
.desk-news-none {
  padding: var(--space-2) var(--space-4) var(--space-3);
  color: var(--color-fg-muted);
}
.desk-news-list {
  list-style: none;
  margin: 0;
  padding: 0 var(--space-4);
}
.desk-news-list li {
  padding-block: var(--space-1) var(--space-3);
}
.desk-news-list li + li {
  border-top: 1px solid var(--color-border);
}
.desk-news-headline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  min-height: var(--target-min);
  color: var(--color-fg);
  font-weight: 600;
  line-height: var(--leading-md);
  text-decoration: none;
  overflow-wrap: anywhere;
}
.desk-news-headline > span {
  min-width: 0;
  padding-block: var(--space-2) var(--space-1);
}
.desk-news-headline:hover > span {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.desk-news-headline svg {
  flex: none;
  width: var(--space-5);
  height: var(--space-5);
  fill: none;
  stroke: var(--color-fg-muted);
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.desk-news-meta {
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
  overflow-wrap: anywhere;
}
.desk-news-meta time {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.desk-news-foot,
.desk-news-credit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}
.desk-news-foot {
  justify-content: space-between;
  font-size: var(--text-xs);
}
.desk-news-link {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
  font-size: var(--text-sm);
  color: var(--color-fg);
  text-decoration: underline;
}
.desk-news-logo {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
}
.desk-news-headline:focus-visible,
.desk-news-link:focus-visible,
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
.desk-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
