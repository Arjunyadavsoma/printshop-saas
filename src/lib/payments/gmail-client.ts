/**
 * Gmail API client (blueprint Phase 13 [SPEC] — zero gmail.googleapis.com
 * calls existed before this module).
 *
 * Thin, fetch-based client over the Gmail v1 REST API using an access token
 * minted from the shop's stored (encrypted) refresh token via
 * gmail-oauth.ts refreshAccessToken(). Read-only scope
 * (https://www.googleapis.com/auth/gmail.readonly).
 *
 * Used ONLY by the reconciliation engine (gmail-reconciliation.ts):
 *   - listMessages: search query + optional page token
 *   - getMessage: headers + decoded text body for parsing
 *
 * NO retry loop here — the poller treats a failed sync as "try again next
 * cron" and records syncError on the connection row. Timeouts are finite.
 */

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export interface GmailMessageList {
  messages: Array<{ id: string; threadId?: string }> | null;
  nextPageToken?: string;
  resultSizeEstimate?: number;
}

interface GmailMessagePart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: GmailMessagePart[];
  headers?: Array<{ name: string; value: string }>;
}

export interface GmailMessage {
  id: string;
  internalDate: string | number;
  headers: Record<string, string>;
  /** Best-effort decoded text/plain body (empty string when absent). */
  textBody: string;
}

/** Base64url → UTF-8 (Gmail body data encoding). */
function decodeBase64Url(data: string): string {
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

/** Search messages. `q` uses Gmail search syntax; the reconciliation
 *  engine composes the credit-alert query. Bounded by maxResults. */
export async function listMessages(
  accessToken: string,
  q: string,
  maxResults = 25,
  pageToken?: string,
): Promise<GmailMessageList> {
  const url = new URL(`${GMAIL_API}/messages`);
  url.searchParams.set('q', q);
  url.searchParams.set('maxResults', String(Math.min(Math.max(maxResults, 1), 50)));
  if (pageToken) url.searchParams.set('pageToken', pageToken);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 204) return { messages: null };
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gmail list failed (${res.status}): ${body.slice(0, 200)}`);
  }
  return (await res.json()) as GmailMessageList;
}

/** Recursively pull the first text/plain part's data. */
function extractTextPart(part: GmailMessagePart): string {
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  for (const child of part.parts ?? []) {
    const text = extractTextPart(child);
    if (text) return text;
  }
  return '';
}

/** Fetch one message with headers + decoded text body. */
export async function getMessage(accessToken: string, id: string): Promise<GmailMessage> {
  const res = await fetch(`${GMAIL_API}/messages/${encodeURIComponent(id)}?format=full`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gmail get failed (${res.status}): ${body.slice(0, 200)}`);
  }
  const raw = (await res.json()) as {
    id: string;
    internalDate?: string;
    snippet?: string;
    payload?: GmailMessagePart;
  };
  const headers: Record<string, string> = {};
  const stack: GmailMessagePart[] = raw.payload ? [raw.payload] : [];
  while (stack.length > 0) {
    const part = stack.pop()!;
    for (const h of part.headers ?? []) headers[h.name.toLowerCase()] = h.value;
    for (const child of part.parts ?? []) stack.push(child);
  }
  const textBody = raw.payload ? extractTextPart(raw.payload) : raw.snippet ?? '';
  return {
    id: raw.id,
    internalDate: raw.internalDate ? Number(raw.internalDate) : Date.now(),
    headers,
    textBody,
  };
}
