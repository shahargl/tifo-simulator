import * as THREE from 'three';
import type { StadiumSpec } from './spec/types';
import { buildSeatStore, seatId, seatPaletteId, type SeatPlanFile, type SeatStore } from './geometry/seatplan';
import { buildPitch } from './render/pitch';
import { buildSeats, buildTerraces } from './render/stands';
import { buildTeddyTerrace } from './render/teddy-terrace';
import { teddyMatch, visitingStairs } from './render/teddy-match';
import { buildShell } from './render/shell';
import { buildStructures } from './render/structures';
import { buildPodiums } from './render/podiums';
import { detectVomitories } from './geometry/vomitories';
import type { StairMark } from './geometry/stair-marks';
import { terraceAnchor } from './crowd/capo-terrace';
import { capoPair } from './crowd/capo-pair';
import { createDrumline } from './crowd/drumline';
import { buildSurroundings, createStage, type LightMode, type NavMode } from './render/scene';
import { buildCameraBounds } from './render/camera-bounds';
import { buildTifo, loadTifo, type TifoView, type TifoPlayer } from './tifo/render';
import type { TifoIndexEntry, TifoPose } from './tifo/types';
import { buildCrowd, type CrowdLayer } from './crowd/layer';
import { loadWardrobe } from './crowd/baked-wardrobe';
import { generateCrowd, generateStairCrowd } from './crowd/generate';
import {castMatchdayFlags,loadMatchdayFlags} from './crowd/matchday-flags';
import type { CrowdProfile, Fan, StairSupporter } from './crowd/types';
import {matchPanel} from './match-day/panel';
import type {PhotoCamera} from './match-day/camera';
import {createForeground} from './crowd/foreground';
import {readView, viewURL as plainViewURL, STREAMERS, type Orbit} from './view-link';
import {assetViewURL as viewURL, initAssetLibrary} from './asset-library';
import {stage as loadStage, loaded, failed} from './loading';
import { createViewDial } from './view-dial';
import { fxStage } from './render/fx-layer';
import { createScoreboard } from './render/scoreboard';
import { defaultTenant, forTenant, pickTenant } from './tenant';
import {withBase} from './base-path';

const openAsset=initAssetLibrary();
const initial = readView(new URL(location.href));
const STADIUM = initial.stadium;

interface CameraPreset {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov?: number;
  /** 'interior': a spectator's view, kept inside the stadium (render/scene.ts setNavMode). Default 'free'. */
  nav?: NavMode;
}

const bloomfieldCameras: CameraPreset[] = [
  { id: 'aerial', label: 'Aerial', pos: [-175, 125, 195], target: [0, 6, 0] },
  { id: 'tv', label: 'TV camera (2–13)', pos: [0, 21, -74], target: [0, 0, 8], fov: 38, nav: 'interior' },
  { id: 'north', label: 'From 4–5', pos: [76, 13, 2], target: [-30, 6, 0], fov: 55, nav: 'interior' },
  { id: 'supporters', label: 'Front row · Supporter wear', pos: [55.42,2.12,-15.71], target: [60.02,1.91,-17.15], fov: 31, nav: 'interior' },
  { id: 'photo', label: 'Panorama · Gate 4–5', pos: [84.77,15.26,27.69], target:[37.94,5.06,13.43] },
  { id: 'south', label: 'From 10–11', pos: [-76, 13, -2], target: [30, 6, 0], fov: 55, nav: 'interior' },
  { id: 'east', label: 'From 7–8 upper', pos: [-6, 30, 80], target: [0, 8, -20], fov: 50, nav: 'interior' },
  { id: 'pitch', label: 'Centre circle', pos: [-4, 1.7, -6], target: [60, 9, 8], fov: 60, nav: 'interior' }, // faces Gate 4–5
  { id: 'outside', label: 'Outside', pos: [-240, 22, -170], target: [-93, 19.6, -66], fov: 40 }, // orbits the facade
  { id: 'top', label: 'Plan', pos: [0, 330, 0.01], target: [0, 0, 0], fov: 40 },
];

// Data files are revalidated on every load (a 304 when unchanged). GitHub Pages lets browsers keep them for
// 10 minutes, long enough for a stale stadium.json to meet the new build and drop the tenant filter.
async function load<T>(path: string): Promise<T> {
  const r = await fetch(path, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${r.status} loading ${path}`);
  return r.json() as Promise<T>;
}

async function main() {
  const base = `/stadiums/${STADIUM}`;
  const wardrobeReady=loadWardrobe();
  // every display of every stadium, read once: the tenant a tifo link opens in comes from it, and so does the menu
  const tifoIndex = load<TifoIndexEntry[]>('/tifos/index.json');
  const [fullSpec, plan, osm, allTifos] = await Promise.all([
    load<StadiumSpec>(`${base}/stadium.json`),
    load<SeatPlanFile>(`${base}/derived/seatplan.json`),
    load<{ contextBuildings: { footprint: [number, number][]; height: number | null }[] }>(`${base}/derived/osm-frame.json`),
    tifoIndex.catch(() => [] as TifoIndexEntry[]), // the local reconstructed display is still available
  ]);
  // The club whose view this is (src/tenant.ts): only its tifos, crowd, cloths and archive are in it.
  const tenant = pickTenant(fullSpec, initial.tenant, allTifos.find(t => t.id === initial.tifo && t.stadium === STADIUM)?.tenant);
  const defaultId = defaultTenant(fullSpec)?.id;
  const spec = forTenant(fullSpec, tenant);
  const CAMERAS:CameraPreset[]=[...(spec.views??bloomfieldCameras)];
  document.title=`Tifo Simulator — ${spec.name.en}${tenant?' · '+tenant.name.en:''}`;
  for(const el of document.querySelectorAll('.loading-title,#panel header .title'))el.textContent=spec.name.en;
  document.querySelector('#panel .subtitle')!.textContent=`${spec.name.he} · ${spec.location.city}`;
  const venues=import.meta.glob<{en:string}>('/stadiums/*/stadium.json',{eager:true,import:'name'});
  const venueBox=document.getElementById('stadiums')!;
  for(const [path,name] of Object.entries(venues)){
    const id=path.split('/')[2],btn=document.createElement('button');
    btn.type='button';btn.textContent=name.en;btn.dataset.stadium=id;btn.classList.toggle('on',id===STADIUM);
    btn.onclick=()=>{if(id!==STADIUM)location.assign(withBase(`/s/${id}/views/aerial`));};
    venueBox.append(btn);
  }
  const isDefaultTenant = !tenant || tenant.id === defaultId;
  if (tenant && !tenant.archive) {
    // Hapoel's supporter-wear archive: the asset library and the front-row camera that shows it
    document.getElementById('open-assets')?.setAttribute('hidden', '');
    const i=CAMERAS.findIndex(c => c.id === 'supporters');if(i>=0)CAMERAS.splice(i,1);
  }
  loadStage(12, 28, 'Building the stands…');
  const store = buildSeatStore(spec, plan);
  const flagPrints=loadMatchdayFlags(spec.matchdayFlags?.designs??[],store);
  if (store.warnings.length) console.warn(`seat plan: ${store.warnings.join('; ')}`);

  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const stage = createStage(canvas, spec);
  const viewDial = createViewDial(stage.dial, stage.camera, spec.stands);
  let dialReady = false; // shown with the panel, once the stadium is up
  const { scene, camera, controls, composer, renderer } = stage;

  const surroundings = buildSurroundings(spec, osm.contextBuildings);
  const pitch = buildPitch(spec, renderer);
  const vomitories = detectVomitories(spec, store);
  const stairMarks:StairMark[]=[];
  const terraces = (STADIUM==='teddy'?buildTeddyTerrace:buildTerraces)(store, { fences: spec.structures.supporterFences, vomitories,
    stairMarks:STADIUM==='bloomfield'||STADIUM==='teddy'?stairMarks:undefined });
  const seats = buildSeats(spec, store);
  const shell = buildShell(spec, store);
  scene.add(surroundings, pitch, terraces, seats.mesh, shell);
  const teddy=STADIUM==='teddy'?teddyMatch():undefined;
  if(teddy)scene.add(teddy.group);
  const podiums = buildPodiums(spec, vomitories, store, shell.crown);
  scene.add(podiums.group);
  const capo = spec.structures.capoPlatforms?.[0];
  const capoAnchors=(spec.structures.capoPlatforms??[]).map(p=>terraceAnchor(p,vomitories));
  if(spec.structures.standBanners?.length && spec.structures.supporterFences?.some(f=>f.id==='gate45-front-fence')){
    // Fit to the photographed hanging edges and the elevated capo pair. Allow
    // some breathing room at the sides on a narrower desktop/phone viewport.
    const fov=THREE.MathUtils.radToDeg(2*Math.atan(.292/Math.min(1.66,camera.aspect)));
    CAMERAS.push({id:'gate45-base',label:'Gate 4–5 · Matchday fence',
      pos:[15.5,9.63,38.62],target:[59,4.50,15.2],fov,nav:'interior'});
  }
  const leaders=(spec.structures.capoPlatforms??[]).map(p=>capoPair(p,vomitories));
  for(const l of leaders)scene.add(l.group);
  if (capo) {
    const c=capoAnchors[0];
    const [x,y,z]=c.front,[fx,fz]=c.facing;
    CAMERAS.push({id:'capo',label:'Capo platform · Gate 4–5',
      pos:[x+fx*20-fz*2,y+3.8,z+fz*20+fx*2],target:[x+fx*1.6,y-.38,z-1.8],fov:37,nav:'interior'});
    if(capo.id==='ultras-hapoel-capo'){
      const [rx,rz]=c.right;
      CAMERAS.push({id:'drumline',label:'Gate 5 · Drummers',
        pos:[x+fx*6.43-rx*.77,y+3.22,z+fz*6.43-rz*.77],
        target:[x-rx*2.25,y+.22,z-rz*2.25],fov:34,nav:'interior'});
    }
  }
  const st = buildStructures(spec, store);
  scene.add(st.group);
  // the camera stays inside the bowl or above it, never inside the structure
  const cameraBounds = buildCameraBounds(renderer, scene, [surroundings, pitch, terraces, seats.mesh, shell, podiums.group, st.group], {
    bowl: [terraces, seats.mesh, shell, podiums.group, st.group],
  });
  stage.setCameraBounds(cameraBounds);
  stage.attachFloodlights(st.floodlights);
  // what the volumetric smoke lights itself with, and the box it may fill
  fxStage.renderer = renderer;
  fxStage.floodlights = st.floodlights.rigs.map((r) => r.pos.clone());
  fxStage.boards = { halfL: spec.pitch.length / 2 + spec.structures.boards.offset, halfW: spec.pitch.width / 2 + spec.structures.boards.offset, y: spec.structures.boards.height / 2 };
  {
    const xs = spec.envelope.outline.map((p) => p[0]), zs = spec.envelope.outline.map((p) => p[1]);
    fxStage.bounds = new THREE.Box3(new THREE.Vector3(Math.min(...xs) - 20, 0, Math.min(...zs) - 20), new THREE.Vector3(Math.max(...xs) + 20, 80, Math.max(...zs) + 20));
  }
  stage.registerEmissive(st.boards.material, 0.55, 1.6);
  for (const g of podiums.glazing) stage.registerEmissive(g, 0.05, 1.1);
  const scoreboard = createScoreboard(STADIUM==='bloomfield'?undefined:spec.name.en);
  for (const s of st.screens) {
    const m = s.material as THREE.MeshStandardMaterial;
    m.emissiveMap = scoreboard.texture;
    m.color.set('#000');
    // an LED screen outshines daylight: under the ACES tone mapping (day exposure 0.9) 0.9 left its
    // white grey and its red dull
    stage.registerEmissive(m, 2.2, 1.4);
  }

  let tifoView: TifoView | null = null;
  // ── crowd ──
  // shirts, hand flags and rail banners download in parallel: each one in moves the bar on
  const dressing=[wardrobeReady,flagPrints,podiums.banners.ready] as const;
  let dressed=0;
  loadStage(28, 40, 'Dressing the crowd…');
  for(const p of dressing)void Promise.resolve(p).then(()=>{dressed++;loadStage(28+dressed*11,Math.min(64,40+dressed*11));},()=>{});
  const [wardrobe,matchFlags]=await Promise.all(dressing);
  loadStage(61, 74, 'Filling the stands…');
  const outfitNames = wardrobe.names;
  const crowd: CrowdLayer = buildCrowd(store, wardrobe.atlas,matchFlags,stairMarks.length);
  scene.add(crowd.group);
  const homePlatform=spec.structures.capoPlatforms?.find(p=>p.id==='ultras-hapoel-capo');
  const drums=homePlatform && createDrumline(store,homePlatform,vomitories,wardrobe.atlas);
  if(drums)scene.add(drums.group);
  const foreground=createForeground(store,scene,crowd,true);
  let photo:PhotoCamera|undefined,photoLoad:Promise<PhotoCamera>|undefined;
  let streamerLoad:AbortController|undefined;
  let selection=0,photoPending=false,currentTifo='';
  let sceneRevision=0;
  const railStudy=document.querySelector<HTMLInputElement>('#rail-study')!;
  const hasStudy=!!spec.structures.standBanners?.some(s=>s.placement==='estimated');
  document.getElementById('rail-study-control')!.hidden=!hasStudy;
  railStudy.checked=podiums.banners.study.visible=hasStudy && !!initial.railStudy;
  railStudy.onchange=()=>{podiums.banners.study.visible=railStudy.checked;sceneRevision++;queueLink();};
  let activeCam = 'aerial', seatMode = 'real', presetOrbit: Orbit | undefined;
  let cleanView=initial.clean;
  let linksReady = false, linkTimer = 0, lastShowTime = 0;
  const orbit = (): Orbit => [camera.position.x, camera.position.y, camera.position.z,
    controls.target.x, controls.target.y, controls.target.z, camera.fov];
  const tools=matchPanel(()=>{photo?.reset();queueLink();},()=>{
    const playing=photo?.togglePlay()??false;queueLink();return playing;
  });
  // Capture the settled orbit (including damping, keyboard movement, and bounds)
  // without writing browser history or touching the URL on every animation frame.
  controls.addEventListener('change', queueLink);
  function queueLink() {
    if (!linksReady) return;
    clearTimeout(linkTimer);
    linkTimer = window.setTimeout(() => {
      if (!photoPending) replaceAddress(sharedURL(cleanView, false));
    }, 350);
  }
  function sharedURL(clean: boolean, snapshot: boolean) {
    const p = orbit();
    const custom = !presetOrbit || p.some((n, i) => Math.abs(n-presetOrbit![i]) > .00005);
    // a show that is playing, or has played through, links as play=1: the opener watches it run
    // from the start. Paused partway, the link holds that moment (t=); at rest it needs neither.
    const show = tifoView?.player;
    const showRuns = !!show && (show.playing() || show.time() >= show.show.end);
    const showAt = show && !showRuns && show.time() !== show.show.rest ? Math.round(show.time() * 10) / 10 : undefined;
    return viewURL(location.origin, {
      stadium: STADIUM, tenant: isDefaultTenant ? undefined : tenant!.id, cam: activeCam, tifo: currentTifo, light: lightMode, mode: seatMode, crowd: crowdId,
      pose: custom ? p : undefined,
      time: photo?.active ? photo.time : show ? showAt : snapshot ? lastShowTime : undefined,
      playing: !!photo?.playing || showRuns, clean, railStudy:railStudy.checked,
    });
  }
  function replaceAddress(url: URL) {
    if (location.href !== url.href) history.replaceState(history.state, '', url.href);
  }
  const share = document.querySelector<HTMLButtonElement>('#share-view')!;
  const shareStatus = document.getElementById('share-status')!;
  const shareField = document.querySelector<HTMLInputElement>('#share-url')!;
  const cleanLink = document.querySelector<HTMLInputElement>('#share-clean')!;
  share.onclick = async () => {
    const url = sharedURL(cleanLink.checked, true);
    clearTimeout(linkTimer);
    replaceAddress(sharedURL(cleanView, true));
    shareField.hidden = true;
    try {
      await navigator.clipboard.writeText(url.href);
      shareStatus.textContent = 'View link copied.';
    } catch {
      shareField.value = url.href; shareField.hidden = false; shareField.focus(); shareField.select();
      shareStatus.textContent = 'Copy the selected link.';
    }
  };
  controls.addEventListener('start',()=>tools.hideOverlay());
  for (const [mesh, mat] of crowd.aoStandIns) stage.setAOStandIn(mesh, mat); // posed in the shader: AO must see the pose
  const profiles = new Map<string, CrowdProfile>();
  // flag artwork opens from the inspector of a fan carrying it, not from the panel
  const flagNames=new Map(matchFlags.map(f=>[f.asset,f.name]));
  let crowdId = 'none';
  // true once a person chose the crowd (the Crowd buttons, or ?crowd= in the link): a tifo's `crowd`
  // never replaces it. A crowd a tifo switched to, or the default, is not pinned and is followed on.
  let crowdPinned = false;
  let crowdRequest=0,tifoRequest=0,showSeeked=false,autoPlay:TifoPlayer|undefined;
  // the roles the crowd was last cast with: a show of several displays moves on to other flags
  let castKey='';
  // club cloths taken down for this tifo: bare in its footage, or behind its manuela while that is up
  let bareCloths:readonly string[]=[], clothKey='';
  const syncCloths=()=>{
    const ids=[...bareCloths,...(tifoView?.covered?.()??[])], key=ids.join();
    if(key!==clothKey){clothKey=key;podiums.banners.setAbsent(ids);}
  };
  // a show in parts: keeps the part buttons on the part being shown
  let showTick:(()=>void)|undefined;
  let updateReplayExposure:(()=>void)|undefined;
  let baseFans: Fan[] = [];
  let stairFans:StairSupporter[]=[];
  let ordinaryFans: Fan[] = [];
  let finalCast: Fan[] = [], percussionSeats:ReadonlySet<number>=new Set();
  // the visiting club, from the tifo's match: who fills the away end, and what the screens show
  let awayClub: string | undefined;
  const fillStands = () => {
    const profile = crowdId === 'none' ? undefined : profiles.get(crowdId);
    if (!profile) {baseFans = [];stairFans=[];}
    else {
      baseFans = generateCrowd(store, profile, 1, capoAnchors.find(c=>c.id===profile.bareTorso?.platform), awayClub);
      stairFans=generateStairCrowd(store,profile,stairMarks,1,capoAnchors.find(c=>c.id===profile.stairCrowd?.platform));
    }
    ordinaryFans=crowdId===spec.matchdayFlags?.crowd ? castMatchdayFlags(baseFans,matchFlags) : baseFans;
  };
  /** The match being shown, or none. Refills the stands when the visitors change; the caller recasts. */
  function setMatch(m: { home?: string; away?: string } | undefined) {
    scoreboard.show(m ?? (isDefaultTenant ? undefined : { home: tenant!.club })); // a club's screen shows its own colours
    if (m?.away === awayClub) return;
    awayClub = m?.away;
    if (profiles.get(crowdId)?.away) fillStands();
  }
  async function applyCrowd(id: string, pin = true) {
    const request=++crowdRequest;
    crowdId = id;
    crowdPinned = pin;
    if (id !== 'none') {
      const entry = spec.crowds?.find((c) => c.id === id);
      if (!entry) throw new Error(`no crowd profile ${id}`);
      if (!profiles.has(id)) profiles.set(id, await load<CrowdProfile>(`${base}/${entry.file}`));
      if(request!==crowdRequest)return;
    }
    fillStands();
    refreshCrowd();
    setOn('crowds', 'crowd', id);
    queueLink();
  }
  /** The crowd a tifo asks for (its `crowd`, if the stadium lists it), else the stadium's default. */
  const crowdFor = (want?: string) => spec.crowds?.find(c => c.id === want)?.id ?? spec.crowds?.find(c => c.id === tenant?.crowd)?.id ?? spec.crowds?.[0]?.id;
  /** A tifo opens, closes or fails: switch to its crowd, or back to the default, unless a person chose one. */
  async function followTifoCrowd(want?: string) {
    const id = crowdFor(want);
    if (!crowdPinned && id && id !== crowdId) await applyCrowd(id, false);
  }
  /** The crowd as shown: the profile's fans, with the active tifo's roles applied on top. */
  function refreshCrowd() {
    if(teddy)teddy.cloths.visible=crowdId==='hapoel-away';
    // Choreographed fans use the native instanced GLB bodies with their exact
    // prop/hand animation. Unassigned home fans can also get up-close actor rigs.
    foreground.suspend(!!tifoView);
    castKey=tifoView?.castKey?.()??'';
    const roster=tifoView ? tifoView.casting(baseFans) : currentTifo ? baseFans : ordinaryFans;
    finalCast=roster;
    const percussion=drums?.setRoster(roster,crowdId==='hapoel-home',tifoView?.reservedSeats?.());
    percussionSeats=percussion?.claimed??new Set();
    // Historical casting is keyed to actual tickets. Keep stair spectators in the same scene
    // but out of its flag/sheet assignments and the photographer's reserved foreground.
    const stairs = teddy && crowdId === 'hapoel-away'
      ? visitingStairs(stairMarks, roster, store.count)
      : tifoView && currentTifo === STREAMERS
        ? stairFans.filter(({mark}) => roster[mark.nearSeat]?.present) : stairFans;
    foreground.setRoster(percussion?.roster??roster,percussionSeats,stairs);
    // A standing fan's folded seat shows between their legs as stray coloured blocks: leave it out.
    const standing=new Uint8Array(store.count);
    for(const f of roster)if(f.present && f.stance==='stand')standing[f.seat]=1;
    seats.setHidden(i=>standing[i]===1);
  }

  // ── seat colouring ──
  const palette = new Map(spec.seating.palette.map((p) => [p.id, new THREE.Color(p.hex)]));
  const gateColor = new Map<string, THREE.Color>();
  const gatePalette = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#e6beff'];
  const tierColor = (name: string) => (name.startsWith('2') ? '#f2c14e' : name.startsWith('3') ? '#4fa3f7' : name.startsWith('4') ? '#ef6f6c' : '#b48cf2');
  const fanOf = new Map<string, string>();
  for (const f of spec.fanZones) for (const b of f.blocks) fanOf.set(b, f.color);
  const c = new THREE.Color();
  function colorSeats(mode: string) {
    for (let i = 0; i < store.count; i++) {
      const sec = store.sections[store.section[i]];
      if (mode === 'real') c.copy(palette.get(seatPaletteId(spec, store, i))!);
      else if (mode === 'gate') {
        const g = sec.gate ?? '?';
        if (!gateColor.has(g)) gateColor.set(g, new THREE.Color(gatePalette[gateColor.size % gatePalette.length]));
        c.copy(gateColor.get(g)!);
      } else if (mode === 'tier') c.set(tierColor(sec.name));
      else if (mode === 'fans') c.set(fanOf.get(sec.name) ?? '#5a5866');
      seats.setColor(i, c);
    }
    seats.commit();
  }

  // ── UI ──
  const camBox = document.getElementById('cams')!;
  for (const p of CAMERAS) {
    if (p.id==='photo') continue; // retired from the menu; old photo links open From 4–5 (below)
    const b = document.createElement('button');
    b.textContent = p.label;
    b.dataset.cam = p.id;
    b.onclick = () => flyTo(p);
    camBox.appendChild(b);
  }
  const setOn = (box: string, attr: string, v: string) =>
    document.querySelectorAll<HTMLButtonElement>(`#${box} button`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === v));
  document.querySelectorAll<HTMLButtonElement>('#light button').forEach((b) => (b.onclick = () => applyLight(b.dataset.light as LightMode)));
  document.querySelectorAll<HTMLButtonElement>('#modes button').forEach((b) => (b.onclick = () => applyMode(b.dataset.mode!)));
  let lightMode: LightMode = 'day';
  function applyLight(m: LightMode) {
    lightMode = m;
    sceneRevision++;
    stage.setLight(m);
    tifoView?.setNight(m === 'night');
    crowd.setNight(m === 'night');
    setOn('light', 'light', m);
    queueLink();
  }

  // ── tifos: tifos/index.json lists every tifo directory (the vite plugin writes it) ──
  const tifoBox = document.getElementById('tifos')!;
  // the clubs of this stadium: each opens its own view, with its own tifos and crowd
  const tenantNav = document.getElementById('tenants')!;
  if ((fullSpec.tenants?.length ?? 0) > 1) {
    for (const t of fullSpec.tenants!) {
      const a = document.createElement('a');
      a.textContent = t.name.en;
      a.href = plainViewURL(location.origin, { stadium: STADIUM, tenant: t.id === defaultId ? undefined : t.id, cam: 'aerial', tifo: '',
        light: 'day', mode: 'real', playing: false, clean: false }).href;
      if (t.id === tenant?.id) a.setAttribute('aria-current', 'page');
      tenantNav.appendChild(a);
    }
    tenantNav.hidden = false;
  }
  const tifoInfo = document.getElementById('tifo-info')!;
  const showBar = document.createElement('div');
  showBar.id = 'show-bar';
  showBar.hidden = true;
  document.body.append(showBar);
  setOn('tifos','tifo','');
  let videoCam: CameraPreset | null = null;
  // a show in parts dissolves between them as its video does: the last frame of the part that ends
  // (the canvas keeps its drawing buffer) fades out over the next one, which is already in place
  const dissolve = document.createElement('canvas');
  dissolve.id = 'dissolve';
  dissolve.hidden = true;
  canvas.after(dissolve);
  let dissolveFrom = 0, dissolveMs = 0;
  function startDissolve(seconds: number) {
    if (!(seconds > 0) || photo?.active || view.frozen) return;
    dissolve.width = canvas.width;
    dissolve.height = canvas.height;
    dissolve.getContext('2d')!.drawImage(canvas, 0, 0);
    dissolveFrom = performance.now();
    dissolveMs = seconds * 1000;
    dissolve.style.opacity = '1';
    dissolve.hidden = false;
  }
  function tickDissolve() {
    if (dissolve.hidden) return;
    const k = 1 - (performance.now() - dissolveFrom) / dissolveMs; // a plain crossfade, like the video's
    if (k <= 0) dissolve.hidden = true;
    else dissolve.style.opacity = k.toFixed(3);
  }
  const poseCam = (sol: NonNullable<TifoPose['solution']>): CameraPreset => {
    const pos = sol.position as [number, number, number];
    // The orbit pivot sits where the view ray first meets a seat. A fixed 100 m ahead can fall
    // outside the bowl for a low pitch-side pose, and the camera bounds then throw the camera out.
    const aim = new THREE.Raycaster(new THREE.Vector3(...pos), new THREE.Vector3(...(sol.forward as [number, number, number])).normalize());
    // A lens directly above the west bays can hit a nearby chair before
    // reaching the away end, or point into an aisle between visiting seats.
    if (teddy) aim.near = 5;
    const hit = aim.intersectObject(seats.pick, false)[0] ??
      (teddy ? aim.intersectObject(terraces, true)[0] : undefined);
    const reach = hit && hit.distance > 5 ? hit.distance : 100;
    const tgt = pos.map((v, k) => v + sol.forward[k] * reach) as [number, number, number];
    return { id: 'video', label: 'Video camera', pos, target: tgt, fov: sol.vfovDeg };
  };
  async function applyTifo(id: string, fillEmpty = true) {
    const request=++tifoRequest;
    sceneRevision++;
    streamerLoad?.abort();streamerLoad=undefined;
    currentTifo=id;
    bareCloths=[];clothKey='';
    crowd.setFlagPattern(null);
    podiums.banners.setAbsent();
    if(activeCam==='video'){activeCam='north';presetOrbit=undefined;setOn('cams','cam',activeCam);}
    if (tifoView) {
      for (const [mesh] of tifoView.aoStandIns) stage.setAOStandIn(mesh, null);
      scene.remove(tifoView.group);
      tifoView.dispose();
      tifoView = null;
    }
    stage.setExposureScale(1);
    videoCam = null;
    dissolve.hidden = true;
    tifoInfo.innerHTML = '';
    showBar.replaceChildren();
    showBar.hidden = true;
    showTick = undefined;
    updateReplayExposure = undefined;
    setOn('tifos', 'tifo', id);
    if (!id || id===STREAMERS) {
      setMatch(undefined);
      await followTifoCrowd();
      if(request!==tifoRequest)return;
    }
    if (id===STREAMERS && STADIUM==='bloomfield') {
      const loading=streamerLoad=new AbortController();
      refreshCrowd();
      tifoInfo.textContent='Loading streamers…';
      try {
        const {createStreamerDisplay}=await import('./match-day/streamers');
        const display=await createStreamerDisplay(store,loading.signal);
        if(request!==tifoRequest){display.dispose();return;}
        tifoView=display;
        scene.add(display.group);
        display.setNight(lightMode==='night');
        tifoInfo.textContent='Red and white streamers · reconstruction from the Gate 4–5 photograph.';
      } catch(error) {
        if(loading.signal.aborted)return;
        currentTifo='';setOn('tifos','tifo','');
        tifoInfo.textContent='Could not load the streamers. Select the display to retry.';
        console.error('Loading streamer display:',error);
      }
    } else if (id) {
      refreshCrowd();
      const t = await loadTifo(id).catch(async error=>{
        if(request===tifoRequest){
          currentTifo='';setOn('tifos','tifo','');
          tifoInfo.textContent='Could not load this tifo. Select it to retry.';
          console.warn('Loading tifo:',error);
          await followTifoCrowd();
          refreshCrowd();queueLink();
        }
        return null;
      });
      if(!t)return;
      if(request!==tifoRequest){for(const b of t.banners)b.texture.dispose();return;}
      setMatch(t.spec.match);
      const fp=t.spec.render?.flagPattern,hex=(id:string)=>t.spec.palette.find(c=>c.id===id)?.color;
      crowd.setFlagPattern(fp&&hex(fp.colors[0])&&hex(fp.colors[1])?{a:hex(fp.colors[0])!,b:hex(fp.colors[1])!,cols:fp.cols,rows:fp.rows}:null);
      tifoView = buildTifo(store, t, vomitories, spec.structures.stages ?? []);
      stage.setExposureScale(t.spec.render?.exposure ?? 1, t.spec.render?.night?.exposure);
      bareCloths=t.spec.absentStandCloths??[];syncCloths();
      tifoView.setNight(lightMode === 'night');
      scene.add(tifoView.group);
      for (const [mesh, mat] of tifoView.aoStandIns) stage.setAOStandIn(mesh, mat);
      // a tifo needs its people, and may name them (spec.crowd); a crowd picked by hand stays
      const want = crowdFor(t.spec.crowd);
      if (want && want !== crowdId && (crowdId === 'none' ? fillEmpty : !crowdPinned)) await applyCrowd(want, false);
      if(request!==tifoRequest)return;
      // the video camera: the part's own (show.chapters[].pose) for the part the show is at
      const partCams = t.chapterPoses.map((p) => (p?.solution ? poseCam(p.solution) : null));
      const partAt = (s: number) => (t.spec.show?.chapters ?? []).reduce((k, c, j) => (s >= c.t - 1e-3 ? j : k), -1);
      const sol = t.pose?.solution;
      videoCam = partCams[partAt(tifoView.player?.time() ?? 0)] ?? (sol ? poseCam(sol) : null);
      const m = t.spec.match;
      if (tifoView.player) {
        // a tifo that plays: its name and Play float over the stadium, not down in the panel
        // (phones put the same Play in their title chip, src/mobile.ts)
        // a show in parts: a button per part, each starting the show there
        const parts = t.spec.show?.chapters ?? [];
        showBar.innerHTML = `<div class="show-name"><b dir="rtl">${t.spec.title.he ?? ''}</b><span>${t.spec.title.en}</span></div>
          ${parts.length ? `<div class="show-parts" role="group" aria-label="Parts">${parts.map((c, k) =>
            `<button class="show-part" type="button" data-part="${k}" title="${k + 1}. ${c.title.en} (from ${c.t.toFixed(0)} s)"><i>${k + 1}</i><b dir="rtl">${c.title.he ?? c.title.en}</b></button>`).join('')}</div>` : ''}
          <button id="tifo-play" class="tifo-play" type="button"></button>
          <button id="tifo-reset" class="tifo-reset" type="button" title="Back to the start" aria-label="Back to the start">↺</button>`;
        showBar.hidden = cleanView;
      }
      tifoInfo.innerHTML = `<div class="tifo-title">${t.spec.title.he ?? ''} <span>${t.spec.title.en}</span></div>
        <div class="row"><span>By</span><b>${t.spec.by ?? '—'}</b></div>
        ${m ? `<div class="row"><span>Match</span><b>${m.home} – ${m.away} ${m.score ?? ''}</b></div>` : ''}
        <div class="row"><span>Stand</span><b>${t.spec.stands.map((s) => spec.stands[s].name.en).join(', ')}</b></div>
        ${videoCam ? '<button id="tifo-cam">View from the video camera</button>' : ''}`;
      document.getElementById('tifo-cam')?.addEventListener('click', () => videoCam && flyTo(videoCam));
      const player = tifoView.player;
      if (player) {
        const cues=t.spec.render?.night?.exposureCues;
        if(cues?.length){
          const base=t.spec.render?.exposure??1;
          updateReplayExposure=()=>{
            const time=player.time();
            let scale=cues[0][1];
            for(let i=1;i<cues.length;i++){
              const [end,value]=cues[i];
              if(time<end){
                const [start,previous]=cues[i-1];
                scale=THREE.MathUtils.lerp(previous,value,THREE.MathUtils.smoothstep(time,start,end));
                break;
              }
              scale=value;
            }
            stage.setExposureScale(base,scale);
          };
        }
        // a link's time (t=) is the show clock: the display as it stood then, paused; play=1 runs
        // the show once the stadium is up
        if (!showSeeked) {
          if (initial.time !== undefined) player.seek(initial.time);
          if (initial.playing) autoPlay = player;
        }
        showSeeked = true;
        const play = document.getElementById('tifo-play')!;
        const reset = document.getElementById('tifo-reset')!;
        const label = () => {
          const state = player.playing() ? 'playing' : player.time() >= player.show.end ? 'ended' : 'ready';
          play.dataset.state = state; // src/mobile.ts reads it
          play.textContent = state === 'playing' ? '❚❚ Pause' : state === 'ended' ? '↻ Play again' : '▶ Play';
          play.classList.toggle('on', state === 'playing');
          reset.hidden = player.time() === player.show.rest;
        };
        player.onChange = () => { label(); queueLink(); };
        const parts = player.show.chapters ?? [];
        if (parts.length) {
          const buttons = [...showBar.querySelectorAll<HTMLButtonElement>('.show-part')];
          buttons.forEach((b, k) => (b.onclick = () => { player.seek(parts[k].t); player.play(); }));
          let shown = -2;
          // the dissolve into a part: its own, or (going back to a part the footage cuts to) the show's
          const dissolveOf = (k: number) => parts[k]?.dissolveS ?? Math.max(0, ...parts.map((c) => c.dissolveS ?? 0));
          showTick = () => {
            const k = partAt(player.time());
            if (k === shown) return;
            if (shown !== -2) {
              startDissolve(dissolveOf(k));
              // watching from the video camera: cut to this part's, under the dissolve
              if (partCams[k]) {
                videoCam = partCams[k];
                if (activeCam === 'video') flyTo(videoCam, true);
              }
            }
            shown = k;
            buttons.forEach((b, j) => { b.classList.toggle('on', j === k); b.setAttribute('aria-pressed', String(j === k)); });
          };
          showTick();
        }
        play.onclick = () => (player.playing() ? player.pause() : player.play());
        reset.onclick = () => player.reset();
        label();
      }
    }
    refreshCrowd();
    queueLink();
  }
  const tifoList = tifoIndex.then(list => list.filter(x => x.stadium === STADIUM && (!tenant || (x.tenant ?? defaultId) === tenant.id)));
  // Gate 4–5 streamers is out of the menu while it's reworked; its link still opens it.
  const SHOW_STREAMERS=false;
  if(STADIUM==='bloomfield' && isDefaultTenant && SHOW_STREAMERS){
    const b=document.createElement('button');b.dataset.tifo=STREAMERS;b.textContent='Gate 4–5 streamers';
    b.onclick=()=>applyTifo(STREAMERS);tifoBox.appendChild(b);
  }
  tifoList.then((list) => {
      for (const t of list) {
        if (t.hidden) continue; // not ready to show; a direct link still opens it
        const b = document.createElement('button');
        b.textContent = t.title.he ? `${t.title.he} · ${t.title.en}` : t.title.en;
        b.dataset.tifo = t.id;
        b.onclick = () => applyTifo(t.id);
        tifoBox.appendChild(b);
      }
    })
    .catch(() => {}); // local reconstructed display is still available
  tifoBox.querySelector<HTMLButtonElement>('button[data-tifo=""]')!.onclick = () => applyTifo('');
  const crowdBox = document.getElementById('crowds')!;
  for (const cp of spec.crowds ?? []) {
    const b = document.createElement('button');
    b.dataset.crowd = cp.id;
    b.textContent = cp.id;
    load<CrowdProfile>(`${base}/${cp.file}`).then((p) => (b.textContent = p.name.en)).catch(() => {});
    b.onclick = () => applyCrowd(cp.id);
    crowdBox.appendChild(b);
  }
  crowdBox.querySelector<HTMLButtonElement>('button[data-crowd="none"]')!.onclick = () => applyCrowd('none');
  function applyMode(m: string) {
    seatMode=m;
    sceneRevision++;
    colorSeats(m);
    setOn('modes', 'mode', m);
    queueLink();
  }
  renderStats(spec, store);

  let fly: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; f0: number; f1: number; t: number } | null = null;
  const view = { frozen: false };
  controls.addEventListener('start', () => (fly = null)); // grabbing the view cancels a preset flight
  function leavePhoto() {
    selection++;photoPending=false;share.disabled=false;tools.show(false);delete canvas.dataset.photoReady;
    if(!photo?.active)return;
    photo.deactivate();
  }
  async function showPhoto() {
    if(STADIUM!=='bloomfield')return;
    const request=++selection;photoPending=true;
    share.disabled=true;
    tools.show(true,'Loading panoramic lens…');
    try {
      photoLoad??=import('./match-day/camera').then(m=>m.createPhotoCamera(stage,store,seats.pick))
        .catch(e=>{photoLoad=undefined;throw e;});
      photo=await photoLoad;
      if(request!==selection)return;
      fly=null;view.frozen=false;stage.setNavMode('free');
      photo.activate();canvas.dataset.photoReady='true';
      activeCam='photo';presetOrbit=orbit();
      setOn('cams','cam','photo');
      tools.show(true);
    } catch(e) {
      if(request===selection){leavePhoto();tools.show(true,'Could not load the panorama. Select the view to retry.');}
      console.error('Loading photo match:',e);
    } finally {if(request===selection){photoPending=false;share.disabled=false;queueLink();}}
  }
  function flyTo(p: CameraPreset, instant = false) {
    if(p.id==='photo'){void showPhoto();return;}
    leavePhoto();if(instant)fly=null;
    const to = new THREE.Vector3(...p.pos);
    const tt = new THREE.Vector3(...p.target);
    const f1 = p.fov ?? 42;
    activeCam=p.id;presetOrbit=[...p.pos,...p.target,f1];
    stage.setNavMode(p.nav ?? 'free');
    if (instant) {
      camera.position.copy(to);
      controls.target.copy(tt);
      camera.fov = f1;
      camera.updateProjectionMatrix();controls.update();camera.updateMatrixWorld();
      stage.resetNav();
    } else fly = { from: camera.position.clone(), to, tf: controls.target.clone(), tt, f0: camera.fov, f1, t: 0 };
    setOn('cams', 'cam', p.id);
    queueLink();
  }

  // inspector
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const insp = document.getElementById('inspector')!;
  let down: [number, number] | null = null;
  canvas.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
    let i:number|undefined;
    if(photo?.active) i=photo.pick(e.clientX,e.clientY);
    else {
      ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      i=ray.intersectObject(seats.pick, false)[0]?.instanceId;
    }
    if (i === undefined) {
      insp.hidden = true;
      return;
    }
    const sec = store.sections[store.section[i]];
    const col = new THREE.Color();
    seats.mesh.getColorAt(i, col);
    insp.innerHTML = `<div class="big">Block ${sec.name}</div>
      <div class="row"><span>Row</span><b>${store.row[i]}</b></div>
      <div class="row"><span>Seat</span><b>${store.seat[i]}</b></div>
      <div class="row"><span>Entrance</span><b>${store.group[i]}</b></div>
      <div class="row"><span>Gate</span><b>${sec.gate ?? '—'}</b></div>
      <div class="row"><span>Stand</span><b>${spec.stands[store.stand[i]].name.en}</b></div>
      <div class="row"><span>Height</span><b>${store.position[i * 3 + 1].toFixed(1)} m</b></div>
      <div class="row"><span>Colour</span><b><span class="swatch" style="background:#${col.getHexString()}"></span>${seatId(store, i)}</b></div>`;
    const fan = finalCast[i];
    if (fan?.present) {
      const row = document.createElement('div'), label = document.createElement('span'), name = document.createElement('b');
      const gear = [fan.outfit==='bare-torso'?'Shirtless':outfitNames.get(fan.outfit) ?? fan.outfit];
      if (fan.beanie) gear.push('UHTA beanie');
      if (fan.neckScarf) gear.push(fan.neckScarf === 'graffiti' ? 'Graffiti scarf' : 'Lyric scarf');
      row.className = 'row'; label.textContent = 'Wearing'; name.textContent = gear.join(' · ');
      row.append(label, name); insp.append(row);
      if(percussionSeats.has(i)){
        const role=row.cloneNode(false) as HTMLDivElement, title=document.createElement('span'), value=document.createElement('b');
        title.textContent='Role';value.textContent='Drummer';role.append(title,value);insp.append(role);
      }
      if(fan.flagAsset){
        const id=fan.flagAsset, b=document.createElement('button');
        b.type='button';b.textContent=flagNames.get(id)??id;b.onclick=()=>openAsset(id);
        insp.append(b);
      }
    }
    insp.hidden = false;
  });

  // Restore selections before the orbit: loading the photo view or solved video
  // camera later would otherwise overwrite a shared hand-framed shot.
  applyMode(initial.mode);
  applyLight(initial.light);
  const initialCam=initial.cam==='photo'?'north':initial.cam;
  const initialCamera=CAMERAS.find(p => p.id===initialCam && p.id!=='photo') ?? CAMERAS[0];
  flyTo(initialCamera.id==='photo'?CAMERAS[0]:initialCamera,true);
  const requestedCrowd=initial.crowd;
  const urlCrowd = requestedCrowd==='none'||spec.crowds?.some(c=>c.id===requestedCrowd) ? requestedCrowd : undefined;
  await applyCrowd(urlCrowd ?? crowdFor() ?? 'none', !!urlCrowd);
  loadStage(76, 88, initial.tifo ? 'Raising the tifo…' : 'Opening the gates…');
  if ((initial.tifo===STREAMERS && STADIUM==='bloomfield' && isDefaultTenant) ||
      (initial.tifo && (await tifoList.catch(()=>[])).some(t=>t.id===initial.tifo))) {
    await applyTifo(initial.tifo,requestedCrowd!=='none');
    if (initial.cam==='video' && videoCam) flyTo(videoCam, true);
  }
  if(initialCamera.id==='photo')await showPhoto();
  loadStage(88, 100, 'Switching on the floodlights…'); // first frames compile the shaders
  if(photo?.active) {
    photo.restorePlayback(initial.time ?? 7,initial.playing);
    tools.setPlaying(initial.playing);
  }
  if (initial.pose) {
    const [x,y,z,tx,ty,tz,fov]=initial.pose;
    camera.position.set(x,y,z);controls.target.set(tx,ty,tz);camera.fov=fov;
    camera.updateProjectionMatrix();controls.update();stage.resetNav();
  }
  const panel=document.getElementById('panel')!;
  panel.hidden=false;
  dialReady=true;
  if(cleanView){
    panel.remove();
    window.addEventListener('keydown',e=>{
      if(e.key!=='Escape' || !cleanView)return;
      document.body.insertBefore(panel,insp);cleanView=false;showBar.hidden=!tifoView?.player;
      replaceAddress(sharedURL(false,true));
      share.focus({preventScroll:true});
    });
  }

  // A solved video camera (tools/tifo/solve_camera.py) can be pinned with setPose(); orbiting is
  // suspended until unfreeze().
  function setPose(p: { position: number[]; forward: number[]; up: number[]; vfovDeg: number }) {
    leavePhoto();
    view.frozen = true;
    fly = null;
    camera.position.fromArray(p.position);
    camera.up.fromArray(p.up);
    camera.lookAt(camera.position.clone().add(new THREE.Vector3().fromArray(p.forward)));
    camera.fov = p.vfovDeg;
    camera.near = 1;
    camera.updateProjectionMatrix();
  }
  function unfreeze() {
    view.frozen = false;
    stage.resetNav();
    camera.up.set(0, 1, 0);
  }
  const timer = new THREE.Timer();
  const timeOffset = initial.cam === 'photo' ? 0 : initial.time ?? 0;
  const assetDialog=document.querySelector<HTMLDialogElement>('#asset-library')!;
  let frames = 0;
  renderer.setAnimationLoop(() => {
    timer.update();
    // Keep the last stadium frame underneath the modal without drawing two
    // WebGL scenes continuously. A cold asset deep link still completes boot.
    if(frames>=3 && assetDialog.open)return;
    const dt = timer.getDelta();
    if (fly) {
      fly.t = Math.min(1, fly.t + dt / 1.6);
      const k = fly.t < 0.5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2;
      camera.position.lerpVectors(fly.from, fly.to, k);
      controls.target.lerpVectors(fly.tf, fly.tt, k);
      camera.fov = fly.f0 + (fly.f1 - fly.f0) * k;
      camera.updateProjectionMatrix();
      if (fly.t >= 1) fly = null;
    } else if (!view.frozen) stage.keyNav(dt);
    if (!view.frozen) {
      controls.update();
      if(!photo?.active)stage.clampView(fly !== null, dt);
    }
    // the compass and zoom: not in a clean view link, the panoramic photo lens or a pinned pose
    viewDial.update(dialReady && !cleanView && !photo?.active && !view.frozen);
    // keep depth precision where the camera is looking (GTAO and shadows need it)
    const near = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) * 0.012, 0.3, 6);
    if (!photo?.active && !view.frozen && Math.abs(near - camera.near) > 0.05) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    lastShowTime=photo?.active ? photo.tick(dt) : timeOffset+timer.getElapsed();
    tifoView?.update(lastShowTime);
    updateReplayExposure?.();
    showTick?.();
    tickDissolve();
    // the show moved on to another display's flags: cast the crowd again
    if (tifoView?.castKey && tifoView.castKey() !== castKey) refreshCrowd();
    if (tifoView?.covered) syncCloths();
    for (const l of leaders) l.update(lastShowTime,camera,baseFans.length>0,!!photo?.active);
    drums?.update(lastShowTime,camera,!!photo?.active);
    foreground.update(lastShowTime,camera,canvas.clientHeight);
    // The panorama renders several directions from this eye, not just camera.frustum.
    crowd.update(tifoView?.crowdTime?.()??lastShowTime,camera,photo?.active?0:canvas.height,tifoView?.player?.time());
    if(photo?.active)photo.draw(sceneRevision+crowd.revision+(drums?.revision??0));
    else composer.render();
    if (++frames === 3) {
      linksReady=true;
      loaded();
      // let the loading screen fade and the display be seen at rest before it plays
      const p = autoPlay;
      autoPlay = undefined;
      if (p) setTimeout(() => { if (tifoView?.player === p && !p.playing()) p.play(); }, 1500);
      (window as unknown as { __ready: boolean }).__ready = true;
    }
  });
  const cam = (id: string, instant = true) => {
    const p = CAMERAS.find((c) => c.id === id) ?? (id === 'video' ? videoCam : null);
    if (p) flyTo(p, instant);
  };
  Object.assign(window, { stadium: { spec, store, seats, stage, vomitories, setPose, unfreeze, applyTifo, applyCrowd, crowd, cam, cameraBounds } });
}

function renderStats(spec: StadiumSpec, store: SeatStore) {
  const el = document.getElementById('stats')!;
  const byStand = new Map<string, number>();
  for (let i = 0; i < store.count; i++) byStand.set(store.stand[i], (byStand.get(store.stand[i]) ?? 0) + 1);
  const rows: [string, string][] = [
    ['Seats modelled', store.count.toLocaleString()],
    ['Official capacity', spec.facts.capacity.toLocaleString()],
    ['Blocks', String(store.sections.length)],
    ...(['north', 'east', 'south', 'west'] as const).map((s): [string, string] => [spec.stands[s].name.en, (byStand.get(s) ?? 0).toLocaleString()]),
  ];
  el.innerHTML = rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('');
}

main().catch((e) => {
  console.error(e);
  failed(e.message);
});
