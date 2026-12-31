import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const rule = (s: string, sel: string) => s.split(sel + ' {')[1]?.split('}')[0] ?? '';

describe('ADR-0008 shapes (widgets)', () => {
  it('the frame is a glass surface at the panel radius', () => {
    const s = src('./WidgetFrame.vue');
    expect(s).toContain('desk-widget-frame surface');
    expect(rule(s, '.desk-widget-frame')).not.toMatch(/border-radius/);
  });
  it('the unit segmented control is pills', () => {
    expect(rule(src('./WeatherSettings.vue'), '.desk-weather-unit label')).toContain(
      '--radius-pill',
    );
  });
  it('place options and the frame menu use the field radius', () => {
    expect(rule(src('./PlacePicker.vue'), '.desk-place-option')).toContain('--radius-field');
    expect(rule(src('./WidgetFrame.vue'), '.desk-widget-menu-items')).toContain('--radius-field');
  });
  it('no old small radii remain', () => {
    for (const f of ['./WidgetFrame.vue', './PlacePicker.vue', './WeatherSettings.vue'])
      expect(src(f)).not.toMatch(/--radius-(sm|md|lg)\b/);
  });
});

describe('widgets at a glance, review fixes (source rules)', () => {
  const forced = (s: string) => s.split('@media (forced-colors: active)').slice(1).join('');
  it('rain and range bars stay visible in forced colours', () => {
    const rain = src('./RainUvWidget.vue');
    expect(rule(rain, '.desk-rain-bar span')).toContain('forced-color-adjust: none');
    expect(rule(forced(rain), '.desk-rain-bar')).toContain('outline: 1px solid CanvasText');
    expect(rule(forced(src('./RangeBar.vue')), '.desk-range-bar')).toContain(
      'outline: 1px solid CanvasText',
    );
  });
  it('the world clock rows sit close enough for three "tomorrow" cities', () => {
    expect(rule(src('./WorldClockWidget.vue'), '.desk-clock')).toContain('gap: var(--space-1)');
  });
  it('the place wraps whole, and a two-line title keeps air above "as of"', () => {
    const s = src('./WidgetFrame.vue');
    expect(rule(s, '.desk-widget-subtitle')).toContain('display: inline-block');
    const title = rule(
      s,
      '*/\n.desk-widget-frame:not(.desk-widget-frame--compact) .desk-widget-title',
    );
    expect(title).toContain('min-block-size: 1.75rem');
    expect(title).toContain('padding-block-end: calc(var(--space-1) * 1.5)');
    expect(rule(s, '.desk-widget-subtitle')).not.toContain('margin');
  });
});
