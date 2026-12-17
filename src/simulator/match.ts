import type { capoPair } from '../crowd/capo-pair';
import type { TerraceAnchor } from '../crowd/capo-terrace';
import { createDrumline } from '../crowd/drumline';
import { createForeground } from '../crowd/foreground';
import { generateCrowd, generateStairCrowd } from '../crowd/generate';
import type { CrowdLayer } from '../crowd/layer';
import { castMatchdayFlags, type prepareMatchdayFlags } from '../crowd/matchday-flags';
import type { OutfitAtlas } from '../crowd/outfits';
import type { CrowdProfile, Fan, StairSupporter } from '../crowd/types';
import type { SeatStore } from '../geometry/seatplan';
import type { StairMark } from '../geometry/stair-marks';
import type { Vomitory } from '../geometry/vomitories';
import type { createStage } from '../render/scene';
import type { ScreenMatch } from '../render/scoreboard';
import type { buildSeats } from '../render/stands';
import type { StadiumSpec, TenantSpec } from '../spec/types';
import { buildTifo, loadTifo, type LoadedTifo, type TifoView } from '../tifo/render';
import type { Venue } from '../venues';
import type { createReplay } from './replay';

interface MatchOptions {
  spec: StadiumSpec;
  allCrowds?: StadiumSpec['crowds'];
  tenant?: TenantSpec;
  venue: Venue;
  signage?: ReturnType<NonNullable<Venue['signage']>>;
  stage: Pick<ReturnType<typeof createStage>, 'scene' | 'camera' | 'setAOStandIn' | 'setExposureScale'> & { quality?: ReturnType<typeof createStage>['quality'] };
  seats: Pick<ReturnType<typeof buildSeats>, 'setHidden'>;
  store: SeatStore;
  vomitories: Vomitory[];
  anchors: TerraceAnchor[];
  leaders: ReturnType<typeof capoPair>[];
  stairMarks: StairMark[];
  crowd: CrowdLayer;
  atlas: OutfitAtlas;
  prints: Awaited<ReturnType<typeof prepareMatchdayFlags>>;
  replay: Pick<ReturnType<typeof createReplay>, 'clear' | 'message' | 'attach' | 'update'>;
  initialDisplay: string;
  loadProfile(file: string): Promise<CrowdProfile>;
  showScore(match?: ScreenMatch): void;
  setAbsent(ids?: readonly string[]): void;
  onTifo(id: string): void;
  onCrowd(id: string): void;
  queueLink(): void;
}

/** One match owns the visiting club, ticket holders and active display. A tifo
 * casts roles over the original tickets, never over ordinary hand flags. */
export function createMatch(options: MatchOptions) {
  const { spec, tenant, venue, stage, seats, store, vomitories, anchors, leaders, stairMarks,
    crowd, atlas, prints, replay, setAbsent, queueLink } = options;
  const { scene, camera } = stage;
  const platform = spec.structures.capoPlatforms?.find(p => p.id === venue.drumline?.platform);
  const drums = platform && createDrumline(store, platform, vomitories, atlas);
  if (drums) scene.add(drums.group);
  const foreground = createForeground(store, scene, crowd, true);
  const profiles = new Map<string, Promise<CrowdProfile>>();
  let profile: CrowdProfile | undefined, awayClub: string | undefined;
  let baseFans: Fan[] = [], stairFans: StairSupporter[] = [];
  let finalCast: Fan[] = [], percussionSeats: ReadonlySet<number> = new Set();
  let crowdId = 'none', crowdPinned = false, crowdRequest = 0;
  let currentTifo = options.initialDisplay, tifoView: TifoView | undefined;
  let selection: AbortController | undefined;
  let bareCloths: readonly string[] = [], clothKey = '', castKey = '';
  let night = false;

  // The menu and a selection can request the same profile during boot.
  const availableCrowds = options.allCrowds ?? spec.crowds;
  function getProfile(id: string) {
    const entry = availableCrowds?.find(c => c.id === id);
    if (!entry) throw new Error(`no crowd profile ${id}`);
    const cached = profiles.get(id);
    if (cached) return cached;
    const pending = options.loadProfile(entry.file).catch(error => { profiles.delete(id); throw error; });
    profiles.set(id, pending);
    return pending;
  }

  function fillStands() {
    if (!profile) { baseFans = []; stairFans = []; return; }
    baseFans = generateCrowd(store, profile, 1, anchors.find(c => c.id === profile?.bareTorso?.platform), awayClub);
    stairFans = generateStairCrowd(store, profile, stairMarks, 1, anchors.find(c => c.id === profile?.stairCrowd?.platform));
  }

  function setMatch(m?: ScreenMatch) {
    options.showScore(m);
    if (m?.away === awayClub) return;
    awayClub = m?.away;
    if (profile?.away) fillStands();
  }

  function syncCloths() {
    const ids = [...bareCloths, ...(tifoView?.covered?.() ?? [])], key = ids.join();
    if (key !== clothKey) { clothKey = key; setAbsent(ids); }
  }

  function refreshCrowd() {
    options.signage?.setCrowd(crowdId);
    foreground.suspend(!!tifoView);
    castKey = tifoView?.castKey?.() ?? '';
    const roster = tifoView ? tifoView.casting(baseFans)
      : !currentTifo && crowdId === spec.matchdayFlags?.crowd ? castMatchdayFlags(baseFans, prints.flags) : baseFans;
    finalCast = roster;
    const percussion = drums?.setRoster(roster, crowdId === venue.drumline?.crowd, tifoView?.reservedSeats?.());
    percussionSeats = percussion?.claimed ?? new Set();
    // Keep unticketed spectators out of historical prop assignments and reserved foreground.
    const stairs = venue.stairs?.({
      crowd: crowdId, display: tifoView && currentTifo, marks: stairMarks, roster, firstId: store.count, supporters: stairFans,
    }) ?? stairFans;
    foreground.setRoster(percussion?.roster ?? roster, percussionSeats, stairs);
    const standing = new Uint8Array(store.count);
    for (const f of roster) if (f.present && f.stance === 'stand') standing[f.seat] = 1;
    seats.setHidden(i => standing[i] === 1);
  }

  const crowdFor = (want?: string) => availableCrowds?.find(c => c.id === want)?.id
    ?? spec.crowds?.find(c => c.id === tenant?.crowd)?.id ?? spec.crowds?.[0]?.id;

  async function applyCrowd(id: string, pin = true, deferCast = false) {
    const request = ++crowdRequest;
    crowdId = id;
    crowdPinned = pin;
    const next = id === 'none' ? undefined : await getProfile(id);
    if (request !== crowdRequest) return;
    if (!currentTifo && id === spec.matchdayFlags?.crowd) await prints.ensurePrints();
    if (request !== crowdRequest) return;
    profile = next;
    fillStands();
    if (!deferCast) refreshCrowd();
    options.onCrowd(id);
    queueLink();
  }

  async function restoreCrowd(requested?: string) {
    // No frame is rendered until the initial display has assigned its roles.
    const pinned = requested === 'none' || spec.crowds?.some(c => c.id === requested);
    await applyCrowd(pinned ? requested! : crowdFor() ?? 'none', !!pinned, !!options.initialDisplay);
  }

  async function defaultMatch() {
    setMatch();
    const id = crowdFor();
    if (!crowdPinned && id && id !== crowdId) await applyCrowd(id, false);
    else if (!currentTifo && crowdId === spec.matchdayFlags?.crowd) await prints.ensurePrints();
  }

  function mount(display: TifoView) {
    tifoView = display;
    display.setNight(night);
    scene.add(display.group);
    for (const [mesh, mat] of display.aoStandIns) stage.setAOStandIn(mesh, mat);
  }

  function teardownTifo() {
    bareCloths = [];
    clothKey = '';
    crowd.setFlagPattern(null);
    setAbsent();
    replay.clear();
    if (tifoView) {
      for (const [mesh] of tifoView.aoStandIns) stage.setAOStandIn(mesh, null);
      scene.remove(tifoView.group);
      tifoView.dispose();
      tifoView = undefined;
    }
  }

  async function mountLoadedSpec(loaded: LoadedTifo, fillEmpty: boolean, signal?: AbortSignal) {
    const t = loaded.spec;
    setMatch(t.match);
    const fp = t.render?.flagPattern;
    const colors = fp?.colors.map(key => t.palette.find(c => c.id === key)?.color);
    if (fp && colors?.[0] && colors[1]) crowd.setFlagPattern({ a: colors[0], b: colors[1], cols: fp.cols, rows: fp.rows });
    const display = buildTifo(store, loaded, vomitories, spec.structures.stages ?? [], stage.quality);
    mount(display);
    stage.setExposureScale(t.render?.exposure ?? 1, t.render?.night?.exposure);
    bareCloths = t.absentStandCloths ?? [];
    syncCloths();
    // Manual selections stick. Opening a show can fill empty stands unless the link explicitly asked for none.
    const want = crowdFor(t.crowd);
    if (want && want !== crowdId && (crowdId === 'none' ? fillEmpty : !crowdPinned)) await applyCrowd(want, false, true);
    if (signal?.aborted) return;
    replay.attach(loaded, display.player);
  }

  async function applyLoadedTifo(loaded: LoadedTifo, fillEmpty = true) {
    selection?.abort();
    selection = new AbortController();
    const { signal } = selection;
    currentTifo = loaded.spec.id;
    options.onTifo(currentTifo);
    teardownTifo();
    await mountLoadedSpec(loaded, fillEmpty, signal);
    if (signal.aborted) return;
    refreshCrowd();
    queueLink();
  }

  async function applyTifo(id: string, fillEmpty = true) {
    selection?.abort();
    selection = new AbortController();
    const { signal } = selection;
    currentTifo = id;
    options.onTifo(id);
    teardownTifo();
    const standalone = id === venue.standalone?.id ? venue.standalone : undefined;
    if (!id || standalone) {
      await defaultMatch();
      if (signal.aborted) return;
    }
    if (id) {
      if (finalCast.length) refreshCrowd();
      if (standalone) replay.message(standalone.loading);
      const loaded = await (standalone ? standalone.load(store, signal) : loadTifo(id)).catch(error => {
        if (!signal.aborted) console.warn('Loading display:', error);
        return null;
      });
      if (signal.aborted) {
        if (loaded && 'banners' in loaded) for (const b of loaded.banners) b.texture.dispose();
        else loaded?.dispose();
        return;
      }
      if (!loaded) {
        currentTifo = '';
        options.onTifo('');
        replay.message(standalone?.error ?? 'Could not load this tifo. Select it to retry.');
        await defaultMatch();
        if (signal.aborted) return;
      } else if ('spec' in loaded) {
        await mountLoadedSpec(loaded, fillEmpty, signal);
        if (signal.aborted) return;
      } else {
        mount(loaded);
        replay.message(standalone!.description);
      }
    }
    refreshCrowd();
    queueLink();
  }

  return {
    applyTifo, applyLoadedTifo, applyCrowd, restoreCrowd, getProfile,
    dispose() {
      selection?.abort();
      selection = undefined;
      teardownTifo();
      if (drums) scene.remove(drums.group);
    },
    get crowdId() { return crowdId; },
    get currentTifo() { return currentTifo; },
    get tifoView() { return tifoView; },
    get finalCast() { return finalCast; },
    get percussionSeats() { return percussionSeats; },
    get revision() { return crowd.revision + (drums?.revision ?? 0); },
    setNight(on: boolean) {
      night = on;
      tifoView?.setNight(on);
      crowd.setNight(on);
    },
    update(time: number, panorama: boolean, canvas: HTMLCanvasElement) {
      tifoView?.update(time);
      replay.update();
      if (tifoView?.castKey && tifoView.castKey() !== castKey) refreshCrowd();
      if (tifoView?.covered) syncCloths();
      for (const l of leaders) l.update(time, camera, baseFans.length > 0, panorama);
      drums?.update(time, camera, panorama);
      foreground.update(time, camera, canvas.clientHeight);
      // A panorama sees several directions from this eye, not just camera.frustum.
      crowd.update(tifoView?.crowdTime?.() ?? time, camera, panorama ? 0 : canvas.height, tifoView?.player?.time());
    },
  };
}
