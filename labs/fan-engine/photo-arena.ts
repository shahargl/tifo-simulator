import * as T from 'three';
import type {StadiumSpec} from '../../src/spec/types';
import type {SeatStore} from '../../src/geometry/seatplan';
import {buildStructures} from '../../src/render/structures';

/**
 * Photo preset only. The official footprint and pitch are unchanged. Points
 * traced on the backlit west arch, intersected with z=-60, put its high chord
 * around 51–55 m. The dimensions in the main stadium are estimated for a
 * different season; don't overwrite that spec with this single-view estimate.
 */
export function photoStructures(spec:StadiumSpec,store:SeatStore) {
  const alt=structuredClone(spec);
  for (const a of alt.structures.arches) {
    if (a.side==='west') {a.crownHeight=43.2;a.depth=10.4;a.flatLength=76;}
    else {a.crownHeight=40.5;a.depth=9.0;}
  }
  for (const canopy of alt.structures.canopies) {
    if (canopy.side==='west') {
      canopy.x=[-43,45];canopy.height=[36.5,32.2];canopy.depth=3.0;
    }
  }
  const south=alt.structures.screens.find(s=>s.id==='south-screen');
  if (south) south.at=[-80.5,20.15,32.9];
  const group=buildStructures(alt,store).group;
  type Bar={pos:number[];size:number[];color:string;tilt?:number};
  const bars:Bar[]=[];
  const bar=(x:number,y:number,z:number,w:number,h:number,d:number,c:string,tilt=0)=>
    bars.push({pos:[x,y,z],size:[w,h,d],color:c,tilt});
  // The press gallery is visible behind the west truss: shadowed glazing
  // inset between light spandrels, not another continuous block of red seats.
  bar(1,28.2,-79.2,72,5.8,7.2,'#b5b3aa');
  for (const y of [26.8,29.3,31.05]) {
    bar(1,y-.72,-75.1,74,.32,1.8,'#b3aea2');
    for(let i=0;i<32;i++)
      bar(-33+i*2.18,y,-75.49,2.0,1.06,.22,['#555853','#777c78','#636762','#77756b'][i%4]);
  }
  for(const x of [-35,-17,1,18,37]) {
    bar(x,30.2,-81,.48,10,.55,'#d7d4cb');
    bar(x,30.05,-72,.50,10.3,.52,'#d2d1c8');
  }
  // Maintenance/light bridges underneath the two arches. Gaps between
  // members remain transparent when seen from below.
  for(const a of alt.structures.arches) {
    const [xa,z]=a.from, xb=a.to[0], L=Math.abs(xb-xa),n=38;
    const start=(1-a.flatLength/L)/2;
    const height=(t:number)=>{
      const u=t<start?t/start:t>1-start?(1-t)/start:1;
      return a.springHeight+(a.crownHeight-a.springHeight)*(1-Math.pow(Math.max(0,1-u),1.7))-.68;
    };
    const side=z<0?-1:1;
    for(let i=0;i<n;i++) {
      const t=i/n,t2=(i+1)/n,x0=xa+(xb-xa)*t,x1=xa+(xb-xa)*t2;
      const y0=height(t),y1=height(t2),x=(x0+x1)/2,y=(y0+y1)/2;
      const angle=Math.atan((y1-y0)/(x1-x0)),len=Math.hypot(x1-x0,y1-y0);
      for (const off of [-2.4,-1.7,1.7,2.4])bar(x,y,z+off,len,.17,.13,'#c7c7bc',angle);
      bar(x0,y0,z,.16,.19,4.95,'#bdbeb5');
      bar(x,y+.10,z+side*2.07,len,.09,.69,'#bab9af',angle);
      bar(x,y+1.10,z+side*2.42,len,.067,.067,'#d6d5cb',angle);
      bar(x0,y0+.62,z+side*2.42,.07,1.10,.07,'#b9bbb2');
    }
  }
  const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),
    new T.MeshStandardMaterial({roughness:.80}),bars.length),o=new T.Object3D(),color=new T.Color();
  bars.forEach((b,i)=>{
    o.position.fromArray(b.pos);o.scale.fromArray(b.size);o.rotation.z=b.tilt??0;o.updateMatrix();
    mesh.setMatrixAt(i,o.matrix);mesh.setColorAt(i,color.set(b.color));
  });
  mesh.name='Photo estimate: press gallery and lighting bridges';
  group.add(mesh);
  group.traverse(o=>{
    if (o instanceof T.Mesh) o.castShadow=false;
    if (o instanceof T.LineSegments && o.material instanceof T.LineBasicMaterial) {
      o.material.opacity=.085;o.material.depthWrite=false;
    }
  });
  return group;
}

/** Shift only the approximate internal upper bowl lining back from the corrected
 * rear treads. Leave the surveyed outer footprint and the far stand unchanged. */
export function clearRearWalkway(shell:T.Group) {
  for (const child of shell.children) {
    if (!(child instanceof T.Mesh) || child instanceof T.InstancedMesh) continue;
    const pos=child.geometry.getAttribute('position');
    let changed=false;
    for (let i=0;i<pos.count;i++) {
      const x=pos.getX(i),z=pos.getZ(i),y=pos.getY(i);
      if (x<73 || Math.abs(z-27.7)>55 || y<9) continue;
      const w=T.MathUtils.smoothstep(x,73,84)*(1-T.MathUtils.smoothstep(Math.abs(z-27.7),15,55));
      pos.setX(i,x+2.65*w);changed=true;
    }
    if (changed) {
      pos.needsUpdate=true;child.geometry.computeVertexNormals();
      child.geometry.computeBoundingSphere();child.geometry.computeBoundingBox();
    }
  }
  return shell;
}
