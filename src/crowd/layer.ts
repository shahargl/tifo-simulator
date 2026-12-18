/**
 * The native crowd: three procedural LODs, shared sculpted near-body batches, and
 * instanced hand props. All read the same four texels of persona/pose data per occupied seat.
 */
import * as THREE from 'three';
import { VisibleCells } from './visible-cells';
import type { SeatStore } from '../geometry/seatplan';
import { buildBucketHat, buildDoublePoleFlag, buildFanGeometry, buildHorizonFan, buildPropGeometry } from './body';
import { buildNeckScarfGeometry, loadAccessoryWear } from './accessories';
import { buildOutfitAtlas, type OutfitAtlas } from './outfits';
import { createFanData, hash01, TEXELS } from './fan-data';
import { FanSlots, samePersona, snapshot } from './fan-slots';
import { createCrowdShaders, FLAG_GLOW } from './crowd-shaders';
import type { Fan, StairSupporter } from './types';
import type {MatchdayFlag} from './matchday-flags';
import type { DetailedBody, DetailFamily, acquireDetailedBodies } from './detailed-body';

export interface CrowdLayer {
  /** All crowd meshes (detailed/near/far bodies, props); add this to the scene. */
  group: THREE.Group;
  /** Changes when the visible cast/LOD changes (including asynchronous model installation). */
  readonly revision: number;
  /** Each mesh with the material that draws its posed shape into the AO pass (render/scene.ts setAOStandIn). */
  aoStandIns: [THREE.Mesh, THREE.Material][];
  /** Replace the whole crowd. */
  setFans(fans: Fan[],stairs?:readonly StairSupporter[]): void;
  /** Change one fan in place (by its index in the last setFans list); call commit() after. */
  updateFan(k: number, fan: Fan): void;
  commit(): void;
  fans(): readonly Fan[];
  /** Unticketed standing extras, drawn through the SAME LOD batches and detail budget. */
  stairFans():readonly StairSupporter[];
  /** Pass the camera for frustum-aware detailed seats. A position alone uses proximity only. */
  update(time: number, camera: THREE.Camera | THREE.Vector3, singleLensPixelHeight?: number, printTime?: number): void;
  /** Floodlit night: flags glow with the light passing through them. */
  setNight(night: boolean): void;
  /** Hand flags drawn as a checkerboard of two colours (a tifo's render.flagPattern); null: plain flags. */
  setFlagPattern(pattern: { a: string; b: string; cols: number; rows: number } | null): void;
  dispose(): void;
}

/** Fans closer than this to the camera get the full body; the rest the low-detail one. */
const NEAR_M = 42;
/** Independent of stadium capacity. Both sculpt families share this cap;
 * adding the summer wardrobe does not add seats or CPU bone updates. */
export const DETAILED_BUDGET = 80;
const DETAIL_RADIUS = 15;
const SUMMER_BATCH = 6;

export function buildCrowd(store: SeatStore, atlas: OutfitAtlas = buildOutfitAtlas(), flags:MatchdayFlag[]=[], stairCapacity=0): CrowdLayer {
  const capacity=store.count+stairCapacity;
  const fanData = createFanData(capacity, atlas);
  const { data, tex } = fanData;
  const { uniforms, materials, terraceDepth, dispose: disposeShaders } = createCrowdShaders(atlas, tex);
  const native = materials(false, undefined, false, true, true);
  // Solid procedural bodies cull hidden interior back-faces and use the fast matte
  // night BRDF while close-up detailed actors (<15 m) keep full GGX shading.
  const bodyNative = materials(false, undefined, false, false, true);
  const aoStandIns: [THREE.Mesh, THREE.Material][] = [];

  const group = new THREE.Group();
  group.name = 'crowd';
  function part(name: string, geo: THREE.BufferGeometry, capacity: number, pair=native) {
    const mesh = new THREE.InstancedMesh(geo, pair.mat, capacity);
    mesh.name = `crowd-${name}`;
    mesh.count = 0;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const aFan = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    aFan.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aFan', aFan);
    group.add(mesh);
    aoStandIns.push([mesh, pair.aoMat]);
    return { mesh, aFan };
  }
  const near = part('near', buildFanGeometry(1), capacity, bodyNative);
  const far = part('far', buildFanGeometry(0), capacity, bodyNative);
  const horizon = part('horizon',buildHorizonFan(),capacity, bodyNative);
  // Register stable colour/AO mesh pairs before the async geometry
  // arrives so the host can register its AO pass just once during startup.
  const detail = Array.from({length:SUMMER_BATCH+1},(_,i)=>{
    const pair=materials(true), batch=part(i===SUMMER_BATCH?'summer':`detailed-${i+1}`,new THREE.BufferGeometry(),DETAILED_BUDGET,pair);
    batch.mesh.visible=false;
    return {...batch,...pair};
  });
  const props = {
    flag: part('flags', buildPropGeometry('flag'), capacity),
    card: part('cards', buildPropGeometry('card'), capacity),
    scarf: part('scarves', buildPropGeometry('scarf'), capacity),
  };
  const terraceMaterials=materials(false,undefined,true,true,true);
  const terraceFlags=part('terrace-flags',buildPropGeometry('terraceFlag'),capacity,terraceMaterials);
  terraceFlags.mesh.customDepthMaterial=terraceDepth;
  terraceFlags.mesh.castShadow=true;
  terraceFlags.mesh.visible=false;
  const prints=new Map(flags.map(f=>{
    const pair=materials(false,f), batch=part(`matchday-flag:${f.asset}`,buildPropGeometry('flag',f),f.holders.size,pair);
    batch.mesh.userData.asset=f.asset;
    return [f.asset,{...batch,...pair,flag:f}];
  }));
  const doublePoles=part('double-poles',buildDoublePoleFlag(),capacity);
  const propBatches=[...Object.values(props),doublePoles,terraceFlags,...prints.values()];
  const propBatch=(f:Fan)=>{
    if(f.prop==='none') return null;
    if(f.prop==='flag'){
      if(f.motion==='doublePole') return doublePoles;
      if(f.motion==='terraceWave') return terraceFlags;
      const design=f.flagAsset ? prints.get(f.flagAsset) : undefined;
      if(design?.flag.holders.has(f.seat)) return design;
    }
    return props[f.prop];
  };
  const wornScarves = part('neck-scarves',buildNeckScarfGeometry(),capacity);
  const buckets = part('bucket-hats',buildBucketHat(),capacity);
  let printSheet='', printTexture:THREE.Texture|undefined;
  function setPrintSheet(url:string) {
    if(url===printSheet)return;
    printSheet=url;printTexture?.dispose();printTexture=undefined;
    uniforms.uPrintReady.value=0;uniforms.uDisplayPrint.value=null;
    if(!url)return;
    printTexture=new THREE.TextureLoader().load(url,texture=>{
      if(disposed || printSheet!==url)return;
      uniforms.uDisplayPrint.value=texture;uniforms.uPrintReady.value=1;revision++;
    });
    printTexture.colorSpace=THREE.SRGBColorSpace;
  }

  let revision=0;
  let tickets:Fan[]=[], stairFans:readonly StairSupporter[]=[];
  const releaseWear=loadAccessoryWear(texture=>{
    uniforms.uWearMap.value=texture; uniforms.uWearReady.value=1; revision++;
  });
  const slots = new FanSlots(store, capacity);
  let layoutDirty = false, propsDirty = false;
  const lodAt = new THREE.Vector3(Infinity, 0, 0);
  const cells=new VisibleCells();
  let horizonDistance=Infinity;
  let baseNear: number[] = [];
  let selected = new Map<number, number>(); // data slot → model
  const propIndex = new Int32Array(capacity);
  const wearIndex = new Int32Array(capacity);
  const bucketIndex = new Int32Array(capacity);
  const sources: Partial<Record<DetailFamily,ReturnType<typeof acquireDetailedBodies>>> = {};
  const state: Record<DetailFamily,'idle'|'loading'|'ready'|'failed'> = {clothed:'idle',summer:'idle'};
  let disposed=false, dirty=true;
  const eye = new THREE.Vector3(), lastEye = new THREE.Vector3(Infinity,0,0);
  const rotation=new THREE.Quaternion(), lastRotation=new THREE.Quaternion();
  const clip=new THREE.Matrix4(), frustum=new THREE.Frustum(), sphere=new THREE.Sphere();
  let lastFovX=0,lastFovY=0,lastCheck=-Infinity;

  function fill(target: { mesh: THREE.InstancedMesh; aFan: THREE.InstancedBufferAttribute }, list: number[], marked=false) {
    // A handoff can change the flag batch while leaving e.g. every hat in
    // place. The existing stream includes the fitted-body quarter marker.
    if (marked && !layoutDirty && target.mesh.count === list.length &&
        list.every((slot, i) => target.aFan.getX(i) === slot + (selected.has(slot) ? .25 : 0))) return;
    const mats = slots.matrices;
    const arr = target.mesh.instanceMatrix.array as Float32Array;
    list.forEach((slot, k) => {
      // Avoid allocating a typed-array view per visible seat while panning.
      for(let j=0,from=slot*16,to=k*16;j<16;j++)arr[to+j]=mats[from+j];
      target.aFan.setX(k, slot + (marked && selected.has(slot) ? .25 : 0));
    });
    target.mesh.count = list.length;
    if (list.length) {
      target.mesh.instanceMatrix.clearUpdateRanges();
      target.mesh.instanceMatrix.addUpdateRange(0,list.length*16);
      target.mesh.instanceMatrix.needsUpdate = true;
      target.aFan.clearUpdateRanges();
      target.aFan.addUpdateRange(0,list.length);
      target.aFan.needsUpdate = true;
    }
  }

  function assignProps() {
    const lists=new Map(propBatches.map(batch=>[batch,[] as number[]]));
    const worn:number[]=[];
    const bucketSlots:number[]=[];
    let sheet='';
    uniforms.uPrintRaise.value.set(0,0);
    slots.fans.forEach((fan, slot) => {
      if(fan.bucketHat){bucketIndex[slot]=bucketSlots.length;bucketSlots.push(slot);}
      const print=fan.flagPrint;
      if(print && !sheet){
        sheet=print.sheet;
        if(print.raise)uniforms.uPrintRaise.value.fromArray(print.raise);
      }
      const batch=propBatch(fan);
      if(fan.neckScarf) {wearIndex[slot]=worn.length;worn.push(slot);}
      if (batch) {
        const list=lists.get(batch)!;
        propIndex[slot]=list.length;list.push(slot);
      }
    });
    for (const [batch,list] of lists) fill(batch,list,true);
    terraceFlags.mesh.visible=terraceFlags.mesh.count>0;
    fill(wornScarves,worn,true);
    fill(buckets,bucketSlots,true);
    setPrintSheet(sheet);
  }

  function markProp(slot:number,on:boolean) {
    const fan = slots.fans[slot];
    if(fan.bucketHat) {
      const attr=buckets.aFan,i=bucketIndex[slot];
      attr.setX(i,slot+(on?.25:0));attr.addUpdateRange(i,1);attr.needsUpdate=true;
    }
    if(fan.neckScarf) {
      const attr=wornScarves.aFan,i=wearIndex[slot];
      attr.setX(i,slot+(on?.25:0));attr.addUpdateRange(i,1);attr.needsUpdate=true;
    }
    const batch=propBatch(fan);
    if(!batch) return;
    const attr=batch.aFan, i=propIndex[slot];
    attr.setX(i,slot+(on?.25:0)); attr.addUpdateRange(i,1); attr.needsUpdate=true;
  }
  function install(models:DetailedBody[],family:DetailFamily) {
    if(disposed) return;
    models.forEach((b,i)=>{
      const batch=detail[family==='summer'?SUMMER_BATCH:i],u=batch.source;
      // Separate WebGL geometry ownership among live stadiums; each holds
      // just one copy per model, irrespective of how many seats use it.
      batch.mesh.geometry.dispose();
      batch.mesh.geometry=b.geometry.clone();
      batch.mesh.geometry.setAttribute('aFan',batch.aFan);
      u.uFaceMap.value=b.maps.Skin; u.uHairMap.value=b.maps.Hair; u.uEyeMap.value=b.maps.Eyes;
      u.uPantsMap.value=b.maps.Pants; u.uShoeMap.value=b.maps.Shoes; u.uShirtMap.value=b.maps.Shirt??null;
      u.uModelShoes.value.copy(b.shoes); u.uComplexion.value.copy(b.complexion); u.uEyeCenter.value.copy(b.eyes);
    });
    state[family]='ready'; dirty=true;
  }
  function requestDetails(family:DetailFamily) {
    state[family]='loading';
    void import('./detailed-body').then(mod=>{
      if(disposed) return;
      const source=sources[family]=mod.acquireDetailedBodies(family);
      return source.ready.then(models=>install(models,family));
    }).catch(error=>{
      state[family]='failed';
      console.warn('Native detailed supporters unavailable; keeping existing crowd LOD.',error);
    });
  }

  function selectDetails(camera:THREE.Camera | undefined, baseChanged:boolean) {
    const mats = slots.matrices;
    if(camera) frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const candidates: {slot:number;score:number}[]=[];
    for(const slot of baseNear) {
      const f=slots.fans[slot];
      if(f.height<=0) continue; // masked by another layer
      const i=slot*16;
      sphere.center.set(mats[i+12],mats[i+13]+f.height*(f.stance==='sit'?.37:.56),mats[i+14]);
      const dist=sphere.center.distanceToSquared(eye);
      if(dist>DETAIL_RADIUS**2) continue;
      sphere.radius=f.height*.64;
      if(camera && !frustum.intersectsSphere(sphere)) continue;
      candidates.push({slot,score:dist*(selected.has(slot)?.86:1)});
    }
    candidates.sort((a,b)=>a.score-b.score || a.slot-b.slot);
    const next=new Map<number,number>();
    for(let i=0;i<Math.min(candidates.length,DETAILED_BUDGET);i++) {
      const {slot}=candidates[i],f=slots.fans[slot],u=hash01(f.seat+19);
      const family=f.outfit==='bare-torso'?'summer':'clothed';
      if(state[family]==='idle') requestDetails(family);
      if(state[family]!=='ready') continue; // keep procedural bodies until their own family is ready
      if(family==='summer') { next.set(slot,SUMMER_BATCH);continue; }
      const tile=data[slot*TEXELS*4],longSleeve=atlas.sleeves[tile*4+3]>1;
      const model=f.hair==='long' ? (u<.52?2:4) : longSleeve && u<.66 ? 3 :
        u<.33?0:u<.67?1:5;
      next.set(slot,model);
    }
    const changed=next.size!==selected.size || [...next].some(([s,model])=>selected.get(s)!==model);
    if(changed) {
      revision++;
      for(const slot of selected.keys()) if(!next.has(slot)) markProp(slot,false);
      for(const slot of next.keys()) if(!selected.has(slot)) markProp(slot,true);
      selected=next;
      const byModel=detail.map(()=>[] as number[]);
      for(const [s,model] of next) byModel[model].push(s);
      detail.forEach((batch,i)=>{
        fill(batch,byModel[i],true);
        batch.mesh.visible=byModel[i].length>0;
      });
    }
    if(changed || baseChanged) fill(near,baseNear.filter(slot=>!next.has(slot)));
  }

  function assignLod(cam: THREE.Vector3) {
    const mats = slots.matrices;
    lodAt.copy(cam);
    const n: number[] = [];
    const f: number[] = [];
    const h:number[]=[];
    const r2 = NEAR_M * NEAR_M;
    const h2=horizonDistance*horizonDistance;
    cells.forEachVisible(slot=>{
      const dx = mats[slot * 16 + 12] - cam.x;
      const dy = mats[slot * 16 + 13] - cam.y;
      const dz = mats[slot * 16 + 14] - cam.z;
      const d2=dx*dx+dy*dy+dz*dz;
      (d2<r2?n:d2>h2?h:f).push(slot);
    });
    baseNear=n;
    fill(far, f);
    fill(horizon,h);
  }

  function rebuild() {
    slots.reset(tickets, stairFans);
    selected.clear();
    for(const batch of detail) { batch.mesh.count=0;batch.mesh.visible=false; }
    dirty = propsDirty = true;
    fanData.reset();
    for (let i = 0; i < slots.slotOf.length; i++) {
      const slot = slots.slotOf[i];
      if (slot >= 0) fanData.write(slot, slots.fans[slot], i >= tickets.length);
    }
    cells.reset(slots.matrices);
    if (Number.isFinite(lodAt.x)) {
      assignLod(lodAt);
      fill(near,baseNear);
    }
  }

  function patch(slot: number, fan: Fan, onStair: boolean) {
    const prev = slots.fans[slot];
    if (samePersona(prev, fan)) return;
    // A zero-height foreground mask still owns its slot. Only model selection
    // cares about this change; neither the camera bins nor the matrix moved.
    dirty ||= fan.height !== prev.height || fan.hair !== prev.hair ||
      fan.outfit !== prev.outfit || fan.stance !== prev.stance;
    propsDirty ||= propBatch(fan) !== propBatch(prev) || !!fan.neckScarf !== !!prev.neckScarf ||
      !!fan.bucketHat !== !!prev.bucketHat || fan.flagPrint?.sheet !== prev.flagPrint?.sheet ||
      fan.flagPrint?.raise?.[0] !== prev.flagPrint?.raise?.[0] ||
      fan.flagPrint?.raise?.[1] !== prev.flagPrint?.raise?.[1];
    fanData.write(slot, fan, onStair, prev);
    slots.fans[slot] = snapshot(fan);
  }

  function commit() {
    if (layoutDirty) rebuild();
    if (propsDirty) assignProps();
    layoutDirty = propsDirty = false;
    if (fanData.flush()) revision++;
  }

  function setFans(fans: Fan[], stairs: readonly StairSupporter[] = []) {
    if (stairs.length > stairCapacity) throw Error('Stair cast exceeds the surveyed positions');
    tickets = fans;
    stairFans = stairs;
    layoutDirty = !slots.matches(fans, stairs);
    if (!layoutDirty) {
      for (let i = 0; i < slots.slotOf.length; i++) {
        const slot = slots.slotOf[i];
        if (slot < 0) continue;
        const onStair = i >= fans.length;
        patch(slot, onStair ? stairs[i - fans.length].fan : fans[i], onStair);
      }
    }
    commit();
  }

  return {
    group,
    get revision(){return revision;},
    aoStandIns,
    setFans,
    updateFan(k, fan) {
      if (k < 0 || k >= tickets.length) return;
      tickets[k] = fan;
      const slot = slots.slotOf[k];
      layoutDirty ||= fan.present !== (slot >= 0) || (slot >= 0 && slots.fans[slot].seat !== fan.seat);
      if (!layoutDirty && slot >= 0) patch(slot, fan, false);
    },
    commit,
    fans: () => tickets,
    stairFans:()=>stairFans,
    update(time, cam, singleLensPixelHeight=0, printTime=time) {
      uniforms.uTime.value = time;
      uniforms.uPrintTime.value = printTime;
      const camera=cam instanceof THREE.Camera ? cam : undefined;
      if(camera) {camera.getWorldPosition(eye);camera.getWorldQuaternion(rotation);}
      else eye.copy(cam as THREE.Vector3);
      const cellsChanged=cells.update(singleLensPixelHeight?camera:undefined);
      const fx=camera?.projectionMatrix.elements[0]??0,fy=camera?.projectionMatrix.elements[5]??0;
      // A 1.75 m spectator projects to (0.875 / d) * fy * singleLensPixelHeight px;
      // below ~22 px tall an arm is ~1 px wide, so the articulated horizon mesh matches.
      const cutoff=singleLensPixelHeight&&camera instanceof THREE.PerspectiveCamera
        ? singleLensPixelHeight*fy*(0.875/22)*Math.hypot(1,1/fx,1/fy)+3 : Infinity;
      const baseChanged=cellsChanged||eye.distanceToSquared(lodAt)>9||cutoff!==horizonDistance;
      horizonDistance=cutoff;
      if(baseChanged) assignLod(eye);
      const travel=eye.distanceToSquared(lastEye), turn=camera?Math.abs(rotation.dot(lastRotation)):1;
      const now=performance.now();
      if(baseChanged || dirty || turn<.98 || fx!==lastFovX || fy!==lastFovY ||
        (now-lastCheck>120 && (travel>.32**2 || turn<.9997))) {
        selectDetails(camera,baseChanged);
        dirty=false;lastEye.copy(eye);lastRotation.copy(rotation);lastFovX=fx;lastFovY=fy;lastCheck=now;
      }
    },
    setNight(night) {
      uniforms.uFlagGlow.value = night ? FLAG_GLOW.night : FLAG_GLOW.day;
    },
    setFlagPattern(pattern) {
      if (pattern) {
        uniforms.uCheck.value.set(1, pattern.cols, pattern.rows);
        uniforms.uCheckA.value.setStyle(pattern.a, THREE.SRGBColorSpace);
        uniforms.uCheckB.value.setStyle(pattern.b, THREE.SRGBColorSpace);
      } else uniforms.uCheck.value.set(0, 1, 1);
    },
    dispose() {
      disposed=true;
      group.traverse(o=>{if(o instanceof THREE.InstancedMesh){o.geometry.dispose();o.dispose();}});
      terraceDepth.dispose();
      printTexture?.dispose();
      for(const pair of [native,bodyNative,terraceMaterials,...detail,...prints.values()]) {pair.mat.dispose();pair.aoMat.dispose();}
      for(const f of flags) f.texture.dispose();
      for(const source of Object.values(sources))source.release();
      releaseWear();
      disposeShaders();
      tex.dispose();
      atlas.texture.dispose();
    },
  };
}
