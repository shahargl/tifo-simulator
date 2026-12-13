/**
 * Tenants: the clubs that play in one stadium, each with its own view of it. Bloomfield is home to Hapoel Tel
 * Aviv and Maccabi Tel Aviv; opening the Maccabi view lists only Maccabi's tifos and crowd and mounts none of
 * Hapoel's cloths, drums or supporter archive, and the other way round. The geometry (stands, seats, pitch)
 * is shared.
 *
 * Which tenant a link opens: `?tenant=<id>` if the stadium has it, else the tenant of the tifo the link names
 * (so a link written before tenants existed still lands in the right place), else the default. Items tagged
 * `tenant: <id>` in stadium.json belong to that tenant alone; untagged items are shared.
 */
import type { StadiumSpec, TenantSpec } from './spec/types';

export function defaultTenant(spec: Pick<StadiumSpec, 'tenants'>): TenantSpec | undefined {
  const all = spec.tenants ?? [];
  return all.find((t) => t.default) ?? all[0];
}

/** `requested` (a `?tenant=` value) if the stadium lists it, else `tifoTenant`, else the default. */
export function pickTenant(
  spec: Pick<StadiumSpec, 'tenants'>,
  requested: string | undefined,
  tifoTenant?: string,
): TenantSpec | undefined {
  const all = spec.tenants ?? [];
  return all.find((t) => t.id === requested) ?? all.find((t) => t.id === tifoTenant) ?? defaultTenant(spec);
}

/** A tifo's tenant: its own, else the default's. */
export const tifoTenantId = (entry: { tenant?: string }, spec: Pick<StadiumSpec, 'tenants'>) =>
  entry.tenant ?? defaultTenant(spec)?.id;

const mine = (item: { tenant?: string }, tenant: TenantSpec) => !item.tenant || item.tenant === tenant.id;

/**
 * The stadium as this tenant sees it: only its crowd profiles, club cloths, capo platforms and matchday
 * flags. A stadium without tenants (or no tenant) comes back untouched, so nothing changes for it. The
 * tenant's own items are passed through as they are, so the default tenant's output is exactly the spec's.
 */
export function forTenant(spec: StadiumSpec, tenant: TenantSpec | undefined): StadiumSpec {
  if (!tenant) return spec;
  const s = spec.structures;
  return {
    ...spec,
    crowds: spec.crowds?.filter((c) => mine(c, tenant)),
    matchdayFlags: spec.matchdayFlags && mine(spec.matchdayFlags, tenant) ? spec.matchdayFlags : undefined,
    structures: {
      ...s,
      ...(s.standBanners && { standBanners: s.standBanners.filter((b) => mine(b, tenant)) }),
      ...(s.capoPlatforms && { capoPlatforms: s.capoPlatforms.filter((p) => mine(p, tenant)) }),
    },
  };
}
