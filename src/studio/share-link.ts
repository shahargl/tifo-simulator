import { tifoBlueprintSchema, type TifoBlueprint } from '../tifo/primitives/schema';

const HASH_PREFIX = 'bp=';

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const outPromise = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    await writer.write(bytes as unknown as BufferSource);
    await writer.close();
    return new Uint8Array(await outPromise);
  } catch {
    return null;
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate-raw');
    const outPromise = new Response(ds.readable).arrayBuffer();
    const writer = ds.writable.getWriter();
    await writer.write(bytes as unknown as BufferSource);
    await writer.close();
    return new Uint8Array(await outPromise);
  } catch {
    return null;
  }
}

/**
 * Strips ephemeral browser-only blob: URLs before sharing/exporting a blueprint
 * so recipients on another device always get a valid, renderable tifo.
 */
export function sanitizeBlueprintForShare(bp: TifoBlueprint): { blueprint: TifoBlueprint; strippedBlobCount: number } {
  let strippedBlobCount = 0;
  const elements = bp.elements.map((el) => {
    if (el.proceduralBanner?.artwork.source === 'image' && el.proceduralBanner.artwork.url.startsWith('blob:')) {
      strippedBlobCount++;
      return {
        ...el,
        proceduralBanner: {
          ...el.proceduralBanner,
          artwork: {
            source: 'text' as const,
            text: bp.title.he || 'תפאורה',
            textColor: bp.palette[1]?.color ?? '#f2efe9',
            backgroundColor: bp.palette[0]?.color ?? '#1c1a1d',
            borderColor: bp.palette[1]?.color ?? '#f2efe9',
            fontWeight: 'black' as const,
          },
        },
      };
    }
    return el;
  });
  return { blueprint: { ...bp, elements }, strippedBlobCount };
}

/**
 * Compresses and encodes a TifoBlueprint into a compact URL hash token (`z.<base64url>` or `j.<base64url>`).
 */
export async function encodeBlueprintForHash(bp: TifoBlueprint): Promise<{ hash: string; strippedBlobCount: number }> {
  const { blueprint, strippedBlobCount } = sanitizeBlueprintForShare(bp);
  const raw = new TextEncoder().encode(JSON.stringify(blueprint));
  const compressed = await deflateRaw(raw);
  const token = compressed ? `z.${bytesToBase64Url(compressed)}` : `j.${bytesToBase64Url(raw)}`;
  return { hash: `#${HASH_PREFIX}${token}`, strippedBlobCount };
}

/**
 * Decodes and validates a `#bp=...` URL hash token back into a TifoBlueprint.
 */
export async function decodeBlueprintFromHash(hash: string): Promise<TifoBlueprint | null> {
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  const idx = cleaned.indexOf(HASH_PREFIX);
  if (idx < 0) return null;
  const rest = cleaned.slice(idx + HASH_PREFIX.length);
  const amp = rest.indexOf('&');
  const token = amp >= 0 ? rest.slice(0, amp) : rest;
  if (!token || token.length > 120_000) return null;

  try {
    let jsonText: string;
    if (token.startsWith('z.')) {
      const inflated = await inflateRaw(base64UrlToBytes(token.slice(2)));
      if (!inflated) return null;
      jsonText = new TextDecoder().decode(inflated);
    } else if (token.startsWith('j.')) {
      jsonText = new TextDecoder().decode(base64UrlToBytes(token.slice(2)));
    } else {
      return null;
    }
    const parsed = tifoBlueprintSchema.safeParse(JSON.parse(jsonText));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Parses and validates raw Blueprint JSON pasted or imported by a user.
 */
export function parseBlueprintJson(
  raw: string,
): { ok: true; blueprint: TifoBlueprint } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'הטקסט ריק — הדבק JSON של תפאורה.' };
  if (trimmed.length > 400_000) return { ok: false, error: 'קובץ ה-Blueprint גדול מדי (מעל 400KB).' };
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'JSON לא תקין — בדוק שהעתקת את כל התוכן.' };
  }
  const parsed = tifoBlueprintSchema.safeParse(obj);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: `תצורת Blueprint לא תקינה (${issue?.path.join('.') || 'root'}: ${issue?.message ?? 'invalid'}).`,
    };
  }
  return { ok: true, blueprint: sanitizeBlueprintForShare(parsed.data).blueprint };
}
