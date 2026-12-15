/** A handheld light belongs to a ticket holder, not a row of floating world-space bulbs.
 * The authored outline is a guide. Only its selected marks are cast, onto real people. */
import * as T from 'three';
import {JOINT} from '../crowd/body';
import type {Fan} from '../crowd/types';
import {seatId, type SeatStore} from '../geometry/seatplan';
import type {TifoElement,TifoFlashTrack,TifoSpec} from './types';
import {DISSOLVE_S} from './effects';

type Part={element:TifoElement; seats:number[]};
export function castLightBearers(store:SeatStore, spec:TifoSpec, tracks:ReadonlyMap<string,TifoFlashTrack>|undefined, occupied:ReadonlySet<number>) {
  const parts:Part[]=[];
  if (!spec.elements.some(e=>e.placement?.handheld)) return {spec,tracks,parts};
  const tickets=new Map<string,number>(), taken=new Set(occupied), remapped=new Map(tracks);
  for(let i=0;i<store.count;i++) tickets.set(seatId(store,i),i);
  const elements=spec.elements.map(element=>{
    const p=element.placement;
    if(!p?.handheld) return element;
    const stand=element.stand??spec.stands[0];
    const pool=[...tickets.values()].filter(i=>store.stand[i]===stand && !taken.has(i));
    const pos=store.position;
    function choose(x:number,y:number,z:number,preferred?:number){
      if(preferred!==undefined && store.stand[preferred]===stand && !taken.has(preferred)){
        taken.add(preferred);return preferred;
      }
      let best=-1,dist=Infinity;
      for(const i of pool){
        if(taken.has(i)) continue;
        const d=(pos[3*i]-x)**2+(pos[3*i+1]+1.95-y)**2+(pos[3*i+2]-z)**2;
        if(d<dist){best=i;dist=d;}
      }
      if(best<0) throw Error(`No free supporter for ${element.id}`);
      taken.add(best);return best;
    }
    let seats:number[]; let placement:typeof p;
    if(p.points?.length){
      const guide=p.points;
      const marks=(p.bearerMarks??guide.map((_,i)=>i)).map(i=>guide[i]);
      if(marks.some(v=>!v)) throw Error(`Invalid outline mark in ${element.id}`);
      seats=marks.map(({x,y,z})=>choose(x,y??2,z));
      placement={...p,points:seats.map((s,i)=>({...marks[i],x:pos[3*s],y:pos[3*s+1]+1.95,z:pos[3*s+2]}))};
    }else{
      const assigned=new Map<string,string>();
      seats=(p.seats??[]).map(id=>{
        const i=tickets.get(id);
        if(i===undefined) throw Error(`Missing handheld source ${id}`);
        const chosen=choose(pos[3*i],pos[3*i+1]+1.95,pos[3*i+2],i);
        assigned.set(id,seatId(store,chosen));return chosen;
      });
      placement={...p,seats:seats.map(s=>seatId(store,s))};
      const track=tracks?.get(element.id);
      if(track) remapped.set(element.id,{...track,seats:track.seats.map(s=>assigned.get(s)??s)});
    }
    parts.push({element,seats});
    return {...element,placement};
  });
  return {spec:{...spec,elements},tracks:remapped,parts};
}

const X=new T.Vector3(1,0,0),Z=new T.Vector3(0,0,1),Y=new T.Vector3(0,1,0);
const shoulder=new T.Vector3(-JOINT.shoulder[0],JOINT.shoulder[1],0);
const elbow=new T.Vector3(-JOINT.elbow[0],JOINT.elbow[1],0);
const palm=new T.Vector3(-JOINT.wrist[0],JOINT.wrist[1]-.06,JOINT.wrist[2]+.005);
const fore=palm.clone().sub(elbow).normalize();
const phase=(seat:number)=>{const s=Math.sin(seat*127.1+311.7)*43758.5453;return Math.fround(s-Math.floor(s))*6.2832};
const strength=(fan:Fan)=>.37+((fan.seat*31)%17)/40;
export function carrying(fan:Fan):Fan {
  return {...fan,present:true,stance:'stand',pose:'fist',motion:'hold',energy:strength(fan),prop:'none',flagAsset:undefined};
}
/** Same right forearm chain, body proportions and standing offset as crowd/layer.ts (fist + hold).
 * Avoid a second animated spectator rig. A change of profile changes the grip height too. */
function gripFrame(store:SeatStore,f:Fan,phase:number,yaw:number,t:number,grip:T.Vector3,axis:T.Vector3){
  const h=Math.sin(t*2.6+phase)*.14*f.energy;
  const scale=f.height/1.75, depth=1+(f.build-1)*.6;
  grip.copy(palm).sub(elbow).applyAxisAngle(X,-.7).add(elbow).sub(shoulder)
    .applyAxisAngle(X,-2.8+h).applyAxisAngle(Z,-.15).add(shoulder);
  grip.y+=h*.1;grip.z+=.14;
  grip.set(grip.x*f.build,grip.y,grip.z*depth).multiplyScalar(scale).applyAxisAngle(Y,yaw);
  grip.x+=store.position[3*f.seat];grip.y+=store.position[3*f.seat+1];grip.z+=store.position[3*f.seat+2];
  axis.copy(fore).applyAxisAngle(X,-.7).applyAxisAngle(X,-2.8+h).applyAxisAngle(Z,-.15);
  axis.set(axis.x*f.build,axis.y,axis.z*depth).normalize().applyAxisAngle(Y,yaw);
}
const heldAt=(el:TifoElement,t:number)=>t>=(el.from??0)&&t<(el.to??Infinity)+DISSOLVE_S/2;
export function bindLightBearers(store:SeatStore,parts:Part[],effects:T.Group){
  const group=new T.Group();group.name='handheld-supporter-props';
  const grip=new T.Vector3(),axis=new T.Vector3(),m=new T.Matrix4(),q=new T.Quaternion(),size=new T.Vector3(1,1,1);
  const batches=parts.map(({element,seats})=>{
    const fx=effects.getObjectByName(`tifo-${element.id}`) as T.Mesh<T.InstancedBufferGeometry,T.ShaderMaterial>;
    const offsets=fx?.geometry.getAttribute('aOffset') as T.InstancedBufferAttribute|undefined;
    if(!offsets||offsets.count!==seats.length) throw Error(`Handheld cast differs from rendered instances: ${element.id}`);
    offsets.setUsage(T.DynamicDrawUsage);
    const handles=new T.InstancedMesh(new T.CylinderGeometry(.027,.03,.20,6),new T.MeshStandardMaterial({color:'#934a45',roughness:.88}),seats.length);
    handles.name=`in-hand-${element.id}`;handles.frustumCulled=false;handles.instanceMatrix.setUsage(T.DynamicDrawUsage);
    handles.userData.seats=seats;handles.count=0;group.add(handles);
    return {element,seats,fx,offsets,handles,phases:seats.map(phase),yaw:seats.map(i=>Math.atan2(store.facing[2*i],store.facing[2*i+1]))};
  });
  const used=new Set(parts.flatMap(p=>p.seats));
  let roster=new Map<number,Fan>(), lastT=NaN, lastShow=NaN;
  const key=(t:number)=>parts.map(p=>Number(heldAt(p.element,t))).join('');
  return {group,key,active:(t:number)=>new Set(parts.filter(p=>heldAt(p.element,t)).flatMap(p=>p.seats)),
    sync(fans:Fan[]){
      if(!parts.length)return;
      roster=new Map(fans.filter(f=>f.present&&used.has(f.seat)).map(f=>[f.seat,f]));
      lastT=NaN;
      // Selecting the empty crowd must not leave the held FX hovering without people.
      effects.visible=roster.size>0;
    },
    update(t:number,show:number){
      if(t===lastT&&show===lastShow)return;
      lastT=t;lastShow=show;
      for(const b of batches){
        const active=heldAt(b.element,show)&&roster.size>0;
        b.handles.visible=active;b.handles.count=active?b.seats.length:0;
        if(!active)continue;
        for(let j=0;j<b.seats.length;j++){
          const fan=roster.get(b.seats[j]);
          if(!fan){b.handles.setMatrixAt(j,m.makeScale(0,0,0));b.offsets.setXYZ(j,0,-100000,0);continue;}
          gripFrame(store,fan,b.phases[j],b.yaw[j],t,grip,axis);
          grip.addScaledVector(axis,.055);q.setFromUnitVectors(Y,axis);
          b.handles.setMatrixAt(j,m.compose(grip,q,size));
          grip.addScaledVector(axis,.10);b.offsets.setXYZ(j,grip.x,grip.y,grip.z);
        }
        b.handles.instanceMatrix.needsUpdate=b.offsets.needsUpdate=true;
      }
    },dispose(){
      group.removeFromParent();
      for(const {handles} of batches){handles.dispose();handles.geometry.dispose();handles.material.dispose();}
      roster.clear();
    }};
}
