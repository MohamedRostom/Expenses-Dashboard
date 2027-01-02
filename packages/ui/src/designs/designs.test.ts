import { resolve } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf-8');
const designs = readdirSync(new URL('.', import.meta.url)).filter(
  (f) => f.endsWith('.css') && f !== 'options.css',
);

/** Every style rule of a stylesheet as [selector, body], at-rule wrappers looked through. */
function rules(css: string): [string, string][] {
  const out: [string, string][] = [];
  const bare = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  for (const m of bare.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const prelude = m[1]!.trim();
    if (prelude.startsWith('@')) continue;
    for (const selector of prelude.split(/,(?![^(]*\))/)) out.push([selector.trim(), m[2]!]);
  }
  return out;
}

/** What a user's own choice sets on <html>: a design rule declaring these must stand aside. */
const GUARDS: [RegExp, string][] = [
  [/(^|[;{\s])--font-(sans|mono)\s*:/, ':not([data-font])'],
  [/(^|[;{\s])--color-(accent|accent-fg|selection)\s*:/, ':not([data-accent])'],
  [/(^|[;{\s])--radius-[a-z]+\s*:/, ':not([data-corners])'],
  [/(^|[;{\s])--(panel-pad|grid-gap|row-pad)\s*:/, ':not([data-spacing])'],
];

describe('design stylesheets', () => {
  it('has at least the pilot', () => expect(designs).toContain('ledger.css'));

  it.each(designs)('%s only styles its own design and leaves the user choices alone', (file) => {
    const id = file.replace(/\.css$/, '');
    const found = rules(read(`./${file}`));
    expect(found.length).toBeGreaterThan(0);
    for (const [selector, body] of found) {
      expect(selector.startsWith(`:root[data-design='${id}']`), selector).toBe(true);
      for (const [declares, guard] of GUARDS)
        if (declares.test(body)) expect(selector, `${selector} needs ${guard}`).toContain(guard);
    }
  });

  // tokens.css gives these two scenes their own muted ink, which a design's own must not beat.
  it.each(designs)('%s leaves Daylight and City lights their own muted text', (file) => {
    for (const [selector, body] of rules(read(`./${file}`)))
      if (/(^|[;{\s])--color-fg-muted\s*:/.test(body))
        for (const scene of ['daylight', 'city-lights'])
          expect(selector.replace(/\s/g, '')).toContain(`:not([data-motion='${scene}'])`);
  });

  // A tab is a box that shows when hovered or focused: squaring it must yield to the chosen corners.
  it.each(designs)('%s squares a tab only where no corners were chosen', (file) => {
    for (const [selector, body] of rules(read(`./${file}`)))
      if (selector.includes('.desk-tab') && /border-radius\s*:\s*0/.test(body))
        expect(selector).toContain(':not([data-corners])');
  });
});

describe('corners and spacing (options.css)', () => {
  const found = new Map(rules(read('./options.css')));

  it('squares every radius token and rounds the panel and field ones, over any design', () => {
    const square = found.get(":root:root[data-corners='square']")!;
    for (const name of ['sm', 'md', 'lg', 'xl', 'pill', 'field'])
      expect(square).toContain(`--radius-${name}: 0px;`);
    const round = found.get(":root:root[data-corners='round']")!;
    expect(round).toContain('--radius-xl: 28px;');
    expect(round).toContain('--radius-field: 14px;');
  });

  it('tightens padding and gaps without touching the touch target', () => {
    const compact = found.get(":root:root[data-spacing='compact']")!;
    expect(compact).toContain('--panel-pad: var(--space-3);');
    expect(compact).toContain('--grid-gap: var(--space-3);');
    expect(compact).toContain('--row-pad: var(--space-1);');
    expect(compact).not.toContain('--target-min');
  });

  // Unset (comfortable), every use falls back to the value it had before the token.
  it.each([
    ['../components/Tile.vue', 'padding: var(--panel-pad, var(--space-4));'],
    ['../components/DataTable.vue', 'padding: var(--row-pad, var(--space-2)) var(--space-3);'],
    ['../components/PanelFrame.vue', 'margin-inline: var(--panel-pad, var(--space-4));'],
    ['../layout.css', 'gap: var(--grid-gap, var(--space-6));'],
    [
      '../../../../apps/web/src/components/widgets/WidgetFrame.vue',
      'padding: calc(var(--panel-pad, var(--space-4)) - var(--space-1));',
    ],
    [
      '../../../../apps/web/src/components/widgets/WidgetStrip.vue',
      'gap: calc(var(--grid-gap, var(--space-4)) - var(--space-1));',
    ],
    ['../../../../apps/web/src/views/MonthView.vue', 'gap: var(--grid-gap, var(--space-4));'],
    ['../../../../apps/web/src/views/TodayView.vue', 'gap: var(--grid-gap, var(--space-6));'],
  ])('%s keeps its own default', (file, declaration) => {
    expect(read(file)).toContain(declaration);
  });

  // Every panel's body is inset as its heading is (PanelFrame), or compact spacing leaves them apart.
  it.each([
    '../../../../apps/web/src/components/today/CalendarPanel.vue',
    '../../../../apps/web/src/components/today/InboxPanel.vue',
    '../../../../apps/web/src/views/CaptureView.vue',
    '../../../../apps/web/src/views/ConnectionsView.vue',
    '../../../../apps/web/src/views/ConnectorsView.vue',
    '../../../../apps/web/src/views/ImportView.vue',
    '../../../../apps/web/src/views/NewsView.vue',
    '../../../../apps/web/src/views/OnboardingView.vue',
    '../../../../apps/web/src/views/SettingsView.vue',
  ])('%s insets its panel body with the panel padding', (file) => {
    expect(read(file)).toMatch(/padding[^;\n]*var\(--panel-pad, var\(--space-4\)\)/);
  });
});

// The selected tab's faint fill alone is under 3:1 in the dark theme of these four.
it.each(['mosaic', 'calendar', 'instruments', 'transit'])('%s rings the selected tab', (id) => {
  expect(readFileSync(resolve(__dirname, `${id}.css`), 'utf-8')).toMatch(
    new RegExp(
      String.raw`:root\[data-design='${id}'\] \.desk-tab\.selected \{\s*box-shadow: inset 0 0 0 1px var\(--color-`,
    ),
  );
});
