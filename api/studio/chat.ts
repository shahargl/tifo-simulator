import { handleStudioChat, type StudioChatRequest } from '../../src/studio/server/chat-handler';

import { directReel } from '../../src/studio/server/reel-handler';
import { reelRequest } from '../../src/studio/reel-director';

export const maxDuration = 45;

const MAX_BODY_BYTES = 512 * 1024;
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 2000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 20;
const DEFAULT_ALLOWED_ORIGINS = ['https://tifo.shahar.blog'];

const ipHits = new Map<string, number[]>();

function isAllowedOrigin(origin: string | null, reqUrl: string): string | null {
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    const reqOrigin = new URL(reqUrl).origin;
    if (parsed.origin === reqOrigin) return parsed.origin;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return parsed.origin;
    if (DEFAULT_ALLOWED_ORIGINS.includes(parsed.origin)) return parsed.origin;
    const configured = (process.env.STUDIO_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (configured.includes(parsed.origin)) return parsed.origin;
    return null;
  } catch {
    return null;
  }
}

function corsHeaders(allowedOrigin: string | null): Record<string, string> {
  if (!allowedOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return req.headers.get('x-real-ip')?.trim() || 'unknown';
}

function checkRateLimit(ip: string, now = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
  const cutoff = now - RATE_WINDOW_MS;
  const prev = (ipHits.get(ip) ?? []).filter((t) => t > cutoff);
  if (prev.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, prev);
    const retryAfterSec = Math.max(1, Math.ceil((prev[0] + RATE_WINDOW_MS - now) / 1000));
    return { ok: false, retryAfterSec };
  }
  prev.push(now);
  ipHits.set(ip, prev);
  // Prevent unbounded growth across long-lived warm serverless instances
  if (ipHits.size > 1000) {
    for (const [k, list] of ipHits) {
      if (list.every((t) => t <= cutoff)) ipHits.delete(k);
    }
  }
  return { ok: true };
}

export async function OPTIONS(req: Request): Promise<Response> {
  const origin = req.headers.get('origin');
  const allowedOrigin = isAllowedOrigin(origin, req.url);
  if (origin && !allowedOrigin) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
}

export async function POST(req: Request): Promise<Response> {
  const origin = req.headers.get('origin');
  const allowedOrigin = isAllowedOrigin(origin, req.url);
  const headers = corsHeaders(allowedOrigin);

  if (origin && !allowedOrigin) {
    return Response.json({ error: 'Origin not allowed' }, { status: 403 });
  }

  const rl = checkRateLimit(clientIp(req));
  if (!rl.ok) {
    return Response.json(
      { error: 'יותר מדי בקשות לבמאי ה-AI. נסה שוב בעוד כמה דקות.', code: 'RATE_LIMITED' },
      { status: 429, headers: { ...headers, 'Retry-After': String(rl.retryAfterSec) } },
    );
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY is not configured on the server', code: 'MISSING_API_KEY' },
      { status: 503, headers },
    );
  }

  try {
    const rawText = await req.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return Response.json({ error: 'Payload too large (max 512KB)' }, { status: 413, headers });
    }
    const parsed = JSON.parse(rawText);
    if (parsed?.mode === 'reel') {
      const reel = reelRequest.safeParse(parsed);
      if (!reel.success) return Response.json({ error: 'Invalid reel request' }, { status: 400, headers });
      return Response.json(await directReel(reel.data, apiKey), { headers });
    }
    const body = parsed as StudioChatRequest;
    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return Response.json({ error: 'Missing messages array' }, { status: 400, headers });
    }
    if (body.messages.length > MAX_MESSAGES) {
      body.messages = body.messages.slice(-MAX_MESSAGES);
    }
    for (const m of body.messages) {
      if (typeof m?.content !== 'string' || m.content.length > MAX_MESSAGE_CHARS) {
        return Response.json({ error: `Message exceeds ${MAX_MESSAGE_CHARS} characters` }, { status: 400, headers });
      }
    }

    const result = await handleStudioChat(body, { apiKey });
    return Response.json(result, { headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI director request failed';
    return Response.json({ error: message }, { status: 500, headers });
  }
}
