<script setup lang="ts">
import { onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { PROVIDER_PRIVACY_TEXT } from '@desk/contracts';

const SECTIONS = [
  { id: 'google', title: 'Sign in with Google' },
  { id: 'notion', title: 'Connect Notion' },
  { id: 'capture', title: 'Send expenses from your phone' },
  { id: 'mail-calendar', title: 'Mail and calendar accounts' },
  { id: 'no-account', title: 'Things that need no account' },
  { id: 'stuck', title: 'Still stuck' },
];

const captureExample = JSON.stringify(
  { amount: '4.50', currency: 'GBP', description: 'Coffee', category: 'Eating out' },
  null,
  2,
);

const revoke = [
  ['Google', PROVIDER_PRIVACY_TEXT.google.revoke],
  ['Microsoft', PROVIDER_PRIVACY_TEXT.microsoft.revoke],
  ['Other providers', PROVIDER_PRIVACY_TEXT.standards.revoke],
] as const;

const route = useRoute();
const router = useRouter();

// The router has no scrollBehavior, so this page scrolls to and focuses its own sections.
function show(id: string) {
  if (!SECTIONS.some((s) => s.id === id)) return;
  const section = document.getElementById(id);
  section?.scrollIntoView();
  section?.querySelector('h2')?.focus({ preventScroll: true });
}
// Called directly too: pressing the same link twice leaves the hash unchanged.
function go(id: string) {
  void router.push({ hash: `#${id}` });
  show(id);
}
watch(
  () => route.hash,
  (hash) => show(hash.slice(1)),
);
// The router keeps the last page's scroll position, so start at the top unless a section is asked for.
onMounted(() => (route.hash ? show(route.hash.slice(1)) : window.scrollTo(0, 0)));
</script>

<template>
  <main class="help-view surface">
    <h1>Help</h1>
    <p>
      How to sign in with Google, and how to connect Notion, your phone, and your mail and calendar.
    </p>
    <nav aria-label="On this page">
      <ul>
        <li v-for="s in SECTIONS" :key="s.id">
          <a class="standalone" :href="`#${s.id}`" @click.exact.prevent="go(s.id)">{{ s.title }}</a>
        </li>
      </ul>
    </nav>

    <section id="google">
      <h2 tabindex="-1">Sign in with Google</h2>
      <ol>
        <li>On the sign-in page, choose Continue with Google.</li>
        <li>Pick your Google account.</li>
        <li>You come back to Desk, signed in.</li>
      </ol>
      <p>
        Desk asks only for your basic profile and email address. This does not give it your Gmail or
        your Google Calendar. If you already have a Desk account with the same email address, you
        are signed in to that account.
      </p>
      <p>
        If Google's screen shows a web address instead of the name Desk, that is expected while
        Google reviews the app.
      </p>
      <p>
        To stop using it, remove Desk at
        <a href="https://myaccount.google.com/permissions" rel="noopener noreferrer"
          >myaccount.google.com/permissions</a
        >. That does not delete your Desk account. You can delete it in Settings.
      </p>
    </section>

    <section id="notion">
      <h2 tabindex="-1">Connect Notion</h2>
      <ol>
        <li>Open Settings, then Notion sync, and press Connect Notion.</li>
        <li>In Notion, choose your workspace and the pages Desk may use.</li>
        <li>Back in Desk, choose a Sync direction.</li>
        <li>
          Choose your table and press Link table, or press Create Expenses table in Notion. The
          second button is called Create a new table when Desk can already use one of your tables.
        </li>
      </ol>
      <h3>Sync direction</h3>
      <dl>
        <dt>Desk to Notion only</dt>
        <dd>
          Desk writes your expenses to Notion. Changes made in Notion don't come back, and a later
          sync writes the Desk version over them.
        </dd>
        <dt>Notion to Desk only</dt>
        <dd>
          Desk reads expenses from Notion. Changes made in Desk aren't sent, and a later sync writes
          the Notion version over your changes to a synced expense.
        </dd>
        <dt>Both ways</dt>
        <dd>
          Changes go in both directions. If both sides changed the same expense, the newer edit
          wins.
        </dd>
      </dl>
      <p>
        To change the direction later, choose a new one and press Link table. Desk syncs about every
        five minutes, or press Sync now.
      </p>
      <h3>Deleting</h3>
      <ul>
        <li>
          Delete in Desk: with Desk to Notion only or Both ways, the Notion row goes to Notion's
          trash. With Notion to Desk only, it stays in Notion.
        </li>
        <li>
          Delete in Notion: with Notion to Desk only or Both ways, the expense moves to the Bin in
          Desk. With Desk to Notion only, it stays in Desk and is not added to Notion again.
        </li>
      </ul>
      <p>
        If you use your own table, it needs the expense layout. If columns are missing, Desk says
        which ones it will add. Disconnect stops syncing and keeps your expenses.
      </p>
      <h3>If something goes wrong</h3>
      <dl>
        <dt>No tables are shared with Desk yet.</dt>
        <dd>
          Press Disconnect, then Connect Notion again, and tick the page that holds your table. You
          can also create a new table from Desk.
        </dd>
        <dt>No pages were shared with Desk.</dt>
        <dd>Press Reconnect to choose pages, or create the table from Desk.</dd>
        <dt>
          None of the shared tables has the expense layout. That table doesn't have the expense
          layout. Or a message ending "skipped: no expense layout".
        </dt>
        <dd>Create a new table from Desk, or link a table that holds expenses.</dd>
        <dt>Desk lost access to your Notion workspace.</dt>
        <dd>Press Reconnect Notion.</dd>
        <dt>Desk needs edit access to that table in Notion.</dt>
        <dd>Give Desk edit access to that table in Notion, or link another one.</dd>
        <dt>Notion sync isn't available on this server yet.</dt>
        <dd>There is nothing for you to set up. Your expenses work as usual without Notion.</dd>
      </dl>
    </section>

    <section id="capture">
      <h2 tabindex="-1">Send expenses from your phone</h2>
      <ol>
        <li>Open Settings, then Capture, and press Create capture address.</li>
        <li>Copy the address now. It is shown once.</li>
        <li>Treat it like a password: anyone who has it can add expenses to your account.</li>
      </ol>
      <p>
        On an iPhone, open Shortcuts and add Get Contents of URL. Paste the address, set the method
        to POST and the request body to JSON.
      </p>
      <p>
        On Android, use MacroDroid or any app that can send a web request. Send the same POST with a
        JSON body.
      </p>
      <pre><code>{{ captureExample }}</code></pre>
      <dl>
        <dt><code>amount</code>, required</dt>
        <dd>The amount you paid.</dd>
        <dt><code>currency</code>, required</dt>
        <dd>A three-letter code, such as GBP.</dd>
        <dt><code>description</code>, required</dt>
        <dd>What it was for.</dd>
        <dt><code>date</code>, optional</dt>
        <dd>
          Written as YYYY-MM-DD. Today, in the time zone set in Settings, if you leave it out.
        </dd>
        <dt><code>category</code>, optional</dt>
        <dd>A label of your own. See below.</dd>
        <dt><code>paidWith</code>, optional</dt>
        <dd>
          <code>card</code>, <code>cash</code>, <code>bank_transfer</code> or <code>other</code>. It
          is <code>other</code> if you leave it out.
        </dd>
        <dt><code>id</code>, optional</dt>
        <dd>
          Sending the same id twice adds the expense once. Without an id, the same amount, currency,
          description and date sent twice within the same minute is also added once.
        </dd>
      </dl>
      <p>
        A category label is matched exactly against the labels under Category mapping on the Capture
        page, not against your category names. A label that isn't mapped goes to Other, then appears
        in that list so you can map it for next time.
      </p>
      <p>
        If the address is lost or someone else has it, press Rotate address. The old one stops
        working at once.
      </p>
    </section>

    <section id="mail-calendar">
      <h2 tabindex="-1">Mail and calendar accounts</h2>
      <p>
        This is being introduced gradually. If you don't see Mail and calendar accounts in Settings,
        it isn't on for your account yet.
      </p>
      <h3>Google and Microsoft</h3>
      <ol>
        <li>Open Settings, then Mail and calendar accounts.</li>
        <li>
          Press Connect Calendar or Connect Gmail for Google, or Connect Microsoft. Gmail may not be
          available yet.
        </li>
        <li>Pick your account and approve access.</li>
        <li>Under Calendars shown on Today, tick the ones you want.</li>
      </ol>
      <h3>Yahoo, iCloud, Fastmail and others</h3>
      <ol>
        <li>Press Add another provider and pick a preset, or Other.</li>
        <li>Enter your address.</li>
        <li>
          Enter an app password, which you create in your provider's security settings. Don't use
          your normal password.
        </li>
        <li>Choose mail, calendar or both.</li>
      </ol>
      <p>
        Desk only reads. It can't send, change or delete your mail or events. You can connect up to
        10 accounts.
      </p>
      <h3>Removing access</h3>
      <dl>
        <template v-for="[name, text] in revoke" :key="name">
          <dt>{{ name }}</dt>
          <dd>{{ text }}</dd>
        </template>
      </dl>
    </section>

    <section id="no-account">
      <h2 tabindex="-1">Things that need no account</h2>
      <ul>
        <li>Exchange rates come from the European Central Bank, through Frankfurter.</li>
        <li>Weather comes from Open-Meteo.</li>
        <li>Share prices come from EODHD. They are end-of-day closes, not live prices.</li>
        <li>
          News comes from the Guardian. If you have the News tab, pick your topics in Settings.
        </li>
      </ul>
      <p>
        There is nothing to connect. If one says the source is unreachable, Desk keeps the last
        reading and tries again. The <router-link to="/privacy">privacy policy</router-link> says
        what is sent.
      </p>
    </section>

    <section id="stuck">
      <h2 tabindex="-1">Still stuck</h2>
      <p>
        If you are signed in, use Feedback in Settings. On a wide screen it is in the sidebar.
        Otherwise,
        <a
          href="https://github.com/MohamedRostom/Expenses-Dashboard/issues"
          rel="noopener noreferrer"
          >open an issue</a
        >.
      </p>
    </section>

    <router-link class="standalone back" to="/">Back to Desk</router-link>
  </main>
</template>

<style scoped>
.help-view {
  max-width: 65ch;
  box-sizing: border-box;
  width: calc(100% - 2 * var(--gutter));
  margin: var(--space-8) auto;
  padding: var(--space-5);
  overflow-wrap: anywhere;
}
.help-view p,
.help-view li,
.help-view dd {
  line-height: var(--leading-md);
  text-wrap: pretty;
}
section {
  margin-top: var(--space-5);
  border-top: 1px solid var(--color-border);
}
h1 {
  margin: 0 0 var(--space-3);
  font-size: var(--text-2xl);
  line-height: var(--leading-2xl);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
}
h2 {
  font-size: var(--text-xl);
  line-height: var(--leading-xl);
  font-weight: 600;
  margin-block: var(--space-5) var(--space-2);
}
h2:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
h3 {
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
  margin-block: var(--space-4) var(--space-2);
}
ol,
ul {
  padding-inline-start: var(--space-6);
}
nav ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
dt {
  margin-top: var(--space-3);
  font-weight: 600;
}
dd {
  margin: 0;
}
a {
  color: var(--color-fg);
  text-decoration: underline;
}
pre {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-field);
  white-space: pre-wrap;
}
code {
  font-family: var(--font-mono);
}
.standalone {
  display: flex;
  width: fit-content;
  align-items: center;
  min-height: var(--target-min);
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
