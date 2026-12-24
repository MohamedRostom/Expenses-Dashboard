<script setup lang="ts">
/** The News tab's topic checkboxes (Settings). Each change saves the whole list at once. */
import { ref } from 'vue';
import {
  DEFAULT_NEWS_TOPICS,
  NEWS_TOPICS,
  type NewsTopicId,
  type PatchMeResponseT,
} from '@desk/contracts';
import { apiFetch } from '../api/client.js';
import { useSessionStore } from '../stores/session.js';

const session = useSessionStore();
/** The last list the server confirmed; a failed save goes back to it. */
let saved: NewsTopicId[] = [...(session.user?.newsTopics ?? DEFAULT_NEWS_TOPICS)];
const ticked = ref<NewsTopicId[]>([...saved]);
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

/** One request at a time, each with every box as it stands, so a quick second tick is never undone. */
async function save() {
  changed = true;
  if (saving) return;
  saving = true;
  while (changed) {
    changed = false;
    try {
      const { user } = await apiFetch<PatchMeResponseT>('/me', {
        method: 'PATCH',
        body: JSON.stringify({ newsTopics: ticked.value }),
      });
      saved = user.newsTopics;
      // Only the topics: another setting may have been saved while this was on its way.
      if (session.user) session.user = { ...session.user, newsTopics: saved };
      error.value = '';
    } catch {
      if (changed) continue; // a later tick goes out next and carries this one
      ticked.value = [...saved];
      error.value = "Couldn't save your topics. Try again.";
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
/* The panel's heading already says it on screen. */
legend {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
label {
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
