/**
 * Strict texture URL policy shared by the procedural compiler and src/tifo/render.ts.
 * Prevents SSRF / third-party viewer IP tracking from arbitrary https:// URLs inside blueprints.
 */

export interface AssetPolicyOptions {
  /** Allow blob: URLs (strictly for local Studio preview before upload, never for published tifos). */
  allowBlob?: boolean;
  /** Optional allowlisted bucket origin, e.g. "https://<ref>.supabase.co" or VITE_ASSET_ORIGIN. */
  assetOrigin?: string;
}

const SAFE_RELATIVE_PREFIXES = ['/tifos/', '/stadiums/', '/asset-library/', '/clubs/', '/coming-soon/'];

function configuredOrigin(explicit?: string): string | null {
  const raw =
    explicit ??
    (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_ASSET_ORIGIN) ??
    (typeof process !== 'undefined' ? process.env?.VITE_ASSET_ORIGIN : undefined);
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function isAllowedTextureUrl(url: string, opts: AssetPolicyOptions = {}): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:')) return !!opts.allowBlob;
  if (trimmed.startsWith('data:')) return false;

  // Safe repo-relative paths (must not contain traversal or protocol-relative //)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (trimmed.includes('..') || trimmed.includes('\\')) return false;
    return SAFE_RELATIVE_PREFIXES.some((p) => trimmed.startsWith(p));
  }

  // Relative paths inside a tifo dir (e.g. "design/banner.png")
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return !trimmed.includes('..') && !trimmed.includes('\\');
  }

  // Absolute URLs: ONLY allow our configured Supabase Storage bucket origin over HTTPS
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    const allowed = configuredOrigin(opts.assetOrigin);
    if (!allowed || parsed.origin !== allowed) return false;
    return parsed.pathname.includes('/storage/v1/object/public/tifo-assets/') || parsed.pathname.startsWith('/tifo-assets/');
  } catch {
    return false;
  }
}

export function assertAllowedTextureUrl(url: string, opts: AssetPolicyOptions = {}): string {
  if (!isAllowedTextureUrl(url, opts)) {
    throw new Error(`Disallowed texture URL: ${url}`);
  }
  return url;
}
