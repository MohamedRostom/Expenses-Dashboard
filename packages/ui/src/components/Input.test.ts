// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp, nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import Input from './Input.vue';

function mount(props: Record<string, unknown>) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  createApp(Input, props).mount(el);
  return el;
}

describe('Input', () => {
  it('carries an adornment as an attribute, so the label text stays exact', async () => {
    const el = mount({ label: 'Amount', variant: 'amount', adornment: 'EUR' });
    await nextTick();
    expect(el.querySelector('.desk-input-wrap')!.getAttribute('data-adornment')).toBe('EUR');
    expect(el.querySelector('label')!.textContent).toBe('Amount');
  });
  it('is valid by default', async () => {
    const el = mount({ label: 'Amount' });
    await nextTick();
    const input = el.querySelector('input')!;
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });
  it('invalid sets aria-invalid and points aria-describedby at the message', async () => {
    const el = mount({ label: 'Amount', error: 'Enter a number' });
    await nextTick();
    const input = el.querySelector('input')!;
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const id = input.getAttribute('aria-describedby')!;
    expect(id).toBeTruthy();
    expect(el.querySelector(`[id="${id}"]`)!.textContent).toBe('Enter a number');
  });
  it('emits update:modelValue', async () => {
    let got = '';
    const el = document.createElement('div');
    createApp(Input, { 'onUpdate:modelValue': (v: string) => (got = v) }).mount(el);
    const input = el.querySelector('input')!;
    input.value = '42';
    input.dispatchEvent(new Event('input'));
    expect(got).toBe('42');
  });
});

describe('Input placeholder', () => {
  it('is drawn in muted text at full strength', () => {
    const src = readFileSync(resolve(__dirname, 'Input.vue'), 'utf-8');
    expect(src).toMatch(
      /\.desk-input::placeholder\s*\{\s*color: var\(--color-fg-muted\);\s*opacity: 1;/,
    );
  });
});
