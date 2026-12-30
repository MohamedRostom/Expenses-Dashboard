// @vitest-environment jsdom
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import Dialog from './Dialog.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(
  props: Record<string, unknown> = {},
  body = () => [h('input', { id: 'first' }), h('button', { id: 'last' }, 'ok')],
) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const open = ref(false);
  const closed = { n: 0 };
  createApp(
    defineComponent(
      () => () =>
        h('div', [
          h('button', { id: 'opener' }, 'open'),
          h(Dialog, { open: open.value, title: 'T', onClose: () => closed.n++, ...props }, body),
        ]),
    ),
  ).mount(host);
  return { open, closed };
}
const dlg = () => document.querySelector<HTMLElement>('.desk-dialog');
const key = (k: string, shiftKey = false) =>
  new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true });

describe('Dialog', () => {
  it('is a modal dialog', async () => {
    const { open } = mount();
    open.value = true;
    await nextTick();
    expect(dlg()?.getAttribute('role')).toBe('dialog');
    expect(dlg()?.getAttribute('aria-modal')).toBe('true');
  });

  it('traps Tab inside', async () => {
    const { open } = mount();
    open.value = true;
    await nextTick();
    await nextTick();
    const last = document.getElementById('last')!;
    const first = document.getElementById('first')!;
    last.focus();
    const ev = key('Tab');
    last.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    first.dispatchEvent(key('Tab', true));
    expect(document.activeElement).toBe(last);
  });

  it('wraps Shift+Tab from something that is not in the tab order, such as a focused heading', async () => {
    const { open } = mount({}, () => [
      h('h3', { id: 'count', tabindex: '-1' }, '1 of 6'),
      h('button', { id: 'last' }, 'ok'),
    ]);
    open.value = true;
    await nextTick();
    await nextTick();
    const heading = document.getElementById('count')!;
    heading.focus();
    const ev = key('Tab', true);
    heading.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.getElementById('last'));
  });

  it('Esc closes', async () => {
    const { open, closed } = mount();
    open.value = true;
    await nextTick();
    dlg()!.dispatchEvent(key('Escape'));
    expect(closed.n).toBe(1);
  });

  it('returns focus to the opener', async () => {
    const { open } = mount();
    const opener = document.getElementById('opener')!;
    opener.focus();
    open.value = true;
    await nextTick();
    await nextTick();
    open.value = false;
    await nextTick();
    expect(document.activeElement).toBe(opener);
  });

  it.each(['center', 'bottom', 'side', 'popup'])('placement %s sets its class', async (p) => {
    const { open } = mount({ placement: p });
    open.value = true;
    await nextTick();
    expect(dlg()!.classList.contains(`desk-dialog--${p}`)).toBe(true);
  });

  it('defaults to center', async () => {
    const { open } = mount();
    open.value = true;
    await nextTick();
    expect(dlg()!.classList.contains('desk-dialog--center')).toBe(true);
  });

  it("placement 'sheet' is a bottom sheet on phones and a side panel from 1024", async () => {
    const { open } = mount({ placement: 'sheet' });
    open.value = true;
    await nextTick();
    expect(dlg()!.className).toContain('desk-dialog--sheet');
    expect(document.querySelector('.desk-dialog-backdrop')!.className).toContain(
      'desk-dialog-backdrop--sheet',
    );
  });

  it('closable: a Close button emits close and takes the first focus', async () => {
    const { open, closed } = mount({ closable: true });
    open.value = true;
    await nextTick();
    await nextTick();
    const close = dlg()!.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    expect(document.activeElement).toBe(close);
    close.click();
    expect(closed.n).toBe(1);
  });

  it('has no Close button unless asked', async () => {
    const { open } = mount();
    open.value = true;
    await nextTick();
    expect(dlg()!.querySelector('[aria-label="Close"]')).toBeNull();
  });
});
