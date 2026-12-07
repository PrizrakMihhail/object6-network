import { timingSafeEqual } from 'node:crypto';

type Reader = { direction: 'in' | 'out' | 'auto'; token_sha256: string };
type Config = {
  readersJson?: string;
  supabaseUrl?: string;
  serviceRoleKey?: string;
};

const readerIdPattern = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const cardPattern = /^(?:[0-9a-f]{8}|[0-9a-f]{14}|[0-9a-f]{20})$/i;
const scanPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const tokenPattern = /^[0-9a-f]{64}$/;
const maxBodyBytes = 512;
const decisions = new Set([
  'entry_allowed', 'entry_late', 'already_inside', 'already_outside', 'exit_denied_unexamined', 'exit_denied_unwell',
]);
const encoder = new TextEncoder();

function parseReaders(source: string | undefined) {
  const parsed: unknown = JSON.parse(source ?? '{}');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid reader registry');

  const readers = new Map<string, Reader>();
  for (const [id, reader] of Object.entries(parsed)) {
    if (!readerIdPattern.test(id) || !reader || typeof reader.token_sha256 !== 'string'
      || !tokenPattern.test(reader.token_sha256) || !['in', 'out', 'auto'].includes(reader.direction)) {
      throw new Error('Invalid reader configuration');
    }
    readers.set(id, { direction: reader.direction, token_sha256: reader.token_sha256 });
  }
  return readers;
}

async function readScan(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBodyBytes) return null;

  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBodyBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > bytes.length) {
        void reader.cancel().catch(() => {});
        return null;
      }
      bytes.set(value, length);
      length += value.length;
    }
    const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0, length)));
    if (typeof body?.reader_id !== 'string' || !readerIdPattern.test(body.reader_id)
      || typeof body.card_uid !== 'string' || !cardPattern.test(body.card_uid)
      || typeof body.scan_id !== 'string' || !scanPattern.test(body.scan_id)) return null;
    return { readerId: body.reader_id, cardUid: body.card_uid.toUpperCase(), scanId: body.scan_id };
  } catch {
    return null;
  }
}

async function tokenMatches(token: string, expectedHash: string) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token)));
  const expected = Uint8Array.from(expectedHash.match(/../g)!, byte => Number.parseInt(byte, 16));
  return timingSafeEqual(hash, expected);
}

function result(status: number, decision: string, extra: Record<string, unknown> = {}) {
  const headers = { 'Cache-Control': 'no-store', ...(status === 405 ? { 'Allow': 'POST' } : {}) };
  return Response.json({ result: decision, ...extra }, { status, headers });
}

export function createScanHandler(config: Config, send = fetch) {
  let readers: Map<string, Reader>;
  try {
    readers = parseReaders(config.readersJson);
  } catch {
    console.error('CHECKPOINT_READERS is invalid');
    return () => result(503, 'unavailable');
  }

  const { supabaseUrl, serviceRoleKey } = config;
  return async (request: Request) => {
    if (request.method !== 'POST') return result(405, 'method_not_allowed');
    if (!supabaseUrl || !serviceRoleKey || !readers.size) return result(503, 'unavailable');
    const token = request.headers.get('authorization')?.match(/^Bearer ([0-9a-f]{64})$/)?.[1];
    if (!token) return result(401, 'unauthorized');

    const scan = await readScan(request);
    if (!scan) return result(400, 'invalid_scan');
    const reader = readers.get(scan.readerId);
    if (!reader || !await tokenMatches(token, reader.token_sha256)) return result(401, 'unauthorized');

    try {
      const upstream = await send(new URL('/rest/v1/rpc/object6_checkpoint_pass_card', supabaseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceRoleKey,
          'Authorization': `Bearer ${serviceRoleKey}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(6500),
        body: JSON.stringify({
          p_reader_id: scan.readerId,
          p_card_uid: scan.cardUid,
          p_direction: reader.direction,
          p_scan_id: scan.scanId,
        }),
      });
      const payload = await upstream.json();
      if (upstream.ok) {
        if (payload?.result === 'exit_allowed' && Number.isInteger(payload.max_time) && payload.max_time > 0) {
          return result(200, 'exit_allowed', { max_time: payload.max_time });
        }
        if (payload?.result === 'scan_cooldown' && Number.isInteger(payload.retry_after_seconds)
          && payload.retry_after_seconds >= 1 && payload.retry_after_seconds <= 60) {
          return result(200, 'scan_cooldown', { retry_after_seconds: payload.retry_after_seconds });
        }
        if (decisions.has(payload?.result)) return result(200, payload.result);
      } else {
        if (upstream.status === 404 && ['checkpoint_card_unknown', 'checkpoint_player_not_found'].includes(payload?.message)) {
          return result(404, 'card_unknown');
        }
        if (upstream.status === 409 && payload?.message === 'checkpoint_scan_conflict') {
          return result(409, 'scan_conflict');
        }
      }
    } catch {
      return result(503, 'unavailable');
    }
    return result(503, 'unavailable');
  };
}
