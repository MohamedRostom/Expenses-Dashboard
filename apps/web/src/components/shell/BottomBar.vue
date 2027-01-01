<script setup lang="ts">
import NavItems from './NavItems.vue';
</script>

<template>
  <div class="desk-bottom-bar surface surface-strong" data-testid="bottom-bar">
    <NavItems>
      <template #middle>
        <!-- Plain <a>: Month already owns /add as the current item (isCurrent), so Add never marks itself. -->
        <RouterLink v-slot="{ href, navigate }" to="/add" custom>
          <a :href="href" class="bottom-add" @click="navigate">
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M12 5v14M5 12h14" />
            </svg>
            <span class="nav-label">Add</span>
          </a>
        </RouterLink>
      </template>
    </NavItems>
  </div>
</template>

<style scoped>
/* Floating pill bar below 1024px; the sidebar takes over from there. */
@media (max-width: 1023px) {
  .desk-bottom-bar {
    position: fixed;
    z-index: 10;
    left: 50%;
    bottom: calc(var(--space-4) + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    box-sizing: border-box;
    width: calc(100% - 2 * var(--space-4));
    max-width: 24rem;
    padding: var(--space-2);
    border-radius: var(--radius-pill);
    box-shadow: var(--shadow-overlay), var(--glass-edge);
  }
  /* Seven narrow cells: panel corners would cut the selected highlight in under "Settings". */
  .desk-bottom-bar:has(.nav-items > :nth-child(7)) :deep(.nav-item) {
    border-radius: var(--radius-lg);
  }
  /* Label widths depend on the device's font: a cell is never narrower than its own label, and the
   * others share what is left. */
  .desk-bottom-bar:has(.nav-items > :nth-child(7)) :deep(.nav-items > *) {
    box-sizing: border-box;
    min-width: min-content;
    padding-inline: calc(var(--space-1) / 4);
  }
}
/* At 320 px six cells share 272 px; the bar's padding and the gaps are what give them the 44 px target. */
@media (max-width: 359px) {
  .desk-bottom-bar {
    padding: var(--space-1);
  }
  .desk-bottom-bar .nav-items {
    gap: 0;
  }
}
/* Seven cells need nearly the whole width for that: at 320 px they get 312 px. */
@media (max-width: 399px) {
  .desk-bottom-bar:has(.nav-items > :nth-child(7)) {
    padding-block: var(--space-1);
    width: calc(100% - 2 * var(--space-1));
    padding-inline: 0;
    border-radius: calc(var(--radius-field) + var(--space-1));
  }
  .desk-bottom-bar:has(.nav-items > :nth-child(7)) .nav-items {
    gap: 0;
  }
}
@media (min-width: 1024px) {
  .desk-bottom-bar {
    display: none;
  }
}
/* The centre Add: the one filled control in the bar, a labelled link as tall as a nav item. */
.bottom-add {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  min-width: 0;
  min-height: var(--target-min);
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  color: var(--color-accent-fg);
  font-size: var(--text-xs);
  font-weight: 600;
  text-decoration: none;
  touch-action: manipulation;
}
.bottom-add svg {
  width: var(--space-5);
  height: var(--space-5);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.bottom-add:focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}
</style>
