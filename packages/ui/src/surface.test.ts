import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'surface.css'), 'utf-8');
const blockOf = (selector: string) => {
  const i = css.indexOf(selector);
  expect(i, `${selector} present`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf('}', i));
};

describe('.surface (T012, DESIGN.md Glass, ADR-0008)', () => {
  const base = blockOf('.surface {');
  it('is glass: glass fill, hairline, blur (both prefixes), xl radius, raised shadow', () => {
    expect(base).toContain('var(--color-surface-glass)');
    expect(base).toContain('var(--color-glass-line)');
    expect(base).toContain('backdrop-filter: blur(var(--blur-surface)) saturate(150%)');
    expect(base).toContain('-webkit-backdrop-filter: blur(var(--blur-surface)) saturate(150%)');
    expect(base).toContain('var(--radius-xl)');
    expect(base).toContain('var(--shadow-raised)');
  });
  it('has a strong variant for the sidebar and top bar', () => {
    const strong = blockOf('.surface-strong {');
    expect(strong).toContain('var(--color-surface-glass-strong)');
  });
  it.each([
    '@supports not (backdrop-filter: blur(1px))',
    ":root[data-panels='solid'] .surface",
    '@media (forced-colors: active)',
    '@media (prefers-reduced-transparency: reduce)',
  ])('falls back to opaque raised with no blur under %s', (sel) => {
    const i = css.indexOf(sel);
    expect(i).toBeGreaterThanOrEqual(0);
    const rule = css.slice(i, css.indexOf('}', css.indexOf('}', i) + 1) + 1);
    expect(rule).toContain('var(--color-surface-raised)');
    expect(rule).toContain('backdrop-filter: none');
    expect(rule).toContain('-webkit-backdrop-filter: none');
    expect(rule).toContain('--glass-edge: 0 0 #0000');
    expect(rule).not.toContain('--color-glass-sheen');
  });
});

describe('still light (glass motion): sheen behind the content, edge on the top left', () => {
  const flat = css.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')');
  const base = blockOf('.surface {');
  it('layers the sheen over the fill and appends the edge to the shadow', () => {
    expect(base).toContain(
      'linear-gradient(135deg, var(--color-glass-sheen), transparent 45%), var(--color-surface-glass)',
    );
    expect(base).toContain('--glass-edge: inset 1px 1px 0 var(--color-glass-edge)');
    expect(base).toContain('box-shadow: var(--shadow-raised), var(--glass-edge)');
  });
  it('scales the sheen with the panel opacity', () => {
    expect(flat).toContain(
      'color-mix(in srgb, var(--color-glass-sheen) calc(var(--panel-opacity, 1) * 100%), transparent)',
    );
  });
  it('uses no pseudo-element and never positions a surface (the bars are fixed)', () => {
    expect(css).not.toMatch(/::(before|after)/);
    for (const rule of css.match(/[^{}]+\{[^{}]*\bposition:[^{}]*\}/g) ?? [])
      expect(rule.split('{')[0]).not.toMatch(/\.surface(?![-\w])|\.surface-strong/);
  });
});

describe('panel opacity (Settings slider, --panel-opacity on <html>, 0 to 1)', () => {
  const at = css.indexOf('@supports (background: color-mix(');
  const block = css
    .slice(at, css.indexOf('@supports not (backdrop-filter'))
    .replace(/\s+/g, ' ')
    .replace(/\( /g, '(')
    .replace(/ \)/g, ')');
  it('scales the fill and the blur, unset = 1 (the glass as designed)', () => {
    expect(at).toBeGreaterThanOrEqual(0);
    for (const glass of ['--color-surface-glass', '--color-surface-glass-strong'])
      expect(block).toContain(
        `color-mix(in srgb, var(${glass}) calc(var(--panel-opacity, 1) * 100%), transparent)`,
      );
    for (const prop of ['-webkit-backdrop-filter', 'backdrop-filter'])
      expect(block).toContain(
        `${prop}: blur(calc(var(--blur-surface) * var(--panel-opacity, 1))) saturate(calc(1 + 0.5 * var(--panel-opacity, 1)))`,
      );
  });
  it('sits before every opaque fallback, so solid, forced colours and reduced transparency still win', () => {
    for (const sel of [
      '@supports not (backdrop-filter: blur(1px))',
      ":root[data-panels='solid'] .surface",
      '@media (forced-colors: active)',
      '@media (prefers-reduced-transparency: reduce)',
    ])
      expect(css.indexOf(sel)).toBeGreaterThan(at);
  });
});

describe('hover lift (glass motion): tiles and widget frames', () => {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');
  const hover = flat.slice(flat.indexOf('@media (hover: hover)'));
  it('surface-lift moves only under (hover: hover), by `translate`, 1px', () => {
    expect(hover).toMatch(/^@media \(hover: hover\) \{ \.surface-lift:where\(:hover\) \{/);
    expect(hover).toContain('translate: 0 -1px;');
    expect(flat.match(/translate: /g)).toHaveLength(1);
    // Never `transform`, which belongs to the list glide.
    expect(hover).not.toContain('transform:');
  });
  it('deepens the shadow and brightens the border through tokens, so each variant keeps its ring', () => {
    const rule = hover.slice(0, hover.indexOf('}'));
    expect(rule).toContain('--shadow-raised: var(--shadow-lift);');
    expect(rule).toContain('--color-glass-line: var(--color-glass-edge);');
    expect(rule).not.toContain('box-shadow:');
  });
  it('transitions over --motion-fast, and a moving widget still glides', () => {
    const base = blockOf('.surface-lift {');
    expect(base).toContain('translate var(--motion-fast)');
    expect(base).toContain('box-shadow var(--motion-fast)');
    expect(blockOf('.surface-lift.desk-list-move {')).toContain(
      'transform var(--motion-base) var(--ease-standard)',
    );
  });
});

describe('hover under reduced motion and the opaque fallbacks', () => {
  const flat = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ');

  it('moves a hovered panel only when motion is welcome', () => {
    expect(flat).toContain(
      '@media (hover: hover) and (prefers-reduced-motion: no-preference) { .surface-lift:where(:hover) { translate: 0 -1px; } }',
    );
    expect(flat.match(/translate: 0 -1px/g)).toHaveLength(1);
  });

  const keep = '.surface-lift:where(:hover) { --color-glass-line: inherit; }';
  it.each([
    ['solid panels', `:root[data-panels='solid'] ${keep}`],
    ['no backdrop-filter', `@supports not (backdrop-filter: blur(1px)) { ${keep} }`],
    ['forced colours', `@media (forced-colors: active) { ${keep} }`],
    ['reduced transparency', `@media (prefers-reduced-transparency: reduce) { ${keep} }`],
  ])('leaves the border line alone under %s, after the hover rule', (_name, rule) => {
    expect(flat).toContain(rule);
    expect(flat.indexOf(rule)).toBeGreaterThan(
      flat.indexOf('--color-glass-line: var(--color-glass-edge);'),
    );
  });
});
