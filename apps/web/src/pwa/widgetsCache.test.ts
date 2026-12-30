import { describe, expect, it } from 'vitest';
import { WIDGETS_CACHE_URL } from './widgetsCache.js';

describe('WIDGETS_CACHE_URL', () => {
  it.each(['/widgets', '/widgets?page=month', '/widgets?page=today'])('matches %s', (path) => {
    expect(WIDGETS_CACHE_URL.test(`https://x${path}`)).toBe(true);
  });

  it.each(['/widgets/types', '/widgets/refresh', '/widgets/order'])('does not match %s', (path) => {
    expect(WIDGETS_CACHE_URL.test(`https://x${path}`)).toBe(false);
  });
});
