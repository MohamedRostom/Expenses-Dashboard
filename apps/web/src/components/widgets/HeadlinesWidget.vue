<script setup lang="ts">
/** The five newest stories from the topics chosen for the news. The browser reads them itself and
 * keeps them nowhere: they are never part of a widget answer, which the installed app stores
 * (ADR-0013). */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Button, PanelFrame } from '@desk/ui';
import { NEWS_TOPICS, type NewsStoryT, type NewsTopicId } from '@desk/contracts';
import GuardianCredit from '../GuardianCredit.vue';
import { STALE_COPY, useNews } from '../../composables/useNews.js';
import { formatAge, formatDateTime } from '../../utils/format.js';

const SHOWN = 5;

defineProps<{ now: Date; offline: boolean }>();
const { news, loading, topics, error, load } = useNews();

const label = (id: NewsTopicId) => NEWS_TOPICS.find((t) => t.id === id)!.label;
/** A story in two topics counts once, under the first of them. */
const stories = computed(() => {
  const byUrl = new Map<string, { story: NewsStoryT; topic: NewsTopicId }>();
  for (const topic of topics.value) {
    for (const story of topic.stories) {
      if (!byUrl.has(story.url)) byUrl.set(story.url, { story, topic: topic.id });
    }
  }
  return [...byUrl.values()]
    .sort((a, b) => Date.parse(b.story.publishedAt) - Date.parse(a.story.publishedAt))
    .slice(0, SHOWN);
});
</script>

<template>
  <div class="desk-headlines">
    <PanelFrame v-if="loading" kind="loading" />

    <template v-else-if="error">
      <template v-if="offline">
        <p class="desk-headlines-note" role="status">
          You're offline. Try again when you're back online.
        </p>
        <Button type="button" variant="secondary" @click="load">Retry</Button>
      </template>
      <PanelFrame v-else kind="error" v-bind="error" class="desk-headlines-error">
        <template #action>
          <Button type="button" variant="secondary" @click="load">Retry</Button>
        </template>
      </PanelFrame>
    </template>

    <template v-else-if="topics.length === 0">
      <p>No topics chosen.</p>
      <RouterLink to="/settings#st-news" class="desk-headlines-link">Choose topics</RouterLink>
    </template>

    <p v-else-if="stories.length === 0">No stories right now.</p>

    <template v-else>
      <p v-if="offline" class="desk-headlines-note" role="status">
        You're offline. Showing earlier headlines.
      </p>
      <p v-else-if="news?.cause" class="desk-headlines-note" role="status">
        {{ STALE_COPY[news.cause] }}
      </p>
      <div class="desk-headlines-board">
        <ol class="desk-headlines-list">
          <li v-for="{ story, topic } in stories" :key="story.url">
            <a
              :href="story.url"
              target="_blank"
              rel="noopener noreferrer"
              class="desk-headlines-link"
              >{{ story.headline }}<span class="desk-sr-only"> (opens in a new tab)</span></a
            >
            <p class="desk-headlines-meta">
              {{ label(topic) }} · <template v-if="story.byline">{{ story.byline }} · </template
              ><time
                :datetime="story.publishedAt"
                :title="formatDateTime(story.publishedAt)"
                class="desk-headlines-age"
                >{{ formatAge(story.publishedAt, now) }}</time
              >
            </p>
          </li>
        </ol>
        <GuardianCredit />
      </div>
    </template>
  </div>
</template>

<style scoped>
.desk-headlines {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-headlines p {
  margin: 0;
}
.desk-headlines-note {
  font-weight: 600;
  color: var(--color-warn);
}
.desk-headlines-board {
  align-self: stretch;
}
/* The tile is two columns wide here (WidgetFrame) and scrolls: the credit stays beside the stories,
 * as the Guardian's terms ask. */
@media (min-width: 768px) {
  .desk-headlines-board {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 8.75rem;
    column-gap: var(--space-4);
    align-items: start;
  }
  .desk-headlines-board > :last-child {
    position: sticky;
    inset-block-start: 0;
  }
}
.desk-headlines-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.desk-headlines-list li {
  padding-block-end: var(--space-2);
}
.desk-headlines-list li + li {
  border-top: 1px solid var(--color-border);
}
.desk-headlines-link {
  display: flex;
  align-items: center;
  min-block-size: var(--target-min);
  color: var(--color-fg);
  font-weight: 600;
  text-decoration: none;
  overflow-wrap: anywhere;
}
/* One line or three, a headline keeps the same distance to the rule above and its byline below. */
.desk-headlines-list .desk-headlines-link {
  box-sizing: border-box;
  align-items: flex-end;
  padding-block: var(--space-2) var(--space-1);
}
.desk-headlines-error {
  align-self: stretch;
}
.desk-headlines > .desk-headlines-link,
.desk-headlines-link:hover {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}
/* Drawn inside: the frame's scrolling body would cut an outline outside the link. */
.desk-headlines-link:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: -2px;
}
.desk-headlines-meta {
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  color: var(--color-fg-muted);
  overflow-wrap: anywhere;
}
.desk-headlines-age {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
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
