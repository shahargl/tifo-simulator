import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sampleGate, baselineFans } from './bloomfield';
import { createHeroRow, loadCharacters } from './hero-row';
import { createMiddleRow } from './middle-row';
import { photoCast } from './photo-cast';
import { attachPhotoCompare } from './photo-compare';
import { photoPreset,makePhotoLens } from './photo-preset';
import { referenceRay } from './reference-camera';
import { createReferenceScene } from './reference-scene';
import { referenceTreads } from './photo-treads';
import { referencePopulation,crowdDaylight } from './photo-population';
import { dressPhotoHats,placePhotoActors } from './photo-hats';
import { photoHair } from './photo-hair';
import { photoPhones } from './photo-phones';
import { clearRearWalkway, photoStructures } from './photo-arena';
import { mouldedSeats } from './photo-chairs';
import { attachMatchDetails } from './match-details';
import summerURL from './assets/summer/supporter.glb?url';
import type { Cue } from './identity';
import { buildCrowd } from '../../src/crowd/layer';
import { generateCrowd } from '../../src/crowd/generate';
import { terraceAnchor } from '../../src/crowd/capo-terrace';
import type { CrowdProfile, Fan } from '../../src/crowd/types';
import { buildSeats, buildTerraces } from '../../src/render/stands';
import { buildPitch } from '../../src/render/pitch';
import { buildStructures } from '../../src/render/structures';
import { buildPodiums } from '../../src/render/podiums';
import { detectVomitories } from '../../src/geometry/vomitories';
import { buildShell } from '../../src/render/shell';
import { seatPaletteId } from '../../src/geometry/seatplan';
import type { StadiumSpec } from '../../src/spec/types';
import specData from '../../stadiums/bloomfield/stadium.json';
import planData from '../../stadiums/bloomfield/derived/seatplan.json';
import homeData from '../../stadiums/bloomfield/crowds/hapoel-home.json';
import type { SeatPlanFile } from '../../src/geometry/seatplan';

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const sources = import.meta.glob<string>('./assets/*.glb', { eager: true, import: 'default', query: '?url' });
const urls = Object.keys(sources).sort().map(key=>sources[key]);
const status = $<HTMLDivElement>('status');
const query = new URLSearchParams(location.search);
async function main() {
  // Start loading now; show the original row while the character library is in flight.
  const pending = loadCharacters([...urls,summerURL]).then(lib=>({lib}),error=>({error}));
  const spec = specData as unknown as StadiumSpec;
  const gate = sampleGate(spec, planData as unknown as SeatPlanFile);
  const {store} = gate;
  const profile=homeData as unknown as CrowdProfile;
  const platform=spec.structures.capoPlatforms?.find(p=>p.id===profile.bareTorso?.platform);
  const homeAnchor=platform && terraceAnchor(platform,detectVomitories(spec,store));
  const canvas = $<HTMLCanvasElement>('view');
  const renderer = new T.WebGLRenderer({canvas, antialias:true, powerPreference:'high-performance'});
  renderer.info.autoReset=false; // count all lens sectors, not just the fullscreen pass
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new T.Scene();
  scene.background = new T.Color('#b6d2e6');
  scene.fog = new T.FogExp2('#cadeec', 0.0019);
  const camera = new T.PerspectiveCamera(54, 1, 0.045, 700);
  const controls = new OrbitControls(camera, canvas);
  let dirty=true;
  controls.addEventListener('change',()=>{dirty=true;});
  controls.enableDamping = true; controls.minDistance = 0.3; controls.maxDistance = 120;
  const resize = () => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    camera.updateProjectionMatrix();
    dirty=true;
  };
  window.addEventListener('resize', resize); resize();
  const hemisphere=new T.HemisphereLight('#e5f1ff', '#b5a28a', 1.85);
  scene.add(hemisphere);
  const sun = new T.DirectionalLight('#fff0d4', 2.45);
  const focus = new T.Vector3(...gate.spectator.position).add(new T.Vector3(-2, 0.7, 0));
  sun.target.position.copy(focus); sun.position.copy(focus).add(new T.Vector3(-13, 19, -10));
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {left:-7, right:7, top:7, bottom:-7, near:5, far:45});
  sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias = 0.012;
  scene.add(sun, sun.target);

  const originalPositions=store.position, photoStore=referenceTreads(store);
  const palette = new Map(spec.seating.palette.map(p => [p.id, new T.Color(p.hex)]));
  function terrain(s:typeof store) {
    const seats = buildSeats(spec,s);
    for (let i=0; i<s.count; i++) seats.setColor(i, palette.get(seatPaletteId(spec,s,i))!);
    seats.commit();
    const group=new T.Group();
    const shell=buildShell(spec,s);
    group.add(seats.mesh,buildTerraces(s),s===photoStore?clearRearWalkway(shell):shell,
      buildPodiums(spec,detectVomitories(spec,s),undefined,shell.crown).group);
    if (s===photoStore) group.add(mouldedSeats(seats.mesh,s));
    group.traverse(o=>{if(o instanceof T.Mesh)o.castShadow=false;});
    return group;
  }
  const originalTerrain=terrain(store);
  const originalStructures=buildStructures(spec,store).group;
  let photoTerrain:T.Group|undefined;
  const stadium = new T.Group();
  stadium.add(originalTerrain, buildPitch(spec, renderer), originalStructures);
  stadium.traverse(o => { if (o instanceof T.Mesh) o.castShadow = false; });
  scene.add(stadium);
  const dressing=createReferenceScene(scene,stadium,photoStore);
  const lens=makePhotoLens();
  let updateDetails:((time:number)=>void)|undefined;
  let freeDress=()=>{};
  let candid:ReturnType<typeof photoPhones>|undefined;

  let seed = Math.trunc(Number(query.get('seed') ?? 5)) || 0;
  let fans = gate.row(seed), indices = gate.indices;
  let photo:ReturnType<typeof photoCast> | undefined;
  let hero: ReturnType<typeof createHeroRow> | undefined;
  let middle: ReturnType<typeof createMiddleRow> | undefined;
  let lib: Awaited<ReturnType<typeof loadCharacters>> | undefined;
  let summerBody:T.Object3D|undefined;
  const old = buildCrowd(store);
  let background: ReturnType<typeof buildCrowd> | undefined;
  let crowdLight:((on:boolean)=>void)|undefined;
  let baseline = true, filled = false, cue: Cue = 'watch';
  const photoStart=!query.has('view') || query.get('view')==='photo';
  let paused = photoStart || query.has('t') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let time = Math.max(0, Number(query.get('t') ?? (photoStart?7:0)) || 0);
  scene.add(old.group);
  function refreshBaseline() {
    let data = baselineFans(fans, indices);
    if (cue === 'chant') data = data.map((f,k): Fan => ({
      ...f,
      pose: ({both:'armsUp', fist:'fist', clap:'clap', nod:'rest'} as const)[fans[k].gesture],
      motion: ({both:'bounce', fist:'pump', clap:'clap', nod:'sway'} as const)[fans[k].gesture],
    }));
    if (photo) data.push(...baselineFans(photo.middle.map(a=>a.fan),photo.middle.map(a=>a.i))
      .filter(()=>filled));
    old.setFans(data);
    old.group.visible = baseline; if (hero) hero.group.visible = !baseline;
    if (middle) middle.group.visible=!baseline && filled;
  }
  let crowdDirty=true;
  let roster:Fan[] | undefined,photoRoster:Fan[] | undefined;
  function fill(yes: boolean) {
    if (yes && crowdDirty) {
      const reserved = new Set(photo?.excluded ?? gate.indices);
      // The fixed A/B patch ends one tread in front of the viewpoint. Reserve a
      // shoulder/arm's reach around the cameras too: legacy arms shouldn't clip the lens.
      for (let i=0;!photo && i<store.count;i++) {
        const [x,y,z] = store.position.subarray(3*i,3*i+3);
        for (const p of [gate.spectator.position,gate.neighbour.position]) {
          if (y>=p[1] && Math.hypot(x-p[0],z-p[2])<0.92) reserved.add(i);
        }
      }
      if (!background) {background=buildCrowd(store);crowdLight=crowdDaylight(background.group);scene.add(background.group);}
      crowdLight?.(!!photo);
      roster ??= generateCrowd(store,profile,1,homeAnchor);
      if (photo) photoRoster??=referencePopulation(roster,store);
      background.setFans((photo?photoRoster!:roster).filter(f => !reserved.has(f.seat)));
      crowdDirty=false;
    }
    filled = yes;
    if (background) background.group.visible = yes;
    if (middle) middle.group.visible=!baseline && yes;
  }
  function setCast(inPhoto:boolean) {
    store.position=inPhoto?photoStore.position:originalPositions;
    if (inPhoto && !photoTerrain) {
      photoTerrain=terrain(photoStore);photoTerrain.add(photoStructures(spec,photoStore));
      // The reference-only sign/facade overrides look up named meshes. Put
      // the active match set first, so they never override the hidden A/B set.
      stadium.remove(originalTerrain,originalStructures);stadium.add(photoTerrain,originalTerrain,originalStructures);
    }
    originalStructures.visible=!inPhoto;
    originalTerrain.visible=!inPhoto;if (photoTerrain) photoTerrain.visible=inPhoto;
    const nextPhoto=inPhoto?photoCast(store,photoPreset.position,photoPreset.target,seed,{ray:referenceRay}):undefined;
    const next=nextPhoto?.fans ?? gate.row(seed);
    const summerKeys=new Set(nextPhoto?.blocking.filter(m=>m.mark.summer).map(m=>m.key));
    const nextHero=lib?createHeroRow({...lib,templateFor:f=>summerKeys.has(f.key)?summerBody:undefined},next,inPhoto?32:24):undefined;
    const nextMiddle=lib&&nextPhoto?createMiddleRow(lib,nextPhoto.middle.map(a=>a.fan)):undefined;
    freeDress();freeDress=()=>{};candid?.dispose();candid=undefined;
    if (nextHero && nextPhoto) {
      const freeHats=dressPhotoHats(nextHero.group,nextPhoto.hats);
      const freeHair=photoHair(nextHero.group,nextPhoto.fans);
      freeDress=()=>{freeHair();freeHats();};
      nextHero.update(7,'watch');
      const blocking=placePhotoActors(nextHero.group,nextPhoto.blocking);
      candid=photoPhones(nextHero.group,nextPhoto.blocking);
      if (query.has('diagnostics')) canvas.dataset.blocking=JSON.stringify(blocking);
    }
    hero?.dispose();middle?.dispose();photo=nextPhoto;fans=next;indices=photo?.indices ?? gate.indices;
    hero=nextHero;middle=nextMiddle;
    if (hero) scene.add(hero.group);
    if (middle) scene.add(middle.group);
    crowdDirty=true;
    fill(filled);
    refreshBaseline();
  }
  const selector = $<HTMLSelectElement>('camera');
  const comparePhoto=attachPhotoCompare(()=>place('photo'));
  controls.addEventListener('start',()=>comparePhoto.orbit());
  function place(view: string) {
    const inPhoto=view==='photo';
    comparePhoto.show(inPhoto);
    resize();
    if (inPhoto!==!!photo) setCast(inPhoto);
    dressing.setActive(inPhoto);
    hemisphere.visible=sun.visible=!inPhoto;
    if (inPhoto) updateDetails??=attachMatchDetails(scene);
    // Consume pending inertial rotation before snapping back to the calibrated frame.
    controls.enableDamping=false;controls.update();controls.enableDamping=true;
    camera.fov=inPhoto?photoPreset.vfov:54;camera.updateProjectionMatrix();
    const anchor = view === 'next' ? gate.neighbour : gate.spectator;
    const eye = new T.Vector3(...anchor.position);
    if (inPhoto) {
      camera.position.fromArray(photoPreset.position);
      controls.target.fromArray(photoPreset.target);
    } else if (view === 'front' || view === 'wide') {
      const target = new T.Vector3(...fans[11].position).add(new T.Vector3(0,1.12,0));
      controls.target.copy(target);
      camera.position.copy(target).add(view === 'front' ? new T.Vector3(-2,0.12,1.15) : new T.Vector3(-4.3,1.62,3.8));
    } else {
      camera.position.copy(eye).y += 1.68;
      controls.target.copy(camera.position).add(new T.Vector3(anchor.facing[0]*9,-1.7,anchor.facing[1]*9));
    }
    controls.update();
  }
  selector.value = ['seat','next','front','wide'].includes(query.get('view') ?? '') ? query.get('view')! : 'photo';
  place(selector.value);
  selector.onchange = () => {place(selector.value);if (selector.value==='photo') fill(true);refreshBaseline();sync();};
  $('reset-shot').onclick=()=>place('photo');
  function sync() {
    dirty=true;
    for (const [id,v] of [['compare',baseline],['chant',cue==='chant'],['pause',paused],['crowd',filled]] as const)
      $(id).setAttribute('aria-pressed',String(v));
    $('pause').textContent = paused ? 'Play' : 'Pause';
  }
  $('compare').onclick = () => { baseline = !baseline; refreshBaseline(); sync(); };
  $('chant').onclick = () => { cue = cue === 'watch' ? 'chant' : 'watch'; refreshBaseline(); sync(); };
  $('pause').onclick = () => { paused = !paused; sync(); };
  $('crowd').onclick = () => { fill(!filled); refreshBaseline();sync(); };
  $('seed').onclick = () => {
    if (!lib) return;
    seed++;setCast(!!photo);sync();
  };
  if (query.get('cue') === 'chant') cue = 'chant';
  if ((query.get('crowd') ?? (photo?'1':'0')) === '1') fill(true);
  refreshBaseline(); sync();
  $<HTMLButtonElement>('compare').disabled = $<HTMLButtonElement>('seed').disabled = true;
  status.textContent = 'Loading foreground supporters…';
  let previous = 0, lastLabel = 0;
  const deltas: number[] = [];
  renderer.setAnimationLoop(ms => {
    const dt = previous ? (ms - previous) / 1000 : 0;
    previous = ms;
    if (!paused && !document.hidden) time += Math.min(dt,0.1);
    controls.update();
    if (dirty || !paused) {
      renderer.info.reset();
      if (baseline) old.update(time,camera.position); else hero?.update(time,cue);
      if (!baseline && cue==='watch') candid?.update();
      if (filled) background?.update(time,camera.position);
      if (photo) {dressing.update(time);updateDetails?.(time);lens.render(renderer,scene,camera);}
      else renderer.render(scene,camera);
      dirty=false;
    }
    if (dt>0 && !document.hidden) { deltas.push(dt*1000); if (deltas.length>90) deltas.shift(); }
    if (ms-lastLabel>500) {
      const sorted = [...deltas].sort((a,b)=>a-b);
      const p95 = sorted[Math.floor(sorted.length*0.95)] ?? 0;
      $('metrics').textContent = `${fans.length} rigged${photo && filled?` + ${photo.middle.length} instanced`:''} · seed ${seed} · ${renderer.info.render.calls} calls · ${paused?'paused':`p95 ${p95.toFixed(0)} ms`}`;
      lastLabel=ms;
    }
    if (hero && !canvas.dataset.ready) { canvas.dataset.ready = 'true'; status.textContent=''; }
  });
  canvas.addEventListener('webglcontextlost', () => { status.textContent='Graphics context lost. Reload the preview to restore it.'; });
  if (import.meta.hot) import.meta.hot.dispose(() => location.reload());
  const result = await pending;
  if ('error' in result) throw result.error;
  summerBody=result.lib.templates.at(-1);
  lib={...result.lib,templates:result.lib.templates.slice(0,-1)};
  setCast(!!photo);
  baseline = query.get('body') === 'original';
  $<HTMLButtonElement>('compare').disabled = $<HTMLButtonElement>('seed').disabled = false;
  refreshBaseline(); sync();
}
main().catch(e => { status.textContent = `Supporter lab: ${e instanceof Error ? e.message : e}`; console.error(e); });
