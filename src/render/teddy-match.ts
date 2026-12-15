import * as T from 'three';
import {withBase} from '../base-path';
import type {Fan, StairSupporter} from '../crowd/types';
import type {StairMark} from '../geometry/stair-marks';
import {hash01} from '../geometry/seatplan';
import {corner, nose, stairs, tunnel, turn} from '../geometry/teddy-corner';

/** Non-ticketed spectators in the same colours as the adjacent block. */
export function visitingStairs(marks: StairMark[], roster: Fan[], firstId: number): StairSupporter[] {
  const people: StairSupporter[] = [];
  for (const [i, mark] of marks.entries()) {
    const neighbor = roster[mark.nearSeat];
    if (!neighbor?.present || hash01(mark.key, 127) < .18) continue;
    const gesture=hash01(mark.key,129);
    const motion=gesture<.32?'clap':gesture<.55?'pump':'bounce';
    const fan: Fan = {
      ...neighbor, seat: firstId + i, stance: 'stand',
      prop: 'none', flagPrint: undefined, flagAsset: undefined, srgbFlag: undefined,
      motion,
      pose: motion==='clap' ? 'clap' : motion==='pump' ? 'fist' : hash01(mark.key,128)<.4 ? 'armsUp' : 'rest',
    };
    people.push({mark, fan});
  }
  return people;
}

/** Fixed signs and match-specific cloths in the December pans. +X faces the pitch,
 * -Z is screen right when looking at the visiting terrace. */
export function teddyMatch() {
  const group=new T.Group(), cloths=new T.Group();
  group.name='teddy-south-signage';
  cloths.name='teddy-away-cloths';
  group.add(cloths);
  const loader=new T.TextureLoader();
  const ink=(name:string)=>{
    const map=loader.load(withBase(`/stadiums/teddy/derived/teddy-${name}.webp`));
    map.colorSpace=T.SRGBColorSpace; map.anisotropy=4;
    return new T.MeshBasicMaterial({map,side:T.DoubleSide,toneMapped:false});
  };
  const rear=ink('rear'),blue=new T.MeshStandardMaterial({color:0x2a5582});
  const dark=new T.MeshStandardMaterial({color:0x262930});
  // Tangent panels, with the posts at the joins rather than a floating
  // straight row across the back of the curve.
  const rim=nose(43)+1.05, pitch=turn/10;
  for(let i=-3;i<10;i++){
    const a=i<0?(i+.5)*6:(i+.5)*pitch;
    const panel=new T.Mesh(new T.PlaneGeometry(5.64,1.65),rear);
    const back=new T.Mesh(new T.BoxGeometry(.18,2.85,6.02),dark);
    const post=new T.Mesh(new T.BoxGeometry(.22,5.94,.17),blue);
    panel.rotation.y=Math.PI/2-Math.max(0,a);
    back.rotation.y=post.rotation.y=-Math.max(0,a);
    panel.position.set(...corner(rim-.25,a,20.88));
    back.position.set(...corner(rim-.13,a,20.55));
    post.position.set(...corner(rim-.3,i<0?i*6:i*pitch,21.17));
    group.add(back,post,panel);
  }
  // Tilted, tensioned covers over the unused rows of section 2. The exposed
  // blue strip at the landing separates the two sheets in both recordings.
  function cloth(x:number,y:number,z:number,w:number,h:number,material:T.Material,rake=0){
    const g=new T.PlaneGeometry(w,h,36,24),p=g.getAttribute('position');
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)/w+.5,v=p.getY(i)/h+.5;
      const slack=Math.sin(Math.PI*u);
      p.setY(i,p.getY(i)-.035*w*slack*(1-v));
      const fold=Math.sin(53*u+v*3+Math.sin(7*v));
      p.setZ(i,.012*fold+.024*slack*Math.cos(45*v+u*5+2*fold)+.04*slack*Math.sin(13*v+u));
    }
    g.computeVertexNormals();
    const mesh=new T.Mesh(g,material);
    mesh.rotation.set(-rake,Math.PI/2,0,'YXZ');
    mesh.position.set(x,y,z);
    cloths.add(mesh);
    return mesh;
  }
  const slope=Math.atan2(.746,.42);
  for(const [lo,hi,print,row,w,h] of [[1,18,'lower',7,7.3,3.4],[21,43,'jerusalem',33,8.3,3.9]] as const){
    const r=(lo+hi)/2-1, length=(hi-lo+1)*.856, width=9.34;
    // Print onto the cover itself so its folds carry the ink even from
    // oblique seats. A second plane looked like a rigid board above the tarp.
    const canvas=document.createElement('canvas');
    canvas.width=768;canvas.height=Math.round(768*length/width);
    const ctx=canvas.getContext('2d')!;
    ctx.scale(canvas.width/width,canvas.height/length);
    ctx.fillStyle='#cfccc8';ctx.fillRect(0,0,width,length);
    const map=new T.CanvasTexture(canvas);
    map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
    const fabric=new T.MeshStandardMaterial({map,side:T.DoubleSide,roughness:1});
    loader.load(withBase(`/stadiums/teddy/derived/teddy-${print}.webp`),decal=>{
      ctx.drawImage(decal.image,(width-w)/2,(length-h)/2-(row-r)*.856,w,h);
      map.needsUpdate=true;
      decal.dispose();
    });
    const cover=cloth(-59.3-.746*r,2.45+.42*r,-25.14,width,length,fabric,slope);
    const p=cover.geometry.getAttribute('position'),uv=cover.geometry.getAttribute('uv');
    const tones:number[]=[];
    for(let i=0;i<p.count;i++){
      const u=uv.getX(i),v=uv.getY(i);
      const crease=Math.sin(87*v+1.6*Math.sin(u*5+v*10));
      const sag=Math.sin(Math.PI*u);
      const shade=.93+.047*crease+.035*Math.sin(24*u+10*v);
      tones.push(shade,shade,shade);
      p.setZ(i,p.getZ(i)+.055*crease*sag-.17*sag*(1-v)-.25*Math.pow(1-v,28));
    }
    cover.geometry.setAttribute('color',new T.Float32BufferAttribute(tones,3));
    fabric.vertexColors=true;
    cover.geometry.computeVertexNormals();
  }
  // Warp each cloth onto its actual lintel. A flat tangent would cut through
  // the centre or leave the ends suspended on the outside of the turn.
  for(const [name,a,w,h] of [
    ['tunnel',(tunnel[0]+tunnel[1])/2,6.52,1.74],
    ['middle',stairs[0],1.72,1.1], ['hundred',stairs[1],2.88,1.02], ['right',stairs[2],1.95,1.04],
  ] as const){
    const field=name==='tunnel', d=nose(field?8:20), top=field?5.66:11.52;
    const fabric=ink(name);
    fabric.color.setScalar(field ? .63 : .78);
    const sign=cloth(0,0,0,w,h,fabric);
    sign.rotation.set(0,0,0);
    sign.name=`teddy-entrance-${name}`;
    const p=sign.geometry.getAttribute('position');
    for(let i=0;i<p.count;i++){
      const u=p.getX(i)/w+.5, v=Math.max(0,p.getY(i)/h+.5);
      p.setXYZ(i,...corner(d-.085-(1-v)*(.055+p.getZ(i)),a+p.getX(i)/d,
        top-h/2+p.getY(i)-.045*Math.sin(Math.PI*u)*v));
    }
    sign.geometry.computeVertexNormals();
  }
  return {group,cloths};
}
