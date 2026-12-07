import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CapoPlatformSpec } from '../spec/types';
import type { SeatStore } from '../geometry/seatplan';
import type { Vomitory } from '../geometry/vomitories';
import type { Fan } from './types';
import type { OutfitAtlas } from './outfits';
import type { DetailFamily, DetailedBody, acquireDetailedBodies } from './detailed-body';
import { loadAccessoryWear } from './accessories';
import { createDrumRig, drumBodyAsset, proceduralDrummer } from './drumline-body';
import { buildDrum, buildMallet, instrument, sampleStroke, strokeBuffer } from './drumline-instrument';
import { drumSeatPicker, type DrumAssignment, type DrumStation } from './drumline-placement';

export { ESTIMATED_DRUM_STATIONS, drumSeatPicker, type DrumStation, type DrumCast } from './drumline-placement';
export interface DrumlineOptions {
  stations?: readonly DrumStation[];
  bpm?: number;
  /** Metres at 45° vertical FOV. Outside movingDistance the entire pocket is
   * ONE fixed mesh/draw call, not three skeletons running for a few pixels. */
  detailDistance?: number;
  movingDistance?: number;
}

const up=new T.Vector3(0,1,0), point=new T.Vector3();
type Body=ReturnType<typeof drumBodyAsset>;
function release(b:Body) {b.g.dispose();b.mat.dispose();}

/**
 * scene.add(line.group); // NOT podiums/collision geometry.
 *
 * On roster changes (not animation frames):
 *   const {roster,claimed}=line.setRoster(finalCast, ordinaryHome, otherReservedSeats);
 *   foreground.setRoster(roster, claimed); // hides ordinary body, AO and foreground copies
 *   // Keep finalCast itself for inspection / standing-seat hiding.
 *
 * line.update(seconds,camera,panorama) with absolute show time; optional
 * line.revision for a cached panorama. Dynamic animation and expensive rigs
 * are local to this pocket. An empty/disabled cast returns its original list.
 * The supplied atlas remains HOST-owned. All surfaces use the stadium lights.
 */
export function createDrumline(store:SeatStore, p:CapoPlatformSpec, portals:Vomitory[], atlas:OutfitAtlas, options:DrumlineOptions={}) {
  const pick=drumSeatPicker(store,p,portals,options.stations);
  const group=new T.Group(), moving=new T.Group();
  group.name=`${p.id}-drumline`;moving.name='Terrace percussion';group.add(moving);
  const kitMaterial=new T.MeshStandardMaterial({vertexColors:true,metalness:.16,roughness:.53});
  const farMaterial=new T.MeshStandardMaterial({vertexColors:true,roughness:.89});
  const bpm=options.bpm??112, detail=options.detailDistance??23, animate=options.movingDistance??67;
  const sphere=new T.Sphere(), eye=new T.Vector3(), frustum=new T.Frustum(), clip=new T.Matrix4();
  let base:T.BufferGeometry|undefined, stick:T.BufferGeometry|undefined;
  let far:T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>|undefined;
  const wear:T.IUniform<T.Texture|null>={value:null};
  let releaseWear:(()=>void)|undefined;
  type Source={lease?:ReturnType<typeof acquireDetailedBodies>;models?:DetailedBody[]};
  const sources=new Map<DetailFamily,Source>(),families=new Set<DetailFamily>();
  const familyOf=(f:Fan):DetailFamily=>f.outfit==='bare-torso'?'summer':'clothed';
  let disposed=false,revision=0,lastPose=-Infinity,level=-1;

  function makeActor({seat,fan,station,stationIndex}:DrumAssignment) {
    const root=new T.Group(), size=fan.height/1.75, depth=(.4+.6*fan.build)*size;
    root.name=`drummer-seat-${seat}`; root.userData.seat=seat;
    root.position.fromArray(store.position,3*seat);
    root.rotation.y=Math.atan2(store.facing[2*seat],store.facing[2*seat+1])+(station.yaw??0);
    // Stand slightly farther back on this tread than a jumping fan. Leave
    // enough space between the drum and the torso of the person one row down.
    root.translateZ(.03*depth);
    root.scale.set(size*fan.build,size,depth);
    const d=instrument(station), drum=new T.Mesh(buildDrum(d),kitMaterial);
    drum.castShadow=drum.receiveShadow=true;drum.name='Double-headed terrace drum';
    const low=drumBodyAsset(base??=proceduralDrummer(),fan,atlas,wear), rig=createDrumRig(low);
    const hands=[1,-1].map(side=>{
      const mallet=new T.Mesh(stick??=buildMallet(),kitMaterial);
      mallet.name=side===1?'Left mallet':'Right mallet';mallet.castShadow=true;
      return {side,mallet,s:strokeBuffer()};
    });
    root.add(rig.mesh,drum,...hands.map(h=>h.mallet));moving.add(root);
    let high:Body|undefined;
    function pose(t:number) {
      const hit=t*bpm/(60*(station.beatsPerHit??1))+(station.phase??stationIndex*.035);
      for (const {side,mallet,s} of hands) {
        sampleStroke(d,side,hit*.5+(side===1?0:.5),s);
        mallet.position.copy(s.grip);mallet.quaternion.setFromUnitVectors(up,s.axis);
      }
      rig.pose(hands[0].s,hands[1].s);
    }
    return {root,fan,rig,d,low,pose, details(on:boolean) {
      const models=sources.get(familyOf(fan))?.models;
      if(on && !high && models?.length){
        const k=Math.abs(Math.sin(seat*127.1+311.7)*43758.5453)%1;
        const i=fan.hair==='long'?(k<.52?2:4):k<.33?0:k<.67?1:5;
        const m=models[i%models.length];
        high=drumBodyAsset(m.geometry,fan,atlas,wear,m);
      }
      const b=on && high?high:low;
      rig.mesh.geometry=b.g;rig.mesh.material=b.mat;
    },dispose() {
      rig.mesh.skeleton.dispose(); release(low);if(high)release(high);
      drum.geometry.dispose();root.removeFromParent();
    }};
  }
  let actors:ReturnType<typeof makeActor>[]=[];

  // Bake the posed low spectator on recast, not during camera movement. Only
  // the shell and light/dark heads survive at this scale. The full working
  // assembly stays available at closer distances, without a second body.
  function distantBatch() {
    const pieces:T.BufferGeometry[]=[];
    for (const actor of actors) {
      const {rig,d,root}=actor;
      root.updateMatrixWorld(true);
      const src=rig.mesh.geometry, g=new T.BufferGeometry();
      const pos=src.getAttribute('position').clone();
      for(let i=0;i<pos.count;i++){
        point.fromBufferAttribute(pos,i);rig.mesh.applyBoneTransform(i,point).applyMatrix4(root.matrixWorld);
        pos.setXYZ(i,point.x,point.y,point.z);
      }
      g.setAttribute('position',pos);g.setIndex(src.index!.clone());
      g.setAttribute('color',src.getAttribute('color').clone());g.computeVertexNormals();pieces.push(g);
      const shell=new T.CylinderGeometry(d.radius,d.radius,d.depth,12);
      const colors=new Float32Array(shell.getAttribute('position').count*3);
      const wall=new T.Color(d.shell),head=new T.Color(d.skin);
      for(let i=0;i<colors.length/3;i++)(Math.abs(shell.getAttribute('normal').getY(i))>.8?head:wall).toArray(colors,3*i);
      shell.deleteAttribute('uv');shell.setAttribute('color',new T.BufferAttribute(colors,3));
      shell.translate(0,-d.depth/2,0).rotateX(d.tilt).translate(d.head.x,d.head.y,d.head.z).applyMatrix4(root.matrixWorld);
      pieces.push(shell);
    }
    const g=mergeGeometries(pieces)!;for(const piece of pieces)piece.dispose();
    g.computeBoundingSphere();sphere.copy(g.boundingSphere!);sphere.radius+=.7;
    far=new T.Mesh(g,farMaterial);far.name='Distant drum pocket';group.add(far);
  }
  function clearCast() {
    if(far){far.removeFromParent();far.geometry.dispose();far=undefined;}
    for(const a of actors)a.dispose();
    actors=[];families.clear();level=-1;lastPose=-Infinity;group.visible=false;
  }
  async function load(family:DetailFamily) {
    if(sources.has(family)||disposed)return;
    const source:Source={};sources.set(family,source);
    try {
      const lib=await import('./detailed-body');
      if(disposed || !families.has(family)){sources.delete(family);return;}
      source.lease=lib.acquireDetailedBodies(family);
      source.models=await source.lease.ready;
      if(!disposed){level=-1;revision++;}
    } catch (e) {
      if(!disposed)console.warn('Keeping the posed stadium supporter for drumline.',e);
    }
  }
  return {
    group, get revision(){return revision;},
    setRoster(fans:Fan[],enabled:boolean,reserved?:ReadonlySet<number>) {
      clearCast();
      const result=pick(fans,enabled&&!disposed,reserved);
      if(result.assignments.length){
        actors=result.assignments.map(makeActor);
        actors.forEach(a=>families.add(familyOf(a.fan)));
        actors.forEach(a=>a.pose(0));distantBatch();
        moving.visible=false;group.visible=true;
      }
      revision++;
      return result;
    },
    update(t:number,camera:T.PerspectiveCamera,panorama=false) {
      if(disposed || !far)return;
      camera.getWorldPosition(eye);
      group.visible=panorama || frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)).intersectsSphere(sphere);
      if(!group.visible)return;
      const dist=eye.distanceTo(sphere.center)*T.MathUtils.clamp(Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV())/2)/Math.tan(Math.PI/8),.25,2);
      const next=dist>animate?0:dist<detail?2:1;
      if(next===2)for(const family of families)if(!sources.has(family))void load(family);
      if(next && !releaseWear)releaseWear=loadAccessoryWear(texture=>{wear.value=texture;revision++;});
      const change=level!==next;
      if(change) {
        far.visible=next===0;moving.visible=!far.visible;
        for(const a of actors)a.details(next===2);
        level=next;revision++;
      }
      // Beyond a recognisable hand movement: one static batch. Moderate
      // distance: 18 Hz. Up close: smooth beat, capped at 60 Hz. A fixed
      // show time/photo does zero additional posing. Seeking works backward.
      if(next && (change||Math.abs(t-lastPose)>=1/(next===2?60:18))){
        for(const a of actors)a.pose(t);
        lastPose=t;
      }
    },
    dispose() {
      if(disposed)return;
      disposed=true;clearCast();for(const source of sources.values())source.lease?.release();
      sources.clear();releaseWear?.();wear.value=null;
      base?.dispose();stick?.dispose();kitMaterial.dispose();farMaterial.dispose();
      group.removeFromParent();
    },
  };
}
