// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, h, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import EmptyState from './EmptyState.vue';

describe('EmptyState', () => {
  it('renders title, description and the action slot', async () => {
    const el = document.createElement('div');
    createApp({
      render: () =>
        h(
          EmptyState,
          { title: 'Nothing', description: 'Add one' },
          { action: () => h('button', 'Go') },
        ),
    }).mount(el);
    await nextTick();
    expect(el.textContent).toContain('Nothing');
    expect(el.textContent).toContain('Add one');
    expect(el.querySelector('button')).not.toBeNull();
  });
});

describe('EmptyState description colour', () => {
  it('uses the ground text token except inside a panel', () => {
    const src = readFileSync(resolve(__dirname, 'EmptyState.vue'), 'utf-8');
    expect(src).toMatch(/\.desk-empty-desc \{[^}]*color: var\(--color-fg-muted-ground\);/);
    expect(src).toMatch(
      /:where\(\.surface\) \.desk-empty-desc \{\s*color: var\(--color-fg-muted\);/,
    );
  });
});
