import { describe, it, expect } from 'vitest';
import {
  buildSlackDebugMessage,
  escapeSlack,
  sanitizeSnapshot,
  summarizeSnapshot,
} from '../supportReport';
import type { StateSnapshot } from '../StateSnapshot';

function snapshot(overrides: Partial<StateSnapshot> = {}): StateSnapshot {
  return {
    timestamp: '2026-11-25T13:00:00.000Z',
    version: '1.0.0',
    environment: {
      url: 'https://www.homework.supply/en/units',
      userAgent: 'Mozilla/5.0',
      platform: 'MacIntel',
      screenSize: { width: 1440, height: 900 },
    },
    localStorage: {
      'CognitoIdentityServiceProvider.abc.user.refreshToken': 'refresh-secret',
      'CognitoIdentityServiceProvider.abc.LastAuthUser': 'user',
      'aws.cognito.identity-id.us-east-1:pool': 'us-east-1:id',
      'debug-mode-enabled': 'true',
    },
    sessionStorage: { 'some-session-key': 'x', theme: 'dark' },
    componentTree: null,
    logs: null,
    dataStore: { units: [{}, {}], grades: [{}] },
    contexts: { auth: { user: 'u', tokens: 'secret' }, unit: { id: 'u1' } },
    performance: null,
    errors: [{ message: 'Boom <!channel>' }],
    ...overrides,
  } as unknown as StateSnapshot;
}

describe('sanitizeSnapshot', () => {
  it('redacts Cognito tokens and auth contexts but keeps other values', () => {
    const s = sanitizeSnapshot(snapshot());
    expect(Object.values(s.localStorage).filter((v) => v === '[REDACTED]')).toHaveLength(3);
    expect(s.localStorage['debug-mode-enabled']).toBe('true');
    expect(s.sessionStorage['some-session-key']).toBe('[REDACTED]');
    expect(s.sessionStorage.theme).toBe('dark');
    expect((s.contexts.auth as Record<string, unknown>).tokens).toBe('[REDACTED]');
    expect(s.contexts.unit).toEqual({ id: 'u1' });
    expect(JSON.stringify(s)).not.toContain('refresh-secret');
  });
});

describe('summarizeSnapshot', () => {
  it('keeps only a small summary', () => {
    const summary = summarizeSnapshot(snapshot());
    expect(summary).toMatchObject({
      pageUrl: 'https://www.homework.supply/en/units',
      screen: '1440x900',
      errorCount: 1,
      dataCounts: 'units:2, grades:1',
    });
    expect(JSON.stringify(summary)).not.toContain('refresh-secret');
  });
});

describe('buildSlackDebugMessage', () => {
  const reporter = { sub: 'sub-1', groups: ['Learners'] };

  it('escapes user text so it cannot mention the channel or add links', () => {
    expect(escapeSlack('<!channel> & <https://x|y>')).toBe('&lt;!channel&gt; &amp; &lt;https://x|y&gt;');
    const payload = buildSlackDebugMessage(
      {
        summary: summarizeSnapshot(snapshot()),
        description: 'Help <!here>',
        contact: '<mailto:a@b.c|me>',
      },
      reporter,
    );
    const text = JSON.stringify(payload);
    expect(text).not.toContain('<!here>');
    expect(text).not.toContain('<!channel>');
    expect(text).not.toContain('<mailto:');
    expect(text).toContain('No artifact uploaded');
  });

  it('keeps every text object under the Slack limit', () => {
    const payload = buildSlackDebugMessage(
      { summary: summarizeSnapshot(snapshot()), description: '&'.repeat(5000) },
      reporter,
    ) as { blocks: Array<{ text?: { text: string } }> };
    for (const block of payload.blocks) {
      if (block.text) expect(block.text.text.length).toBeLessThanOrEqual(3000);
    }
  });

  it('links a validated artifact', () => {
    const payload = buildSlackDebugMessage(
      {
        summary: summarizeSnapshot(snapshot()),
        artifactKey: 'private/us-east-1:id/debug/diagnostic-1.json',
        artifactUrl: 'https://bucket.s3.us-east-1.amazonaws.com/private/us-east-1%3Aid/debug/diagnostic-1.json?X-Amz-Signature=1',
      },
      reporter,
    );
    const text = JSON.stringify(payload);
    expect(text).toContain('|Download JSON>');
    expect(text).toContain('private/us-east-1:id/debug/diagnostic-1.json');
  });
});
