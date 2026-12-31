import { describe, expect, it, vi } from 'vitest';
import { getWidgets } from '../api/widgets.js';
import { apiFetch } from '../api/client.js';
import { WIDGETS_CACHE_URL } from './widgetsCache.js';

vi.mock('../api/client.js', () => ({ apiFetch: vi.fn() }));

describe('WIDGETS_CACHE_URL', () => {
  it.each(['/widgets', '/widgets?page=month', '/widgets?page=today'])('matches %s', (path) => {
    expect(WIDGETS_CACHE_URL.test(`https://x${path}`)).toBe(true);
  });

  it.each(['/widgets/types', '/widgets/refresh', '/widgets/order'])('does not match %s', (path) => {
    expect(WIDGETS_CACHE_URL.test(`https://x${path}`)).toBe(false);
  });

  it('matches what getWidgets asks for, except a fresh read', async () => {
    await getWidgets('month');
    await getWidgets('month', { fresh: true });
    const urls = vi.mocked(apiFetch).mock.calls.map(([path]) => `https://x${path}`);
    expect(urls).toEqual(['https://x/widgets?page=month', 'https://x/widgets?page=month&fresh=1']);
    expect(urls.map((u) => WIDGETS_CACHE_URL.test(u))).toEqual([true, false]);
  });
});
