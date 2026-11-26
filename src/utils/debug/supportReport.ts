/**
 * Support diagnostic reports
 *
 * Shared by the Debug Panel (client) and the sendDebugReport server action:
 * - sanitizeSnapshot: strips auth tokens and credentials before a snapshot
 *   leaves the browser (S3 artifact upload).
 * - summarizeSnapshot: the small, size-capped summary the client sends to the
 *   server action. The full snapshot never goes to Slack; it stays in the
 *   user's private S3 folder and Slack gets a link and the S3 key.
 * - buildSlackDebugMessage: the Slack incoming-webhook payload.
 */

import type { StateSnapshot } from './StateSnapshot';

/** Storage keys whose values are replaced with [REDACTED]. Cognito and
 * Amplify keep ID, access and refresh tokens in localStorage. */
const REDACT_KEY_PARTS = [
  'token',
  'auth',
  'credential',
  'password',
  'secret',
  'cognito',
  'amplify',
  'signin',
  'session',
];

function shouldRedact(key: string): boolean {
  const lower = key.toLowerCase();
  return REDACT_KEY_PARTS.some((part) => lower.includes(part));
}

function redactStorage(items: Record<string, string> | undefined): Record<string, string> {
  if (!items) return {};
  return Object.fromEntries(
    Object.entries(items).map(([key, value]) => [key, shouldRedact(key) ? '[REDACTED]' : value]),
  );
}

/**
 * Remove auth tokens and credentials from a snapshot.
 */
export function sanitizeSnapshot(snapshot: StateSnapshot): StateSnapshot {
  const sanitized: StateSnapshot = { ...snapshot };

  if (sanitized.contexts) {
    sanitized.contexts = Object.fromEntries(
      Object.entries(sanitized.contexts).map(([key, value]) => {
        if (shouldRedact(key) && typeof value === 'object' && value !== null) {
          return [key, {
            ...(value as Record<string, unknown>),
            session: '[REDACTED]',
            tokens: '[REDACTED]',
            credentials: '[REDACTED]',
          }];
        }
        return [key, value];
      }),
    );
  }

  sanitized.localStorage = redactStorage(sanitized.localStorage);
  sanitized.sessionStorage = redactStorage(sanitized.sessionStorage);

  return sanitized;
}

/** What the client sends to the server action. Every field is capped. */
export interface DebugReportSummary {
  capturedAt: string;
  appVersion: string;
  pageUrl: string;
  userAgent: string;
  platform: string;
  screen: string;
  errorCount: number;
  topErrors: string[];
  dataCounts: string;
}

export interface DebugReportInput {
  summary: DebugReportSummary;
  description?: string;
  contact?: string;
  artifactKey?: string;
  artifactUrl?: string;
}

export const DEBUG_REPORT_LIMITS = {
  short: 200,
  text: 2000,
  errors: 3,
  errorText: 200,
} as const;

export function clip(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Build the small summary sent to the server (no storage, logs or app data).
 */
export function summarizeSnapshot(snapshot: StateSnapshot): DebugReportSummary {
  const env = snapshot.environment;
  const dataCounts = snapshot.dataStore
    ? Object.entries(snapshot.dataStore)
        .filter(([, value]) => Array.isArray(value))
        .map(([key, value]) => `${key}:${(value as unknown[]).length}`)
        .join(', ')
    : '';
  return {
    capturedAt: clip(snapshot.timestamp, DEBUG_REPORT_LIMITS.short),
    appVersion: clip(snapshot.version, DEBUG_REPORT_LIMITS.short),
    pageUrl: clip(env?.url, DEBUG_REPORT_LIMITS.short),
    userAgent: clip(env?.userAgent, DEBUG_REPORT_LIMITS.short),
    platform: clip(env?.platform, DEBUG_REPORT_LIMITS.short),
    screen: env?.screenSize ? `${env.screenSize.width}x${env.screenSize.height}` : '',
    errorCount: snapshot.errors?.length ?? 0,
    topErrors: (snapshot.errors ?? [])
      .slice(0, DEBUG_REPORT_LIMITS.errors)
      .map((err) => clip(err?.message, DEBUG_REPORT_LIMITS.errorText)),
    dataCounts: clip(dataCounts, DEBUG_REPORT_LIMITS.short),
  };
}

/**
 * Escape text for Slack mrkdwn so user input cannot add links or mentions
 * such as <!channel>.
 */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Slack rejects a text object longer than 3000 characters. */
const SLACK_TEXT_MAX = 2900;

/** Clip, escape, then clip again (escaping can lengthen the text). */
function slackText(value: unknown, max: number): string {
  return clip(escapeSlack(clip(value, max)), SLACK_TEXT_MAX);
}

/**
 * Slack incoming-webhook payload for a diagnostic report. The summary,
 * description and contact come from the browser, so they are clipped and
 * escaped here. The artifact fields must be validated by the caller.
 */
export function buildSlackDebugMessage(
  input: DebugReportInput,
  reporter: { sub: string; groups: string[] },
): Record<string, unknown> {
  const { short, text, errors, errorText } = DEBUG_REPORT_LIMITS;
  const s = input.summary ?? ({} as DebugReportSummary);
  const field = (label: string, value: unknown) =>
    `*${label}:* ${slackText(value, short) || '-'}`;

  const errorCount = Number.isFinite(Number(s.errorCount)) ? Number(s.errorCount) : 0;
  const description = slackText(input.description, text);
  const topErrors = Array.isArray(s.topErrors)
    ? s.topErrors.slice(0, errors).map((e, i) => `${i + 1}. ${slackText(e, errorText)}`)
    : [];

  const artifactLines = input.artifactUrl
    ? [`<${input.artifactUrl}|Download JSON> (link expires within an hour)`]
    : ['No artifact uploaded'];
  if (input.artifactKey) artifactLines.push(`S3 key: \`${input.artifactKey}\``);

  const blocks: Record<string, unknown>[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: errorCount > 0 ? 'Support diagnostic report (errors)' : 'Support diagnostic report',
      },
    },
    {
      type: 'section',
      text: { type: 'mrkdwn', text: description || '_No description_' },
    },
    {
      type: 'section',
      fields: [
        { type: 'mrkdwn', text: field('Page', s.pageUrl) },
        { type: 'mrkdwn', text: field('Version', s.appVersion) },
        { type: 'mrkdwn', text: field('Captured', s.capturedAt) },
        { type: 'mrkdwn', text: field('Errors', String(errorCount)) },
        { type: 'mrkdwn', text: field('Platform', `${clip(s.platform, short)} ${clip(s.screen, 20)}`) },
        { type: 'mrkdwn', text: field('Reporter', `${reporter.sub} (${reporter.groups.join(', ') || 'no group'})`) },
      ],
    },
    {
      type: 'context',
      elements: [
        { type: 'mrkdwn', text: field('Browser', s.userAgent) },
        { type: 'mrkdwn', text: field('Data', s.dataCounts) },
      ],
    },
  ];

  if (input.contact) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: field('Contact', input.contact) } });
  }
  if (topErrors.length) {
    blocks.push({
      type: 'section',
      text: { type: 'mrkdwn', text: clip(`*Recent errors*\n${topErrors.join('\n')}`, SLACK_TEXT_MAX) },
    });
  }
  blocks.push({ type: 'section', text: { type: 'mrkdwn', text: artifactLines.join('\n') } });

  return {
    text: `Support diagnostic report: ${slackText(input.description, 140) || 'no description'}`,
    blocks,
  };
}
