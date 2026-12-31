<script setup lang="ts">
/** The news settings, for the News tab and the Top headlines widget: topics and stories per topic. Each change saves at once. */
import { ref } from 'vue';
import { Select } from '@desk/ui';
import {
  DEFAULT_NEWS_PER_TOPIC,
  DEFAULT_NEWS_TOPICS,
  MAX_NEWS_PER_TOPIC,
  NEWS_TOPICS,
  type NewsTopicId,
  type PatchMeResponseT,
} from '@desk/contracts';
import { apiFetch } from '../api/client.js';
import { useSessionStore } from '../stores/session.js';

const session = useSessionStore();
/** What the server last confirmed; a failed save goes back to it. */
let saved: NewsTopicId[] = [...(session.user?.newsTopics ?? DEFAULT_NEWS_TOPICS)];
const ticked = ref<NewsTopicId[]>([...saved]);
let savedPerTopic = session.user?.newsPerTopic ?? DEFAULT_NEWS_PER_TOPIC;
const perTopic = ref(savedPerTopic);
const perTopicOptions = Array.from({ length: MAX_NEWS_PER_TOPIC }, (_, i) => ({
  value: String(i + 1),
  label: String(i + 1),
}));
const error = ref('');
let saving = false;
/** Fields changed since the last confirmed save: only these are sent, so a number or a list saved on
 * another device is never overwritten by this page's older copy. */
const dirty = new Set<'newsTopics' | 'newsPerTopic'>();

function toggle(id: NewsTopicId) {
  const on = !ticked.value.includes(id);
  ticked.value = NEWS_TOPICS.map((t) => t.id).filter((t) =>
    t === id ? on : ticked.value.includes(t),
  );
  void save('newsTopics');
}

function choose(value: string) {
  perTopic.value = Number(value);
  void save('newsPerTopic');
}

/** One request at a time; changes made while one is in flight go out next, together. */
async function save(field: 'newsTopics' | 'newsPerTopic') {
  dirty.add(field);
  if (saving) return;
  saving = true;
  while (dirty.size) {
    const fields = [...dirty];
    dirty.clear();
    const current = { newsTopics: ticked.value, newsPerTopic: perTopic.value };
    try {
      const { user } = await apiFetch<PatchMeResponseT>('/me', {
        method: 'PATCH',
        body: JSON.stringify(Object.fromEntries(fields.map((f) => [f, current[f]]))),
      });
      saved = user.newsTopics;
      savedPerTopic = user.newsPerTopic;
      // A control with a change still waiting keeps it.
      if (!dirty.has('newsTopics')) ticked.value = [...saved];
      if (!dirty.has('newsPerTopic')) perTopic.value = savedPerTopic;
      // Only the news fields: another setting may have been saved while this was on its way.
      if (session.user) {
        session.user = { ...session.user, newsTopics: saved, newsPerTopic: savedPerTopic };
      }
      error.value = '';
    } catch {
      if (dirty.size) {
        fields.forEach((f) => dirty.add(f)); // the next request carries these too
        continue;
      }
      ticked.value = [...saved];
      perTopic.value = savedPerTopic;
      error.value = "Couldn't save your news settings. Try again.";
    }
  }
  saving = false;
}
</script>

<template>
  <div class="desk-news-topics">
    <p class="desk-news-topics-help">
      Choose the topics for your news. Stories come from the Guardian.
    </p>
    <fieldset>
      <legend>Topics</legend>
      <label v-for="t in NEWS_TOPICS" :key="t.id">
        <input type="checkbox" :checked="ticked.includes(t.id)" @change="toggle(t.id)" />
        <span>{{ t.label }}</span>
      </label>
    </fieldset>
    <Select
      class="desk-news-per-topic"
      label="Stories per topic"
      :options="perTopicOptions"
      :model-value="String(perTopic)"
      @update:model-value="choose"
    />
    <p v-if="error" role="alert" class="desk-news-topics-error">{{ error }}</p>
  </div>
</template>

<style scoped>
.desk-news-topics {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-4) var(--space-3);
}
.desk-news-topics p {
  margin: 0;
}
.desk-news-topics-help {
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  color: var(--color-fg-muted);
}
.desk-news-topics-error {
  color: var(--color-critical);
}
fieldset {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
  gap: 0 var(--space-4);
  margin: 0;
  padding: 0;
  border: 0;
}
/* Without the cap the two-digit list stretches across the whole panel. */
.desk-news-per-topic {
  max-width: 12rem;
}
/* The panel's heading already says it on screen. */
legend {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
fieldset label {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--target-min);
  cursor: pointer;
}
input {
  flex: none;
  width: var(--space-6);
  height: var(--space-6);
  margin: 0;
  accent-color: var(--color-accent);
}
</style>
