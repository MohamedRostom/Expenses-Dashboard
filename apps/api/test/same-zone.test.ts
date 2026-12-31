import { sameZone } from '../src/services/widget-figures.js';

describe('sameZone', () => {
  it('knows the old and the new name of a zone as one', () => {
    expect(sameZone('Asia/Calcutta', 'Asia/Kolkata')).toBe(true);
    expect(sameZone('Europe/London', 'Europe/London')).toBe(true);
  });

  it('keeps zones apart that only share today’s offset', () => {
    expect(sameZone('Europe/London', 'Europe/Lisbon')).toBe(false);
  });

  it('compares the text of a zone it cannot read, without throwing', () => {
    expect(sameZone('Not/AZone', 'Europe/London')).toBe(false);
    expect(sameZone('Not/AZone', 'Not/AZone')).toBe(true);
  });
});
