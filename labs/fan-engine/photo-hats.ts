import * as T from 'three';
import type {PhotoHat,BlockingMark} from './photo-blocking';
import {referenceCamera,referenceRay,projectReferencePoint} from './reference-camera';

/** Match-day accessories on two foreground rigs, in metres in the head's frame. */
export function dressPhotoHats(group:T.Group, hats:readonly PhotoHat[]) {
  const owned:(T.Material|T.BufferGeometry|T.Texture)[]=[];
  group.updateMatrixWorld(true);
  for (const {key,color} of hats) {
    const body=group.getObjectByName(key),head=body?.getObjectByName('Head');
    if (!body||!head) continue;
    const hair=new T.Box3(),inv=head.matrixWorld.clone().invert();
    body.traverse(o=>{
      if (!(o instanceof T.Mesh)||Array.isArray(o.material)||o.material.name!=='Hair') return;
      const local=inv.clone().multiply(o.matrixWorld);
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      hair.union(o.geometry.boundingBox!.clone().applyMatrix4(local));
    });
    if (hair.isEmpty()) continue;
    const ink=color==='ink',segments=72;
    const sections=[[0,.065],[.59,.065],[.83,.059],[.93,.041],[1.00,-.014],[1.03,-.024],
      [1.12,-.031],[1.27,-.043],[1.42,-.057],[1.56,-.070],[1.58,-.073]];
    const limit=hair.getSize(new T.Vector3()),sx=T.MathUtils.clamp(limit.x/2,.081,.097),sz=sx*1.17;
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=256;
    const c=canvas.getContext('2d')!,im=c.createImageData(768,256);
    let rand=129;
    for (let y=0;y<256;y++) for(let x=0;x<768;x++){
      rand=(Math.imul(rand,1664525)+1013904223)>>>0;
      const base=ink?(y>110?[45,43,41]:[37,36,35]):(y<142?[224,219,218]:[179,42,49]);
      const grain=(rand/4294967296-.5)*8+2*Math.sin(x*2.2+y*.36);
      const seam=[21,101,125,147,169,188,207,225,243].some(v=>Math.abs(v-y)<1) ? -11 : 0;
      const i=(y*768+x)*4;
      for (let k=0;k<3;k++) im.data[i+k]=base[k]+grain+seam;
      im.data[i+3]=255;
    }
    c.putImageData(im,0,0);
    // Generic embroidered club initials, not redrawn sponsor/brand marks.
    c.fillStyle=ink?'#c2bbb3':'#a83941';c.textAlign='center';c.font='bold 17px sans-serif';
    for (const x of [180,425,665])c.fillText('T.A.',x,118);
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.wrapS=T.RepeatWrapping;
    const xyz:number[]=[],uv:number[]=[],ix:number[]=[];
    for(let j=0;j<sections.length;j++)for(let i=0;i<=segments;i++){
      const th=2*Math.PI*i/segments,[r,y]=sections[j];
      const brim=Math.max(0,(r-1)/.58);
      const crease=.003*Math.cos(5*th+.6)+.002*Math.sin(9*th-.4);
      const lip=brim**1.25*((ink?.028:.014)*Math.cos(2*th-.3)+.009*Math.sin(3*th+1.3));
      xyz.push(Math.cos(th)*(sx*r+crease*r),y+lip+crease*.5*r,Math.sin(th)*(sz*r+crease*r));
      uv.push(i/segments,1-j/(sections.length-1));
      if (j&&i) {const a=j*(segments+1)+i,b=a-segments-1;ix.push(b-1,b,a-1,b,a,a-1);}
    }
    const geo=new T.BufferGeometry();geo.setIndex(ix);
    geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    geo.computeVertexNormals();
    const mat=new T.MeshStandardMaterial({map,roughness:.98,side:T.DoubleSide});
    const hat=new T.Mesh(geo,mat),center=hair.getCenter(new T.Vector3());
    hat.name='Match-day stitched bucket';hat.position.set(center.x,hair.max.y-.048,center.z-.008);
    hat.rotation.set(ink?.17:-.40,ink?-.4:.35,ink?-.23:.43);
    hat.castShadow=hat.receiveShadow=true;head.add(hat);owned.push(map,mat,geo);
  }
  return ()=>{for(const r of owned)r.dispose();};
}

/** Match the posed heads, not the seat centres: the GLB has an additional
 * fore-aft offset, articulated neck, and a different haircut on each body.
 * Applied once when staged; the people keep these world locations on orbit. */
export function placePhotoActors(group:T.Group,blocking:readonly BlockingMark[]) {
  const eye=new T.Vector3(...referenceCamera.position);
  const report:Record<string,{target:number[];actual:number[];scale:number}>= {};
  for (const {key,mark} of blocking) {
    const actor=group.getObjectByName(key),head=actor?.getObjectByName('Head');
    if (!actor||!head) continue;
    group.updateWorldMatrix(true,true);
    const hat=actor.getObjectByName('Match-day stitched bucket');
    const now=hat?hat.localToWorld(new T.Vector3(0,.005,0)):
      head.localToWorld(new T.Vector3(0,.082,-.006));
    const ray=referenceRay(2*mark.x,2*mark.y);
    const diameter=.165;
    const angle=referenceRay(2*mark.x-mark.width,2*mark.y).angleTo(referenceRay(2*mark.x+mark.width,2*mark.y));
    const desired=eye.clone().addScaledVector(ray,diameter/(2*Math.tan(angle/2)));
    const stretch=T.MathUtils.clamp((desired.y-actor.position.y)/(now.y-actor.position.y),.91,1.10);
    actor.scale.y*=stretch;
    const y=actor.position.y+(now.y-actor.position.y)*stretch;
    const dist=(y-eye.y)/ray.y;
    if (dist<=.12) continue;
    const aim=eye.clone().addScaledVector(ray,dist);
    const d=new T.Vector3(aim.x-now.x,0,aim.z-now.z).clampLength(0,mark.hat?.46:.28);
    actor.position.add(d);
    const resolved=now.clone().add(d);resolved.y=y;
    const pos=projectReferencePoint(resolved);
    report[key]={target:[mark.x,mark.y],actual:[pos.x/2,pos.y/2],scale:stretch};
  }
  return report;
}
