<script setup lang="ts">
/** The News tab: the newest Guardian stories for each topic ticked in Settings, on one page that ends. */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { Button, Dialog, EmptyState, PanelFrame } from '@desk/ui';
import {
  DEFAULT_NEWS_TOPICS,
  NEWS_TOPICS,
  type NewsResponseT,
  type NewsStoryT,
  type NewsTopicId,
} from '@desk/contracts';
import { getNews } from '../api/news.js';
import GuardianCredit from '../components/GuardianCredit.vue';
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

/** The story in the popup: the object itself, so a re-read can't change or close it. */
const picked = ref<{ story: NewsStoryT; topic: NewsTopicId } | null>(null);
const main = ref<HTMLElement | null>(null);
let opener: HTMLElement | null = null;

/** The open popup is its own history entry, so Back closes it instead of leaving News. */
const POPUP_HASH = '#story';
const route = useRoute();
const router = useRouter();
let closing = false;

function openStory(event: Event, story: NewsStoryT, topic: NewsTopicId) {
  opener = event.currentTarget as HTMLElement;
  opener.focus(); // Safari doesn't focus a clicked button, and the Dialog returns focus from here
  picked.value = { story, topic }; // before the push: the watch below turns back an entry with no story
  void router.push({ hash: POPUP_HASH });
}
/** Every way to close goes Back, once: a second Back would leave News. The watch below closes. */
function closeStory() {
  if (closing) return;
  closing = true;
  router.back();
}
watch(
  () => route.hash,
  async (hash) => {
    if (hash === POPUP_HASH) {
      // Forward, after closing: the story is gone, so step back out of its empty entry.
      if (!picked.value) router.back();
      return;
    }
    closing = false;
    if (!picked.value) return;
    picked.value = null;
    await nextTick();
    // The Dialog gives focus back to the headline; when that has left the page, `main` takes it.
    if (!opener?.isConnected) main.value?.focus();
  },
);
watch(error, (now) => {
  if (now && picked.value) closeStory();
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
  // Reloaded with the popup open: the story isn't kept, so neither is its entry.
  if (route.hash === POPUP_HASH) void router.replace({ hash: '' });
  void load();
});
onUnmounted(() => {
  left = true;
  document.removeEventListener('visibilitychange', onVisibility);
  clearTimeout(timer);
});
</script>

<template>
  <main ref="main" class="desk-news" tabindex="-1">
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
              <button
                type="button"
                class="desk-news-headline"
                aria-haspopup="dialog"
                @click="openStory($event, s, t.id)"
              >
                <span>{{ s.headline }}</span>
              </button>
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
      <footer class="desk-news-foot">
        <RouterLink :to="SETTINGS" class="desk-news-link">Choose topics</RouterLink>
        <GuardianCredit />
      </footer>
    </template>

    <Dialog
      :open="picked !== null"
      :title="picked?.story.headline ?? ''"
      placement="popup"
      closable
      @close="closeStory"
    >
      <div v-if="picked" class="desk-news-popup">
        <p class="desk-news-meta">
          {{ label(picked.topic) }} ·
          <template v-if="picked.story.byline">{{ picked.story.byline }} · </template
          ><time
            :datetime="picked.story.publishedAt"
            :title="formatDateTime(picked.story.publishedAt)"
            >{{ formatAge(picked.story.publishedAt, readAt) }}</time
          >
        </p>
        <p class="desk-news-summary">
          {{ picked.story.summary ?? 'No summary for this story.' }}
        </p>
        <a
          :href="picked.story.url"
          target="_blank"
          rel="noopener noreferrer"
          class="desk-news-read"
        >
          Read on the Guardian<span class="desk-sr-only"> (opens in a new tab)</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M8 16 17 7M9 7h8v8" />
          </svg>
        </a>
        <GuardianCredit />
      </div>
    </Dialog>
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
  width: 100%;
  min-height: var(--target-min);
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
  color: var(--color-fg);
  font-weight: 600;
  line-height: var(--leading-md);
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
.desk-news-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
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
.desk-news-headline:focus-visible,
.desk-news-link:focus-visible,
.desk-news-read:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
.desk-news-popup {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  max-width: 28rem;
  padding-bottom: var(--space-4);
}
/* The centred dialog has its own bottom padding; the phone sheet has none. */
@media (min-width: 1024px) {
  .desk-news-popup {
    padding-bottom: 0;
  }
}
.desk-news-summary {
  margin: 0;
  line-height: var(--leading-md);
  overflow-wrap: anywhere;
}
.desk-news-read {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--target-min);
  padding-inline: var(--space-5);
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  color: var(--color-accent-fg);
  font-size: var(--text-sm);
  font-weight: 600;
  text-decoration: none;
}
.desk-news-read:hover {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
.desk-news-read svg {
  flex: none;
  width: var(--space-5);
  height: var(--space-5);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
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
