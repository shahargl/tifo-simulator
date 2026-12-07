import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BONE, JOINT, PART, VAR, buildFanGeometry } from './body';
import { buildNeckScarfGeometry } from './accessories';
import type { DetailedBody } from './detailed-body';
import type { OutfitAtlas } from './outfits';
import { HAIR_COLORS, HAT_COLORS, PANTS_COLORS, SKIN_TONES } from './palette';
import { restGrip, type Stroke } from './drumline-instrument';
import type { Fan } from './types';

const v=()=>new T.Vector3(), dir=v(), inv=new T.Quaternion();
const [sx,sy,sz]=JOINT.shoulder,[ex,ey,ez]=JOINT.elbow,[gx,gy,gz]=restGrip;
const tones=SKIN_TONES.map(c=>new T.Color(c));
const lerpSkin=(t:number)=>{
  const k=T.MathUtils.clamp(t,0,1)*(tones.length-1), i=Math.min(Math.floor(k),tones.length-2);
  return tones[i].clone().lerp(tones[i+1],k-i);
};

export function proceduralDrummer() {
  const body=buildFanGeometry(0), scarf=buildNeckScarfGeometry();
  for(const key of ['aBone','aPart','aVar','aArmT'])scarf.setAttribute(key,new T.Float32BufferAttribute(scarf.getAttribute(key).array,1));
  const g=mergeGeometries([body,scarf])!;
  body.dispose();scarf.dispose();return g;
}

/** Reuse the native tapered supporter geometry and the exact printed shirt of
 * the ticket at mid-range. Close range exchanges only the geometry/material
 * for a sculpt from the SAME shared baked-body lease used by crowd/layer. */
export function drumBodyAsset(source:T.BufferGeometry, fan:Fan, atlas:OutfitAtlas, wear:T.IUniform<T.Texture|null>,model?:DetailedBody) {
  const g=source.clone(),attr=g.attributes, part=attr.aPart,variant=attr.aVar;
  const tile=atlas.tiles.get(fan.outfit) ?? atlas.tiles.get('red-tee')!;
  const n=tile.first+fan.seat%tile.count, sleeve=new T.Vector4().fromArray(atlas.sleeves,4*n);
  const bare=fan.outfit==='bare-torso',skin=lerpSkin(fan.skin);
  if(bare)sleeve.w=-1;
  const shirt=bare?skin:new T.Color(sleeve.x,sleeve.y,sleeve.z);
  if(model && !bare) {
    // Same calibration as the stadium: the skin map is normalized to this
    // particular real photographed complexion, not pure white.
    for(const k of ['r','g','b'] as const)skin[k]=Math.max(.004,skin[k])**.22*Math.max(.004,model.complexion[k])**.78;
  }
  const hair=new T.Color(HAIR_COLORS[fan.hairColor]??fan.hairColor), pants=new T.Color(PANTS_COLORS[fan.pants]??fan.pants);
  const shoes=model?.shoes??new T.Color('#393738'),hat=new T.Color(HAT_COLORS[fan.hat??'black']??fan.hat??'#111111');
  const white=new T.Color('#e6ded2'), colors=new Float32Array(part.count*3);
  for(let i=0;i<part.count;i++){
    const p=part.getX(i), arm=attr.aArmT.getX(i);
    const c=bare && p===PART.shirt && attr.position.getY(i)<.95?pants:
      p===PART.shirt||p===12||((p===PART.arm||p===PART.skin)&&arm>=0&&arm<sleeve.w)?shirt:
      p===PART.pants?pants:p===PART.shoes?shoes:p===PART.hair?hair:p===PART.hat?hat:p===13?white:skin;
    c.toArray(colors,3*i);
    // Close only the distal fingers across the shaft. Do not shift the
    // wrist seam, palm/grip centre or the rest of the photographed hand.
    if(model && p===PART.skin && arm>1.8 && attr.position.getY(i)<.829){
      const x=attr.position.getX(i), y=attr.position.getY(i), sign=Math.sign(x);
      const length=.829-y, r=.025, angle=Math.min(2.4,length/r), end=length-r*angle;
      attr.position.setXY(i,x-sign*(r*(1-Math.cos(angle))+end*Math.sin(angle)),.829-r*Math.sin(angle)-end*Math.cos(angle));
      const nx=attr.normal.getX(i), ny=attr.normal.getY(i);
      attr.normal.setXY(i,Math.cos(angle)*nx+sign*Math.sin(angle)*ny,-sign*Math.sin(angle)*nx+Math.cos(angle)*ny);
    }
  }
  g.setAttribute('color',new T.BufferAttribute(colors,3));
  if (model) {
    g.setAttribute('skinIndex',attr.aRig);g.setAttribute('skinWeight',attr.aWeight);
    g.deleteAttribute('aRig');g.deleteAttribute('aWeight');
  } else {
    const ids=new Uint16Array(part.count*4), weights=new Float32Array(ids.length);
    for(let i=0;i<part.count;i++){ids[4*i]=attr.aBone.getX(i); weights[4*i]=1;}
    g.setAttribute('skinIndex',new T.BufferAttribute(ids,4));g.setAttribute('skinWeight',new T.BufferAttribute(weights,4));
  }
  const idx=g.index!,triangles:number[]=[];
  for(let j=0;j<idx.count;j+=3){
    const i=idx.getX(j), k=variant.getX(i),p=part.getX(i);
    if(k===VAR.hairShort&&(fan.hair!=='short'||fan.hat) || k===VAR.hairLong&&fan.hair!=='long' ||
       k===VAR.hat&&!fan.hat || p===14&&!fan.neckScarf)continue;
    triangles.push(i,idx.getX(j+1),idx.getX(j+2));
  }
  g.setIndex(triangles);
  const mat=new T.MeshStandardMaterial({vertexColors:true, roughness:.92,side:T.DoubleSide});
  mat.customProgramCacheKey=()=>model?'drum-sculpt-1':'drum-tread-1';
  mat.onBeforeCompile=sh=>{
    sh.uniforms.dKit={value:atlas.texture};
    sh.uniforms.dCell={value:new T.Vector4(n%atlas.cols,atlas.rows-1-Math.floor(n/atlas.cols),atlas.cols,atlas.rows)};
    sh.uniforms.dSleeve={value:sleeve};
    sh.uniforms.dWear=wear;
    sh.uniforms.dWearType={value:new T.Vector2(Number(fan.beanie==='uhta'),fan.neckScarf==='lyric'?0:.25)};
    sh.uniforms.dSkinTint={value:skin};sh.uniforms.dPantsTint={value:pants};
    sh.uniforms.dShirt={value:null};
    if(model)for(const [id,map] of Object.entries(model.maps))sh.uniforms['d'+id]={value:map};
    sh.vertexShader=`attribute float aPart, aArmT;
      varying float dp, da; varying vec3 dRest; varying vec2 dUv;\n`+sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\ndp=aPart; da=aArmT; dRest=position; dUv=uv;');
    sh.fragmentShader=`uniform sampler2D dKit,dWear; uniform vec4 dCell,dSleeve;
      uniform vec2 dWearType;uniform vec3 dSkinTint,dPantsTint;
      varying float dp,da; varying vec3 dRest; varying vec2 dUv;
      ${model?'uniform sampler2D dSkin,dPants,dShoes,dHair,dEyes,dShirt;':''}\n`+sh.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
       int p=int(dp+.5);
       if((p==1||p==12) && dSleeve.w<0.)diffuseColor.rgb=dRest.y<.95?dPantsTint:dSkinTint;
       else if(p==1||p==12){
         vec2 u=vec2(.5+atan(dRest.x,dRest.z)/6.2831853,clamp((dRest.y-.86)/.64,.015,.985));
         vec2 dx=dFdx(u),dy=dFdy(u);dx.x-=round(dx.x);dy.x-=round(dy.x);
         vec3 print=textureGrad(dKit,(dCell.xy+clamp(u,.001,.999))/dCell.zw,dx/dCell.zw,dy/dCell.zw).rgb;
         diffuseColor.rgb=mix(print,dSleeve.rgb,smoothstep(.15,.23,abs(dRest.x)));
         ${model?'diffuseColor.rgb*=p==1?texture2D(dShirt,dUv).rgb:vec3(.83);':''}
       } else if(p==6 && dWearType.x>.5 && textureSize(dWear,0).x>1)
           diffuseColor.rgb=texture2D(dWear,vec2(fract(dUv.x+.25),.503+.494*clamp(dUv.y,0.,1.))).rgb;
       else if(p==14)diffuseColor.rgb=textureSize(dWear,0).x>1?
         texture2D(dWear,vec2(clamp(dUv.x,.001,.999),dWearType.y+.004+.242*dUv.y)).rgb:
         (mod(floor(dUv.x*11.),2.)<.5?vec3(.55,.015,.03):vec3(.8));
       ${model?`else if(p==0 && (da<0. || da>=dSleeve.w))diffuseColor.rgb*=texture2D(dSkin,dUv).rgb;
         else if(p==3)diffuseColor.rgb*=texture2D(dPants,dUv).rgb;
         else if(p==4)diffuseColor.rgb*=texture2D(dShoes,dUv).rgb;
         else if(p==5){vec4 h=texture2D(dHair,dUv);if(h.a<.39)discard;diffuseColor.rgb*=h.rgb;}
         else if(p==13)diffuseColor.rgb*=texture2D(dEyes,dUv).rgb*.78;`:
         `else if(p==11 && dRest.z>.04){vec2 eye=(vec2(abs(dRest.x),dRest.y)-vec2(.032,1.635))/vec2(.012,.006);
           if(dot(eye,eye)<1.)diffuseColor.rgb*=.14;
           if(abs(dRest.y-1.567)<.0025 && abs(dRest.x)<.018)diffuseColor.rgb*=.52;}`}`);
  };
  return {g,mat};
}

/** Native rig IDs are shared by both stadium meshes. In the standing beat,
 * the four fixed leg joints keep the sculpted feet planted; the shoulder and
 * elbow move around actual anatomical pivots. Standard skinning also works in
 * the depth/normal passes, with no second set of shadow-shader joint maths. */
export function createDrumRig(asset:ReturnType<typeof drumBodyAsset>) {
  const bones=Array.from({length:10},()=>new T.Bone());
  const root=bones[0];bones[BONE.head].position.set(0,1.50,0);root.add(bones[BONE.head]);
  function arm(side:number, upper:T.Bone, fore:T.Bone) {
    const shoulder=new T.Vector3(side*sx,sy,sz), elbow=new T.Vector3(side*ex,ey,ez);
    const A=elbow.clone().sub(shoulder).normalize(), B=new T.Vector3(side*gx,gy,gz).sub(elbow).normalize();
    upper.position.copy(shoulder);fore.position.copy(elbow).sub(shoulder);
    root.add(upper);upper.add(fore);
    return (s:Stroke)=>{
      upper.position.copy(s.shoulder);
      upper.quaternion.setFromUnitVectors(A,dir.subVectors(s.elbow,s.shoulder).normalize());
      fore.quaternion.setFromUnitVectors(B,dir.subVectors(s.grip,s.elbow).normalize().applyQuaternion(inv.copy(upper.quaternion).invert()));
    };
  }
  const left=arm(1,bones[BONE.lUpper],bones[BONE.lFore]),right=arm(-1,bones[BONE.rUpper],bones[BONE.rFore]);
  for(let i=6;i<10;i++)root.add(bones[i]);
  const mesh=new T.SkinnedMesh(asset.g,asset.mat);
  mesh.name='Ticketed percussionist';mesh.add(root); mesh.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton(bones));
  mesh.boundingSphere=new T.Sphere(new T.Vector3(0,.88,.13),1.08);
  mesh.castShadow=mesh.receiveShadow=true;
  return {mesh, pose(l:Stroke,r:Stroke) {
    left(l);right(r);bones[BONE.head].rotation.set(.095+.044*(l.lift+r.lift-1),.065*(l.lift-r.lift),.018*(l.lift-r.lift));
  }};
}
