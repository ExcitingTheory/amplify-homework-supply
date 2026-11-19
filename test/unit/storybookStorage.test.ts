import { afterEach, describe, expect, it, vi } from 'vitest';
import { getUrl, uploadData } from '../../.storybook/__mocks__/aws-amplify-storage.js';
import getCachedUrl from '../../src/utils/getCachedUrl.js';
import { Cache } from 'aws-amplify/utils';

vi.mock('aws-amplify/storage', () => import('../../.storybook/__mocks__/aws-amplify-storage.js'));
vi.mock('aws-amplify/utils', () => ({
  Cache: {
    getItem: vi.fn().mockResolvedValue(null),
    setItem: vi.fn(),
  },
}));

describe('Storybook storage getUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an expiry for all supported URL sources', async () => {
    const now = new Date('2026-01-21T12:00:00Z').getTime();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-pdf');
    await uploadData({ path: 'recording.mp3', data: new Blob(['audio']) }).result;

    for (const [path, href] of [
      ['recording.mp3', 'data:application/octet-stream;base64,YXVkaW8='],
      ['data:image/png;base64,abc', 'data:image/png;base64,abc'],
      ['/story-mocks/image.png', '/story-mocks/image.png'],
      ['document.pdf', 'blob:mock-pdf'],
      ['protected/image.png', 'protected/image.png'],
    ]) {
      const result = await getUrl({ path, options: { expiresIn: 3600 } });
      expect(result.url.href).toBe(href);
      expect(result.expiresAt.getTime()).toBe(now + 3_600_000);
    }

    const defaultResult = await getUrl({ path: 'image.png' });
    expect(defaultResult.expiresAt.getTime()).toBe(now + 900_000);
  });

  it('allows the real cached URL utility to cache a Storybook storage response', async () => {
    const now = new Date('2026-01-21T12:00:00Z').getTime();
    vi.spyOn(Date, 'now').mockReturnValue(now);

    await expect(getCachedUrl('protected/image.png')).resolves.toBe('protected/image.png');
    expect(Cache.setItem).toHaveBeenCalledWith(
      'getCachedUrl_v3_protected/image.png',
      'protected/image.png',
      { expires: now + 3_540_000 },
    );
  });
});
