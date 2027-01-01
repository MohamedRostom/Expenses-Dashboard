import { DESIGN_IDS } from '@desk/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { availableDesigns, DESIGNS, stylesheet } from './registry.js';

const links = () => [...document.head.querySelectorAll('link[rel="stylesheet"]')];
const ids = (flag: 'dark' | 'glass' | 'ring') => DESIGN_IDS.filter((id) => DESIGNS[id][flag]);

describe('design registry', () => {
  afterEach(() => (document.head.innerHTML = ''));

  it('describes every design id', () => {
    expect(Object.keys(DESIGNS)).toEqual([...DESIGN_IDS]);
    for (const id of DESIGN_IDS) {
      expect(DESIGNS[id].label).not.toBe('');
      expect(DESIGNS[id].blurb).not.toBe('');
    }
    expect(ids('dark')).toEqual(['departures', 'terminal', 'blueprint', 'chalkboard']);
    expect(ids('glass')).toEqual(['glassy', 'focus']);
    expect(ids('ring')).toEqual(['focus', 'instruments']);
    expect(DESIGNS.glassy.load).toBeUndefined();
  });

  it('offers only Glassy and the designs that are built', () => {
    expect(availableDesigns()).toEqual(
      DESIGN_IDS.filter((id) => id === 'glassy' || DESIGNS[id].load),
    );
    expect(availableDesigns()).toContain('ledger');
    expect(availableDesigns()).not.toContain('chalkboard');
  });

  it('resolves once the stylesheet has loaded, and adds it once', async () => {
    let done = false;
    const first = stylesheet('/a.css').then(() => (done = true));
    const again = stylesheet('/a.css');
    await Promise.resolve();
    expect(done).toBe(false);
    expect(links()).toHaveLength(1);
    links()[0]!.dispatchEvent(new Event('load'));
    await Promise.all([first, again]);
    expect(done).toBe(true);
  });

  it('asks again after a failed load', async () => {
    const failed = stylesheet('/b.css');
    links()[0]!.dispatchEvent(new Event('error'));
    await expect(failed).rejects.toThrow('/b.css');
    expect(links()).toHaveLength(0);
    const retry = stylesheet('/b.css');
    expect(links()).toHaveLength(1);
    links()[0]!.dispatchEvent(new Event('load'));
    await expect(retry).resolves.toBeUndefined();
  });
});
