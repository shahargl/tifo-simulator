import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { StadiumSpec } from '../src/spec/types';
import { defaultTenant, forTenant, pickTenant, tifoTenantId } from '../src/tenant';

const root = path.resolve(import.meta.dirname, '..');
const spec: StadiumSpec = JSON.parse(fs.readFileSync(path.join(root, 'stadiums/bloomfield/stadium.json'), 'utf8'));
const tifos = fs.readdirSync(path.join(root, 'tifos'))
  .filter((d) => fs.existsSync(path.join(root, 'tifos', d, 'tifo.json')))
  .map((d) => ({ dir: d, ...JSON.parse(fs.readFileSync(path.join(root, 'tifos', d, 'tifo.json'), 'utf8')) }));
const ids = (xs?: { id: string }[]) => (xs ?? []).map((x) => x.id);

test('Bloomfield has Hapoel (the default) and Maccabi, each with a crowd of its own', () => {
  assert.deepEqual(ids(spec.tenants), ['hapoel', 'maccabi']);
  assert.equal(defaultTenant(spec)?.id, 'hapoel');
  for (const t of spec.tenants!) assert.ok(spec.crowds!.some((c) => c.id === t.crowd && c.tenant === t.id), t.id);
});

test('a link picks its tenant: the request, else the tifo it names, else the default', () => {
  assert.equal(pickTenant(spec, undefined)?.id, 'hapoel');
  assert.equal(pickTenant(spec, 'maccabi')?.id, 'maccabi');
  assert.equal(pickTenant(spec, 'nobody')?.id, 'hapoel');
  assert.equal(pickTenant(spec, undefined, 'maccabi')?.id, 'maccabi'); // a link written before tenants existed
  assert.equal(pickTenant(spec, 'hapoel', 'maccabi')?.id, 'hapoel');   // an explicit tenant wins
  assert.equal(pickTenant({}, 'maccabi'), undefined);                  // a stadium without tenants has none
});

test('Maccabi sees only its own tifo, Hapoel sees all the others', () => {
  const of = (id: string) => tifos.filter((t) => tifoTenantId(t, spec) === id).map((t) => t.dir);
  assert.deepEqual(of('maccabi'), ['2026-27-maccabi-stitched-into-memory']);
  assert.ok(of('hapoel').length >= 5);
  assert.equal(of('hapoel').includes('2026-27-maccabi-stitched-into-memory'), false);
  assert.equal(of('hapoel').length + of('maccabi').length, tifos.length);
});

test('each club sees its own crowd, cloths and flags and none of the other’s', () => {
  const hapoel = forTenant(spec, spec.tenants![0]), maccabi = forTenant(spec, spec.tenants![1]);
  assert.deepEqual(ids(hapoel.crowds), ['hapoel-home']);
  assert.deepEqual(ids(maccabi.crowds), ['maccabi-home']);
  assert.deepEqual(ids(maccabi.structures.standBanners), []);
  assert.deepEqual(ids(maccabi.structures.capoPlatforms), []);
  assert.equal(maccabi.matchdayFlags, undefined);
  // Hapoel's own view is the spec as it was: every cloth, the capo platform, the flags
  assert.deepEqual(hapoel.structures.standBanners, spec.structures.standBanners);
  assert.deepEqual(hapoel.structures.capoPlatforms, spec.structures.capoPlatforms);
  assert.equal(hapoel.matchdayFlags, spec.matchdayFlags);
  // the shared geometry is the same object
  assert.equal(maccabi.structures.screens, spec.structures.screens);
  assert.equal(maccabi.seatPlan, spec.seatPlan);
  assert.equal(forTenant(spec, undefined), spec);
});

test('every club cloth is tagged, so a new Hapoel cloth cannot leak into the Maccabi view', () => {
  for (const b of spec.structures.standBanners ?? []) assert.ok(b.tenant, b.id);
  for (const p of spec.structures.capoPlatforms ?? []) assert.ok(p.tenant, p.id);
});
