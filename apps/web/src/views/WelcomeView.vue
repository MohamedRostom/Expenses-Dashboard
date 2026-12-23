<script setup lang="ts">
import DeskLogo from '../components/DeskLogo.vue';

const features = [
  {
    term: 'More than one currency',
    text: 'Enter the amount in the currency you paid in. Desk keeps it and converts it to your own currency at the European Central Bank rate. If there is no rate for that currency, you can enter one.',
  },
  {
    term: 'Monthly budgets',
    text: 'Set a budget per category and see what is left, what is over, and how the year compares.',
  },
  {
    term: 'Notion, if you want it',
    text: 'Keep a Notion table and Desk in step, in one direction or both.',
  },
  {
    term: 'Phone capture',
    text: 'Send an expense from an iPhone Shortcut or an Android automation without opening the app.',
  },
];
</script>

<template>
  <main class="welcome-view">
    <section class="welcome-intro surface">
      <DeskLogo />
      <h1>Track what you spend, at home and abroad</h1>
      <p>
        Desk is an expense tracker. Add what you spend, set a budget for each category, and see how
        much is left this month. You can also sync your expenses with Notion or send them from your
        phone.
      </p>
      <div class="welcome-actions">
        <router-link to="/register" class="cta cta--primary">Create an account</router-link>
        <router-link to="/login" class="cta">Sign in</router-link>
      </div>
    </section>

    <section class="welcome-features surface" aria-labelledby="welcome-features-h">
      <h2 id="welcome-features-h">What Desk does</h2>
      <dl>
        <div v-for="f in features" :key="f.term">
          <dt>{{ f.term }}</dt>
          <dd>{{ f.text }}</dd>
        </div>
      </dl>
    </section>

    <section class="welcome-data surface" aria-labelledby="welcome-data-h">
      <h2 id="welcome-data-h">Your data</h2>
      <p>
        If you sign in with Google, Desk uses your email address and Google account ID to sign you
        in, and nothing else. Connecting a mail or calendar account is a separate, optional step
        that isn't available to everyone yet, and Desk only reads from it. Desk doesn't sell your
        data or use it for advertising. You can export your data or delete your account at any time
        in Settings.
      </p>
    </section>

    <nav class="welcome-about" aria-label="About Desk">
      <router-link to="/help">Help</router-link>
      <router-link to="/privacy">Privacy policy</router-link>
    </nav>
  </main>
</template>

<style scoped>
.welcome-view {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;
  box-sizing: border-box;
  max-width: var(--content-max);
  margin: 0 auto;
  padding: var(--space-6) var(--gutter-fluid) var(--space-12);
  font-family: var(--font-sans);
  color: var(--color-fg);
  overflow-wrap: anywhere;
}
.surface {
  padding: var(--space-5);
}
h1 {
  margin: var(--space-5) 0 var(--space-3);
  font-size: var(--text-2xl);
  line-height: var(--leading-2xl);
  font-weight: 600;
  letter-spacing: var(--tracking-tight);
  text-wrap: balance;
}
h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--text-lg);
  line-height: var(--leading-lg);
  font-weight: 600;
}
p,
dd {
  margin: 0;
  max-width: 65ch;
  line-height: var(--leading-md);
  text-wrap: pretty;
}
.welcome-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  margin-top: var(--space-5);
}
/* Links, not buttons inside links: the Button primary and secondary looks from the same tokens. */
.cta {
  display: inline-flex;
  box-sizing: border-box;
  align-items: center;
  min-height: var(--target-min);
  padding: var(--space-2) var(--space-5);
  border: 1px solid var(--color-fg);
  border-radius: var(--radius-pill);
  font-size: var(--text-sm);
  line-height: var(--leading-sm);
  font-weight: 600;
  color: var(--color-fg);
  text-decoration: none;
}
.cta--primary {
  border-color: transparent;
  background: var(--color-accent);
  color: var(--color-accent-fg);
}
.cta:active {
  transform: translateY(1px);
}
.cta:focus-visible,
.welcome-about a:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
dl {
  margin: 0;
}
dl > div {
  padding-block: var(--space-3);
}
dl > div + div {
  border-top: 1px solid var(--color-border);
}
dt {
  font-weight: 600;
}
dd {
  color: var(--color-fg-muted);
  font-size: var(--text-sm);
}
.welcome-about {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-5);
}
.welcome-about a {
  display: inline-flex;
  align-items: center;
  min-height: var(--target-min);
  color: var(--color-fg);
  text-decoration: underline;
}
@media (min-width: 1024px) {
  .welcome-view {
    grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    grid-template-rows: auto 1fr;
  }
  .welcome-features {
    grid-column: 2;
    grid-row: 1 / 3;
  }
  .welcome-about {
    grid-column: 1 / -1;
  }
  .welcome-about a {
    min-height: 24px;
  }
}
</style>
