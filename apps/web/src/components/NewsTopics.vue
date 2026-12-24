<script setup lang="ts">
/** The News tab's settings: topics and stories per topic. Each change saves both at once. */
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
let changed = false;

function toggle(id: NewsTopicId) {
  const on = !ticked.value.includes(id);
  ticked.value = NEWS_TOPICS.map((t) => t.id).filter((t) =>
    t === id ? on : ticked.value.includes(t),
  );
  void save();
}

function choose(value: string) {
  perTopic.value = Number(value);
  void save();
}

/** One request at a time, each with both controls as they stand, so a quick second change is never undone. */
async function save() {
  changed = true;
  if (saving) return;
  saving = true;
  while (changed) {
    changed = false;
    try {
      const { user } = await apiFetch<PatchMeResponseT>('/me', {
        method: 'PATCH',
        body: JSON.stringify({ newsTopics: ticked.value, newsPerTopic: perTopic.value }),
      });
      saved = user.newsTopics;
      savedPerTopic = user.newsPerTopic;
      // Only the news fields: another setting may have been saved while this was on its way.
      if (session.user) {
        session.user = { ...session.user, newsTopics: saved, newsPerTopic: savedPerTopic };
      }
      error.value = '';
    } catch {
      if (changed) continue; // a later change goes out next and carries this one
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
      Choose what the News tab shows. Stories come from the Guardian.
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
