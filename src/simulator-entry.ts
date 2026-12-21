import * as THREE from 'three';
import type { StadiumSpec } from './spec/types';
import { buildSeatStore, seatId, seatPaletteId, type SeatPlanFile, type SeatStore } from './geometry/seatplan';
import { buildPitch } from './render/pitch';
import { QUALITIES, QUALITY_KEY } from './render/quality';
import { framePolicy } from './render/frame-policy';
import { buildSeats, buildTerraces } from './render/stands';
import { venueCameras, venueFor, type CameraPreset } from './venues';
import { createMatch } from './simulator/match';
import { createReplay, replayLink } from './simulator/replay';
import { buildShell } from './render/shell';
import { buildRoof } from './render/roof';
import { buildStructures } from './render/structures';
import { buildPodiums } from './render/podiums';
import { detectVomitories } from './geometry/vomitories';
import type { StairMark } from './geometry/stair-marks';
import { terraceAnchor } from './crowd/capo-terrace';
import { capoPair } from './crowd/capo-pair';
import { buildSurroundings, createStage, type LightMode } from './render/scene';
import { buildCameraBounds } from './render/camera-bounds';
import type { TifoIndexEntry } from './tifo/types';
import { compileBlueprint } from './tifo/primitives/compiler';
import { stadiumGeometryVersion } from './tifo/primitives/geometry-version';
import type { TifoBlueprint } from './tifo/primitives/schema';
import { extractStadiumAIContext, resolveSpanQuery } from './tifo/primitives/stand-address';
import { buildCrowd, type CrowdLayer } from './crowd/layer';
import { loadWardrobe } from './crowd/baked-wardrobe';
import { prepareMatchdayFlags } from './crowd/matchday-flags';
import type { CrowdProfile } from './crowd/types';
import {matchPanel} from './match-day/panel';
import type {PhotoCamera} from './match-day/camera';
import {readView, viewURL, type Orbit} from './view-link';
import {stage as loadStage, loaded, failed} from './loading';
import { createViewDial } from './view-dial';
import { fxStage } from './render/fx-layer';
import { createScoreboard } from './render/scoreboard';
import { defaultTenant, forTenant, pickTenant } from './tenant';
import {withBase} from './base-path';

const initial = readView(new URL(location.href));
const STADIUM = initial.stadium;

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
  const [fullSpec, plan, osm, venue, allTifos] = await Promise.all([
    load<StadiumSpec>(`${base}/stadium.json`),
    load<SeatPlanFile>(`${base}/derived/seatplan.json`),
    load<{ contextBuildings: { footprint: [number, number][]; height: number | null }[] }>(`${base}/derived/osm-frame.json`),
    venueFor(STADIUM),
    load<TifoIndexEntry[]>('/tifos/index.json').catch(() => [] as TifoIndexEntry[]),
  ]);
  // The club whose view this is (src/tenant.ts): only its tifos, crowd, cloths and archive are in it.
  const tenant = pickTenant(fullSpec, initial.tenant, allTifos.find(t => t.id === initial.tifo && t.stadium === STADIUM)?.tenant);
  const defaultId = defaultTenant(fullSpec)?.id;
  const spec = forTenant(fullSpec, tenant);
  document.title=`Tifo Museum — ${spec.name.en}${tenant?' · '+tenant.name.en:''}`;
  for(const el of document.querySelectorAll('.loading-title,#panel header .title'))el.textContent=spec.name.en;
  document.querySelector('#panel .subtitle')!.textContent=`${spec.name.he} · ${spec.location.city}`;
  if (STADIUM !== 'bloomfield') {
    document.querySelector('#rotate p')!.textContent = `${spec.name.en} needs the whole width. Rotate to landscape to step into the stadium.`;
  }
  const backMuseum = document.querySelector<HTMLAnchorElement>('#back-museum');
  if (backMuseum) backMuseum.href = withBase('/');
  const isDefaultTenant = !tenant || tenant.id === defaultId;
  const tifoList = allTifos.filter(x => x.stadium === STADIUM && (!tenant || (x.tenant ?? defaultId) === tenant.id));
  const initialDisplay = (isDefaultTenant && initial.tifo === venue.standalone?.id) || tifoList.some(t => t.id === initial.tifo)
    ? initial.tifo : '';
  loadStage(12, 28, 'Building the stands…');
  const store = buildSeatStore(spec, plan);
  const flagPrints = prepareMatchdayFlags(spec.matchdayFlags?.designs ?? [], store, !!initialDisplay || initial.crowd === 'none');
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
  const terraces = (venue.terraces ?? buildTerraces)(store, {
    fences: spec.structures.supporterFences, vomitories, stairMarks: venue.collectStairs ? stairMarks : undefined,
  });
  const seats = buildSeats(spec, store);
  const roof = spec.envelope.roof ? buildRoof(spec, store) : null;
  const shell = roof ?? buildShell(spec, store);
  scene.add(surroundings, pitch, terraces, seats.mesh, shell);
  const signage = venue.signage?.();
  if (signage) scene.add(signage.group);
  const podiums = buildPodiums(spec, vomitories, store, shell.crown);
  scene.add(podiums.group);
  const capoAnchors=(spec.structures.capoPlatforms??[]).map(p=>terraceAnchor(p,vomitories));
  const CAMERAS = venueCameras(venue, spec, capoAnchors, camera.aspect);
  if (tenant && !tenant.archive) {
    // Hapoel's front-row supporter-wear camera
    const i=CAMERAS.findIndex(c => c.id === 'supporters');if(i>=0)CAMERAS.splice(i,1);
  }
  const leaders=(spec.structures.capoPlatforms??[]).map(p=>capoPair(p,vomitories));
  for(const l of leaders)scene.add(l.group);
  const st = buildStructures(spec, store);
  scene.add(st.group);
  // the camera stays inside the bowl or above it, never inside the structure
  const cameraBounds = buildCameraBounds(renderer, scene, [surroundings, pitch, terraces, seats.mesh, shell, podiums.group, st.group], {
    bowl: [terraces, seats.mesh, shell, podiums.group, st.group],
  });
  stage.setCameraBounds(cameraBounds);
  const floodlights = roof && !st.floodlights.rigs.length ? roof.floodlights : st.floodlights;
  stage.attachFloodlights(floodlights);
  // what the volumetric smoke lights itself with, and the box it may fill
  fxStage.renderer = renderer;
  fxStage.floodlights = floodlights.rigs.map((r) => r.pos.clone());
  fxStage.boards = { halfL: spec.pitch.length / 2 + spec.structures.boards.offset, halfW: spec.pitch.width / 2 + spec.structures.boards.offset, y: spec.structures.boards.height / 2 };
  {
    const xs = spec.envelope.outline.map((p) => p[0]), zs = spec.envelope.outline.map((p) => p[1]);
    fxStage.bounds = new THREE.Box3(new THREE.Vector3(Math.min(...xs) - 20, 0, Math.min(...zs) - 20), new THREE.Vector3(Math.max(...xs) + 20, 80, Math.max(...zs) + 20));
  }
  stage.registerEmissive(st.boards.material, 0.55, 1.6);
  for (const g of podiums.glazing) stage.registerEmissive(g, 0.05, 1.1);
  for (const e of roof?.emissives ?? []) stage.registerEmissive(e.material, e.day, e.night, e.golden);
  const scoreboard = createScoreboard(venue.clubScreens ? undefined : spec.name.en, tenant?.club);
  for (const s of st.screens) {
    const m = s.material as THREE.MeshStandardMaterial;
    m.emissiveMap = scoreboard.texture;
    m.color.set('#000');
    // an LED screen outshines daylight: under the ACES tone mapping (day exposure 0.9) 0.9 left its
    // white grey and its red dull
    stage.registerEmissive(m, 2.2, 1.4);
  }

  // ── crowd ──
  // shirts, hand flags and rail banners download in parallel: each one in moves the bar on
  const dressing=[wardrobeReady,flagPrints,podiums.banners.ready] as const;
  let dressed=0;
  loadStage(28, 40, 'Dressing the crowd…');
  for(const p of dressing)void Promise.resolve(p).then(()=>{dressed++;loadStage(28+dressed*11,Math.min(64,40+dressed*11));},()=>{});
  const [wardrobe, prints] = await Promise.all(dressing);
  loadStage(61, 74, 'Filling the stands…');
  const outfitNames = wardrobe.names;
  const crowd: CrowdLayer = buildCrowd(store, wardrobe.atlas, prints.flags, stairMarks.length);
  scene.add(crowd.group);
  let photo:PhotoCamera|undefined,photoLoad:Promise<PhotoCamera>|undefined;
  let selection=0,photoPending=false;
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
    const player = match.tifoView?.player;
    const show = player && replayLink(player);
    const url = viewURL(location.origin, {
      stadium: STADIUM, tenant: isDefaultTenant ? undefined : tenant!.id, cam: activeCam, tifo: match.currentTifo,
      light: lightMode, mode: seatMode, crowd: match.crowdId,
      pose: custom ? p : undefined,
      time: photo?.active ? photo.time : show ? show.time : snapshot ? lastShowTime : undefined,
      playing: !!photo?.playing || !!show?.playing, clean, railStudy:railStudy.checked,
    });
    if (initialQualityOverride) url.searchParams.set('quality', stage.quality);
    return url;
  }
  const initialQualityOverride = new URLSearchParams(location.search).has('quality');
  for (const quality of QUALITIES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.quality = quality;
    button.textContent = quality[0].toUpperCase() + quality.slice(1);
    button.classList.toggle('on', quality === stage.quality);
    button.setAttribute('aria-pressed', String(quality === stage.quality));
    button.onclick = () => {
      if (quality === stage.quality) return;
      const url = sharedURL(cleanView, true);
      // Unlike sharing a replay, a quality change should resume at the current cut.
      const player = match.tifoView?.player;
      if (player && !photo?.active) {
        url.searchParams.set('t', String(player.time()));
        if (!player.playing()) url.searchParams.delete('play');
      }
      try { localStorage.setItem(QUALITY_KEY, quality); } catch { /* URL still works */ }
      url.searchParams.set('quality', quality);
      location.assign(url);
    };
    document.getElementById('quality')!.append(button);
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
    match.setNight(m === 'night');
    setOn('light', 'light', m);
    queueLink();
  }

  // ── active exhibit: switching between tifos now lives in the Museum gallery (/) ──
  const tifoBox = document.getElementById('tifos')!;
  const tifoById = new Map(tifoList.map((t) => [t.id, t]));
  function renderActiveExhibit(id: string) {
    tifoBox.replaceChildren();
    const active = id ? tifoById.get(id) : undefined;
    if (id) {
      const activeBtn = document.createElement('button');
      activeBtn.type = 'button';
      activeBtn.dataset.tifo = id;
      activeBtn.className = 'on';
      activeBtn.textContent = active
        ? active.title.he && active.title.he !== active.title.en
          ? `${active.title.he} · ${active.title.en}`
          : active.title.en
        : id;
      activeBtn.onclick = () => applyTifo(id);
      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.dataset.tifo = '';
      hideBtn.textContent = 'הסתר תפאורה';
      hideBtn.onclick = () => applyTifo('');
      tifoBox.append(activeBtn, hideBtn);
    } else {
      const noneBtn = document.createElement('button');
      noneBtn.type = 'button';
      noneBtn.dataset.tifo = '';
      noneBtn.className = 'on';
      noneBtn.textContent = 'ללא תפאורה';
      noneBtn.onclick = () => applyTifo('');
      tifoBox.append(noneBtn);
    }
    const browse = document.createElement('a');
    browse.className = 'museum-switch';
    browse.href = withBase(`/?venue=${encodeURIComponent(STADIUM)}`);
    browse.textContent = id ? 'החלף תפאורה במוזיאון ←' : 'לתפאורות במוזיאון ←';
    tifoBox.append(browse);
  }
  const replay = createReplay({
    canvas, pick: seats.pick, terraces, venue, spec, initial, flyTo, queueLink,
    clean: () => cleanView,
    canDissolve: () => !photo?.active && !view.frozen,
    watchingVideo: () => activeCam === 'video',
    setExposure: stage.setExposureScale,
  });
  const match = createMatch({
    spec, allCrowds: fullSpec.crowds, tenant, venue, signage, stage, seats, store, vomitories, anchors: capoAnchors, leaders,
    stairMarks, crowd, atlas: wardrobe.atlas, prints, replay, initialDisplay, queueLink,
    loadProfile: file => load<CrowdProfile>(`${base}/${file}`),
    showScore: m => scoreboard.show(m ?? (isDefaultTenant ? undefined : { home: tenant!.club })),
    setAbsent: podiums.banners.setAbsent,
    onCrowd(id) { sceneRevision++; setOn('crowds', 'crowd', id); },
    onTifo(id) {
      sceneRevision++;
      if (activeCam === 'video') {
        activeCam = CAMERAS.some(c => c.id === 'north') ? 'north' : CAMERAS[0].id;
        presetOrbit = undefined;
        setOn('cams', 'cam', activeCam);
      }
      renderActiveExhibit(id);
    },
  });
  const { applyTifo, applyCrowd } = match;
  renderActiveExhibit('');
  const crowdBox = document.getElementById('crowds')!;
  for (const cp of spec.crowds ?? []) {
    const b = document.createElement('button');
    b.dataset.crowd = cp.id;
    b.textContent = cp.id;
    match.getProfile(cp.id).then((p) => (b.textContent = p.name.en)).catch(() => {});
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
    if (!venue.photo) return;
    const request=++selection;photoPending=true;
    share.disabled=true;
    tools.show(true,'Loading panoramic lens…');
    try {
      photoLoad ??= venue.photo(stage, store, seats.pick)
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
    const fan = match.finalCast[i];
    if (fan?.present) {
      const row = document.createElement('div'), label = document.createElement('span'), name = document.createElement('b');
      const gear = [fan.outfit==='bare-torso'?'Shirtless':outfitNames.get(fan.outfit) ?? fan.outfit];
      if (fan.beanie) gear.push('UHTA beanie');
      if (fan.neckScarf) gear.push(fan.neckScarf === 'graffiti' ? 'Graffiti scarf' : 'Lyric scarf');
      row.className = 'row'; label.textContent = 'Wearing'; name.textContent = gear.join(' · ');
      row.append(label, name); insp.append(row);
      if(match.percussionSeats.has(i)){
        const role=row.cloneNode(false) as HTMLDivElement, title=document.createElement('span'), value=document.createElement('b');
        title.textContent='Role';value.textContent='Drummer';role.append(title,value);insp.append(role);
      }
      if(fan.flagAsset){
        const id=fan.flagAsset, flagRow=row.cloneNode(false) as HTMLDivElement, title=document.createElement('span'), value=document.createElement('b');
        title.textContent='Flag';value.textContent=prints.flags.find(f=>f.asset===id)?.name??id;flagRow.append(title,value);insp.append(flagRow);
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
  await match.restoreCrowd(initial.crowd);
  loadStage(76, 88, initial.tifo ? 'Raising the tifo…' : 'Opening the gates…');
  if (initialDisplay) {
    await applyTifo(initialDisplay, initial.crowd !== 'none');
    if (initial.cam === 'video' && replay.videoCam) flyTo(replay.videoCam, true);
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
      document.body.insertBefore(panel,insp);cleanView=false;replay.reveal();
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
  timer.connect(document);
  const drawFrame = framePolicy(camera, stage.quality === 'performance');
  const seatPixels = stage.quality === 'performance' ? 9 : stage.quality === 'auto' ? 4 : 0;
  const invalidate = () => { sceneRevision++; };
  window.addEventListener('resize', invalidate);
  document.addEventListener('visibilitychange', invalidate);
  canvas.addEventListener('webglcontextrestored', invalidate);
  THREE.DefaultLoadingManager.onProgress = invalidate;
  const timeOffset = initial.cam === 'photo' ? 0 : initial.time ?? 0;
  let frames = 0;
  renderer.setAnimationLoop((now) => {
    timer.update();
    if(frames>=3 && document.hidden)return;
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
    const active = frames < 3 || !!fly || !!photo?.active || !!match.tifoView?.player?.playing();
    const animated = match.crowdId !== 'none' || !!match.currentTifo;
    if (!drawFrame(now, sceneRevision + match.revision, animated, active)) return;
    if (seatPixels) seats.updateDetail(camera, canvas.height, photo?.active ? 0 : seatPixels);
    lastShowTime=photo?.active ? photo.tick(dt) : timeOffset+timer.getElapsed();
    match.update(lastShowTime, !!photo?.active, canvas);
    if(photo?.active)photo.draw(sceneRevision + match.revision);
    else composer.render();
    if (++frames === 3) {
      linksReady=true;
      loaded();
      // let the loading screen fade and the display be seen at rest before it plays
      replay.ready();
      (window as unknown as { __ready: boolean }).__ready = true;
    }
  });
  const cam = (id: string, instant = true) => {
    const p = CAMERAS.find((c) => c.id === id) ?? (id === 'video' ? replay.videoCam : null);
    if (p) flyTo(p, instant);
  };
  const blueprintTextures = new Map<string, Promise<THREE.Texture>>();
  const applyBlueprint = async (bp: TifoBlueprint, allowBlob = false) => {
    const compiled = await compileBlueprint(bp, { spec, store, vomitories }, { textureCache: blueprintTextures, allowBlob });
    await match.applyLoadedTifo(compiled.loaded, true);
    applyLight(bp.lighting);
    sceneRevision++;
    return compiled;
  };
  const geometryVersion = stadiumGeometryVersion(spec, store);
  const aiContext = () => extractStadiumAIContext(spec, store, vomitories, geometryVersion, outfitNames.keys());
  Object.assign(window, {
    stadium: {
      spec, store, seats, stage, vomitories, setPose, unfreeze, applyTifo, applyBlueprint, applyCrowd,
      crowd, cam, cameraBounds, geometryVersion, aiContext, resolveSpan: (stand: 'north' | 'east' | 'south' | 'west', region: 'all' | 'left-half' | 'right-half' | 'center' | 'lower-tier' | 'upper-tier' = 'all') => resolveSpanQuery(store, vomitories, stand, region),
    },
  });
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
