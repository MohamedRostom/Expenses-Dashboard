<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Button, Dialog, PanelFrame, Select, Skeleton, useToast } from '@desk/ui';
import {
  NotionConnectOutcome,
  type ListNotionDatabasesResponseT,
  type NotionConnectOutcomeT,
  type NotionConnectionResponseT,
  type NotionDirectionT,
  type SyncNotionResponseT,
} from '@desk/contracts';
import { ApiError, apiFetch } from '../api/client.js';

const toast = useToast();
const route = useRoute();
const router = useRouter();

const connection = ref<NotionConnectionResponseT | null>(null);
const connected = ref(false);
const loading = ref(true);
const databases = ref<ListNotionDatabasesResponseT['databases']>([]);
const truncated = ref(false);
const selectedDataSourceId = ref('');
const busy = ref<'link' | 'create' | null>(null);
const writeError = ref('');
const alertEl = ref<HTMLElement | null>(null);
// Why the table list couldn't load (FR-002.6); null while it has loaded or hasn't been asked for.
const listError = ref<{ text: string; retry: boolean } | null>(null);
const direction = ref<NotionDirectionT>('both');
const syncing = ref(false);
const disconnectOpen = ref(false);

const directionOptions = [
  { value: 'to_notion', label: 'Desk to Notion only' },
  { value: 'from_notion', label: 'Notion to Desk only' },
  { value: 'both', label: 'Both ways' },
];

const unavailable = ref(false);
// The ?notion=<outcome> the OAuth callback redirected back with; read once, then dropped from the URL.
const outcome = ref<NotionConnectOutcomeT | null>(null);
const outcomeCopy: Record<NotionConnectOutcomeT, { text: string; action?: string }> = {
  connected: { text: 'Connected to Notion.' },
  no_pages: {
    text: 'No pages were shared with Desk. You can create the table here, or reconnect to share an existing one.',
    action: 'Reconnect to choose pages',
  },
  denied: { text: "Notion wasn't connected.", action: 'Try again' },
  expired: { text: 'That connection attempt expired. Try again.', action: 'Try again' },
  failed: { text: "Couldn't connect to Notion. Try again.", action: 'Try again' },
  unavailable: { text: "Notion sync isn't available on this server yet." },
};
const notice = computed(() => {
  const o = outcome.value;
  if (!o || o === 'unavailable') return null;
  const c = outcomeCopy[o];
  return o === 'connected' && connection.value?.workspaceName
    ? { ...c, text: `Connected to ${connection.value.workspaceName}.` }
    : c;
});

const viewState = computed<
  'loading' | 'unavailable' | 'not_connected' | 'reconnect_needed' | 'connected'
>(() =>
  loading.value
    ? 'loading'
    : unavailable.value
      ? 'unavailable'
      : !connected.value
        ? 'not_connected'
        : connection.value?.status === 'reconnect_needed'
          ? 'reconnect_needed'
          : 'connected',
);
const liveMessage = computed(
  () =>
    ({
      loading: 'Loading Notion connection…',
      unavailable: "Notion sync isn't available on this server yet.",
      not_connected: 'Notion is not connected.',
      reconnect_needed: 'Notion needs to be reconnected.',
      connected: 'Notion is connected.',
    })[viewState.value],
);

async function load() {
  loading.value = true;
  unavailable.value = false;
  try {
    const res = await apiFetch<{ connection: NotionConnectionResponseT }>('/notion/connection');
    connection.value = res.connection;
    connected.value = res.connection.status !== 'disconnected';
    direction.value = res.connection.direction;
    if (connected.value && res.connection.status !== 'reconnect_needed') await loadDatabases();
  } catch (err) {
    connection.value = null;
    connected.value = false;
    if (err instanceof ApiError && err.code === 'feature_unavailable') {
      unavailable.value = true;
    } else if (err instanceof ApiError && err.code === 'not_found') {
      // not connected: nothing to show beyond the Connect prompt
    } else {
      toast.push(
        err instanceof ApiError ? err.message : 'Failed to load Notion connection.',
        'critical',
      );
    }
  } finally {
    if (outcome.value === 'unavailable') unavailable.value = true;
    loading.value = false;
  }
}

async function loadDatabases() {
  listError.value = null;
  try {
    const res = await apiFetch<ListNotionDatabasesResponseT>('/notion/databases');
    databases.value = res.databases;
    truncated.value = res.truncated;
    const offered = res.databases.filter((d) => d.match !== 'none');
    if (!offered.some((d) => d.dataSourceId === selectedDataSourceId.value)) {
      const linkedId = connection.value?.dataSourceId;
      const ready = offered.filter((d) => d.match === 'ready');
      // A linked table wins; a lone ready table is preselected only while nothing is linked.
      selectedDataSourceId.value =
        offered.find((d) => d.dataSourceId === linkedId)?.dataSourceId ??
        (!linkedId && ready.length === 1 ? ready[0]!.dataSourceId : '');
    }
  } catch (err) {
    // 409: Notion no longer accepts the connection; the API has marked it reconnect_needed.
    if (err instanceof ApiError && err.code === 'conflict' && connection.value) {
      connection.value = { ...connection.value, status: 'reconnect_needed' };
      return;
    }
    databases.value = [];
    const code = err instanceof ApiError ? err.code : '';
    listError.value =
      code === 'source_unreachable'
        ? { text: "Notion couldn't be reached.", retry: true }
        : code === 'scope_denied'
          ? {
              text: 'Desk needs access to your Notion tables. Reconnect to share them.',
              retry: false,
            }
          : { text: "Couldn't load your Notion tables.", retry: true };
  }
}

function connect() {
  window.location.href = '/notion/start';
}

// "A", "A and B", "A, B and C".
const joinNames = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

const offered = computed(() => databases.value.filter((d) => d.match !== 'none'));
const skipped = computed(() => databases.value.length - offered.value.length);
const chosen = computed(() =>
  offered.value.find((d) => d.dataSourceId === selectedDataSourceId.value),
);
const tableOptions = computed(() => [
  ...(chosen.value ? [] : [{ value: '', label: 'Choose a table' }]),
  ...offered.value.map((d) => ({
    value: d.dataSourceId,
    label: `${d.title} · ${d.match === 'ready' ? 'ready' : 'needs columns'}`,
  })),
]);

// One message per failure cause (FR-002.6); lost access moves to the reconnect state instead.
async function failWrite(err: unknown, kind: 'link' | 'create') {
  if (err instanceof ApiError && err.code === 'conflict' && connection.value) {
    connection.value = { ...connection.value, status: 'reconnect_needed' };
    return;
  }
  const code = err instanceof ApiError ? err.code : '';
  const reason = err instanceof ApiError ? err.details?.['reason'] : undefined;
  if (code === 'scope_denied') {
    writeError.value =
      kind === 'link'
        ? 'Desk needs edit access to that table in Notion.'
        : "Desk isn't allowed to create pages in your workspace.";
  } else if (code === 'not_found') {
    writeError.value = "That table isn't shared with Desk any more.";
    await loadDatabases();
  } else if (code === 'validation_failed' && reason === 'layout') {
    writeError.value = "That table doesn't have the expense layout.";
    await loadDatabases();
  } else if (code === 'validation_failed' && reason === 'notion_rejected') {
    writeError.value = 'Notion refused that change. Check the table in Notion and try again.';
  } else if (code === 'source_unreachable') {
    writeError.value = "Notion couldn't be reached. Try again.";
  } else {
    writeError.value =
      kind === 'link' ? 'Failed to link the Notion table.' : 'Failed to create the Notion table.';
  }
}

// Disabling a control while it runs drops its focus; hand it back (or to the alert) when done.
async function restoreFocus(pressed: HTMLElement | null) {
  await nextTick();
  (pressed?.isConnected ? pressed : alertEl.value)?.focus();
}

async function linkTable(e?: Event) {
  const c = chosen.value;
  if (!c || busy.value) return;
  const pressed = (e?.currentTarget as HTMLElement | null) ?? null;
  busy.value = 'link';
  writeError.value = '';
  try {
    await apiFetch('/notion/connection', {
      method: 'PUT',
      body: JSON.stringify({
        databaseId: c.databaseId,
        dataSourceId: c.dataSourceId,
        direction: direction.value,
      }),
    });
    toast.push('Notion table linked.');
    await load();
  } catch (err) {
    await failWrite(err, 'link');
  } finally {
    busy.value = null;
    void restoreFocus(pressed);
  }
}

async function createTable(e?: Event) {
  if (busy.value) return;
  const pressed = (e?.currentTarget as HTMLElement | null) ?? null;
  busy.value = 'create';
  writeError.value = '';
  try {
    await apiFetch('/notion/databases', {
      method: 'POST',
      body: JSON.stringify({ direction: direction.value }),
    });
    toast.push('Expenses table created in Notion and linked.');
    await load();
  } catch (err) {
    await failWrite(err, 'create');
  } finally {
    busy.value = null;
    void restoreFocus(pressed);
  }
}

async function syncNow() {
  syncing.value = true;
  try {
    const res = await apiFetch<SyncNotionResponseT>('/notion/sync', { method: 'POST' });
    if (res.status === 'reconnect_needed') {
      toast.push('Notion no longer accepts this connection. Reconnect Notion to sync.', 'critical');
    } else {
      toast.push(
        res.status === 'error'
          ? `Sync failed: ${res.lastError ?? 'unknown error'}`
          : `Synced (${res.applied} applied, ${res.skipped} skipped).`,
        res.status === 'error' ? 'critical' : undefined,
      );
    }
    await load();
  } catch (err) {
    toast.push(err instanceof ApiError ? err.message : 'Sync failed.', 'critical');
  } finally {
    syncing.value = false;
  }
}

async function disconnect() {
  try {
    await apiFetch('/notion/connection', { method: 'DELETE' });
    toast.push('Disconnected from Notion.');
    disconnectOpen.value = false;
    await load();
  } catch (err) {
    toast.push(err instanceof ApiError ? err.message : 'Failed to disconnect.', 'critical');
  }
}

onMounted(() => {
  const parsed = NotionConnectOutcome.safeParse(route.query.notion);
  if (parsed.success) outcome.value = parsed.data;
  // Drop the parameter (valid or not) so a refresh doesn't replay the message.
  if (route.query.notion !== undefined) {
    const query = { ...route.query };
    delete query.notion;
    void router.replace({ query });
  }
  void load();
});
</script>

<template>
  <main class="desk-connectors">
    <router-link class="help-link" to="/help#notion">How Notion sync works</router-link>
    <div class="desk-connectors-grid board-grid">
      <p class="desk-sr-only" role="status" aria-live="polite">{{ liveMessage }}</p>

      <PanelFrame v-if="notice" heading="Notion connection">
        <p
          class="desk-connectors-notice desk-connectors-body"
          role="status"
          :data-outcome="outcome"
        >
          {{ notice.text }}
          <Button v-if="notice.action" variant="secondary" size="sm" @click="connect">{{
            notice.action
          }}</Button>
        </p>
      </PanelFrame>

      <PanelFrame v-if="viewState === 'loading'" heading="Notion">
        <div class="desk-connectors-body" aria-busy="true">
          <Skeleton height="1.25rem" />
          <Skeleton height="2.5rem" />
        </div>
      </PanelFrame>

      <PanelFrame v-else-if="viewState === 'unavailable'" heading="Notion">
        <div class="desk-connectors-body">
          <p>Notion sync isn't available on this server yet.</p>
          <div><Button disabled>Connect Notion</Button></div>
        </div>
      </PanelFrame>

      <PanelFrame v-else-if="viewState === 'not_connected'" heading="Notion">
        <div class="desk-connectors-body">
          <p>Connect a Notion workspace to keep expenses in sync with a Notion database.</p>
          <div><Button @click="connect">Connect Notion</Button></div>
        </div>
      </PanelFrame>

      <PanelFrame v-else-if="viewState === 'reconnect_needed'" heading="Notion">
        <div class="desk-connectors-body">
          <p>Desk lost access to {{ connection?.workspaceName ?? 'your Notion workspace' }}.</p>
          <div><Button @click="connect">Reconnect Notion</Button></div>
        </div>
      </PanelFrame>

      <template v-else>
        <PanelFrame heading="Connection">
          <dl class="desk-connectors-status desk-connectors-body">
            <dt>Workspace</dt>
            <dd>{{ connection?.workspaceName }}</dd>
            <dt>Status</dt>
            <dd :class="`desk-status-${connection?.status}`">{{ connection?.status }}</dd>
            <dt>Last sync</dt>
            <dd>{{ connection?.lastSyncAt ?? 'never' }}</dd>
            <!-- Still connected with a lastError: rows waiting for the next pass (BUG-009), not a failure. -->
            <dt v-if="connection?.lastError">
              {{ connection.status === 'connected' ? 'Retrying' : 'Last error' }}
            </dt>
            <dd
              v-if="connection?.lastError"
              :role="connection.status === 'connected' ? 'status' : 'alert'"
            >
              {{ connection?.lastError }}
            </dd>
          </dl>
        </PanelFrame>

        <PanelFrame heading="Sync">
          <div class="desk-connectors-body">
            <p v-if="listError" role="alert" class="desk-connectors-error">
              {{ listError.text }}
              <Button v-if="listError.retry" variant="secondary" size="sm" @click="loadDatabases"
                >Try again</Button
              >
            </p>
            <p v-else-if="offered.length === 0">
              {{
                skipped === 0
                  ? 'No tables are shared with Desk yet.'
                  : `None of the ${skipped} shared ${skipped === 1 ? 'table' : 'tables'} has the expense layout.`
              }}
            </p>
            <template v-else>
              <div class="desk-connectors-table">
                <Select
                  v-model="selectedDataSourceId"
                  label="Notion table"
                  :options="tableOptions"
                />
              </div>
              <p v-if="chosen && chosen.match === 'fixable'">
                Desk will add {{ joinNames(chosen.missing) }} to this table.
              </p>
              <p v-if="truncated" class="desk-connectors-muted">
                Notion shares more than 1,000 tables with Desk, so only the first 1,000 are listed.
              </p>
              <p v-if="skipped > 0" class="desk-connectors-muted">
                {{ skipped }} shared {{ skipped === 1 ? 'table' : 'tables' }} skipped: no expense
                layout.
              </p>
            </template>
            <div class="desk-connectors-table">
              <Select v-model="direction" label="Sync direction" :options="directionOptions" />
              <Button
                v-if="offered.length > 0"
                :loading="busy === 'link'"
                :disabled="!chosen || busy !== null"
                @click="linkTable"
                >Link table</Button
              >
              <Button
                :variant="offered.length === 0 ? 'primary' : 'secondary'"
                :loading="busy === 'create'"
                :disabled="busy !== null"
                @click="createTable"
                >{{
                  offered.length === 0 ? 'Create Expenses table in Notion' : 'Create a new table'
                }}</Button
              >
            </div>
            <p
              v-if="writeError"
              ref="alertEl"
              tabindex="-1"
              role="alert"
              class="desk-connectors-error"
            >
              {{ writeError }}
            </p>
          </div>

          <div class="desk-connectors-actions desk-connectors-body">
            <Button :loading="syncing" @click="syncNow">Sync now</Button>
            <Button variant="secondary" @click="disconnectOpen = true">Disconnect</Button>
          </div>
        </PanelFrame>
      </template>
    </div>

    <Dialog :open="disconnectOpen" title="Disconnect Notion?" @close="disconnectOpen = false">
      <p>Existing synced expenses and their history are kept — only syncing stops.</p>
      <div class="desk-connectors-actions">
        <Button variant="danger" @click="disconnect">Disconnect</Button>
        <Button variant="secondary" @click="disconnectOpen = false">Cancel</Button>
      </div>
    </Dialog>
  </main>
</template>

<style scoped>
.desk-sr-only {
  position: absolute;
  font-size: var(--text-md);
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.desk-connectors {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: var(--content-max);
  margin: 0 auto;
  padding: var(--space-4) var(--gutter-fluid) var(--space-12);
  font-family: var(--font-sans);
  color: var(--color-fg);
}
p {
  margin: 0;
}
.desk-connectors-body {
  padding: var(--space-2) var(--panel-pad, var(--space-4));
}
.desk-connectors-body > * + * {
  margin-top: var(--space-3);
}
.desk-connectors-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  font-size: var(--text-sm);
}
.desk-connectors-grid {
  inline-size: 100%;
  max-width: none;
  margin-inline: 0;
  align-items: start;
}
.desk-connectors-status {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: var(--space-1) var(--space-3);
  margin: 0;
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
}
.desk-connectors-status dt {
  font-size: var(--text-xs);
  line-height: var(--leading-xs);
  font-weight: 600;
  letter-spacing: var(--tracking-wide);
  text-transform: uppercase;
  color: var(--color-fg-muted);
}
.desk-connectors-status dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.desk-status-error {
  padding-inline-start: var(--space-2);
  border-inline-start: var(--space-1) solid var(--color-critical);
}
.desk-status-connected {
  padding-inline-start: var(--space-2);
  border-inline-start: var(--space-1) solid var(--color-accent);
}
.desk-connectors-muted {
  font-size: var(--text-sm);
  color: var(--color-fg-muted);
}
.desk-connectors-error {
  color: var(--color-critical);
}
.desk-connectors-table,
.desk-connectors-actions {
  display: flex;
  gap: var(--space-3);
  align-items: end;
  flex-wrap: wrap;
}
.help-link {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  min-height: var(--target-min);
  color: var(--color-fg);
  font-size: var(--text-sm);
  text-decoration: underline;
}
@media (min-width: 1024px) {
  .help-link {
    min-height: 24px;
  }
}
</style>
