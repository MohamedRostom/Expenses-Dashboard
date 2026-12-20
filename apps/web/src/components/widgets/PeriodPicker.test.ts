import { createApp, h, nextTick, ref } from 'vue';
import { describe, expect, it } from 'vitest';
import PeriodPicker from './PeriodPicker.vue';

function mount(initial: '1W' | '1M' | '6M' | '1Y' = '1M') {
  const model = ref(initial);
  const el = document.createElement('div');
  // The file's single createApp call (vue/one-component-per-file counts each one); the render keeps the model live.
  createApp({
    render: () =>
      h(PeriodPicker, {
        modelValue: model.value,
        'onUpdate:modelValue': (v: typeof initial) => (model.value = v),
      }),
  }).mount(el);
  return { el, model };
}

describe('PeriodPicker (FR-005)', () => {
  it('is one labelled native radio group of 1W, 1M, 6M, 1Y with the model checked', () => {
    const { el } = mount('6M');
    const group = el.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-label')).toBe('Period');
    const radios = [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual(['1W', '1M', '6M', '1Y']);
    // One shared name is what gives arrow-key movement natively.
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(radios.map((r) => r.checked)).toEqual([false, false, true, false]);
    expect([...el.querySelectorAll('label')].map((l) => l.textContent?.trim())).toEqual([
      '1W',
      '1M',
      '6M',
      '1Y',
    ]);
  });

  it('emits update:modelValue when another radio is chosen', async () => {
    const { el, model } = mount('1M');
    const radio = el.querySelector<HTMLInputElement>('input[value="1Y"]')!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    await nextTick();
    expect(model.value).toBe('1Y');
  });

  it('reflects a model change from outside in the checked radio', async () => {
    const { el, model } = mount('1M');
    model.value = '1W';
    await nextTick();
    const checked = [...el.querySelectorAll<HTMLInputElement>('input')].map((r) => r.checked);
    expect(checked).toEqual([true, false, false, false]);
  });
});
