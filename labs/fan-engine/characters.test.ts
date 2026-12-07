import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createHeroRow} from './hero-row';
import {generateSupporter, type Placement} from './identity';
import {adaptSupporter} from '../../src/crowd/detailed-body';
import {PART} from '../../src/crowd/body';

// Keep the real geometry, weights, bind transforms and material primitives.
// Only omit image references: Node has no HTMLImageElement / image decoder.
async function loadRig(file:URL) {
  const raw=readFileSync(file), length=raw.readUInt32LE(12);
  const json=JSON.parse(raw.toString('utf8',20,20+length));
  for (const mat of json.materials) delete mat.pbrMetallicRoughness.baseColorTexture;
  const bytes=Buffer.from(JSON.stringify(json)), aligned=Math.ceil(bytes.length/4)*4;
  const glb=Buffer.concat([raw.subarray(0,20),bytes,Buffer.alloc(aligned-bytes.length,32),raw.subarray(20+length)]);
  glb.writeUInt32LE(glb.length,8); glb.writeUInt32LE(aligned,12);
  return (await new GLTFLoader().parseAsync(Uint8Array.from(glb).buffer,'')).scene;
}
const seat:Placement={key:'test/floor/0',pocket:'0',toward:1,position:[0,0,0],facing:[0,1]};
function part(root:T.Object3D,name:string) {
  return root.getObjectsByProperty('isSkinnedMesh',true).find(
    (o):o is T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial> =>
      o instanceof T.SkinnedMesh && !Array.isArray(o.material) && o.material.name===name);
}
const point=(root:T.Object3D,name:string)=>root.getObjectByName(name)!.getWorldPosition(new T.Vector3());
const dir=new URL('./assets/',import.meta.url);

test('brows follow the simplified forehead instead of clipping through it or floating in front',async()=>{
  const ray=new T.Raycaster(),p=new T.Vector3(),mat=new T.MeshBasicMaterial({side:T.DoubleSide});
  ray.ray.direction.set(0,0,-1);
  for(const name of readdirSync(dir).filter(n=>n.endsWith('.glb'))) {
    const root=await loadRig(new URL(name,dir)), face=new T.Mesh(part(root,'Skin')!.geometry,mat);
    const {position,uv}=part(root,'Hair')!.geometry.attributes;
    let fitted=0;
    for(let i=0;i<position.count;i++) {
      if(uv.getY(i)<.5)continue; // upper atlas tile carries both eyebrows
      p.fromBufferAttribute(position,i);ray.ray.origin.set(p.x,p.y,1);
      const hit=ray.intersectObject(face,false)[0];
      assert.ok(hit,`${name} has a brow outside the forehead`);
      const gap=p.z-hit.point.z;
      assert.ok(gap>=.0005 && gap<=.003,`${name}: brow-to-forehead gap ${gap}m`);
      fitted++;
    }
    assert.ok(fitted>24);
  }
  mat.dispose();
});

test('both legs have real cross-sections from shoes to hips in every native model, including bare calves under shorts',async()=>{
  const files=['supporter.glb',...readdirSync(dir).filter(n=>/^supporter-.*\.glb$/.test(n)).sort()];
  for(const [style,name] of files.entries()) {
    const root=await loadRig(new URL(name,dir));
    root.traverse(o=>{if(o instanceof T.SkinnedMesh)o.material.map=new T.Texture();});
    const {geometry:g}=adaptSupporter(root,style);
    const p=g.getAttribute('position'),part=g.getAttribute('aPart'),arm=g.getAttribute('aArmT');
    type Slice={x:number[];z:number[];parts:Set<number>};
    // Intersect triangles, not vertices: an intact long shin triangle can
    // span several slices. Checking only skin weights or bounds passes even
    // with an entire calf deleted between a floating thigh and a shoe.
    const slices=Array.from({length:2},()=>Array.from({length:80},():Slice=>({x:[],z:[],parts:new Set()})));
    const ix=g.index!;
    for(let i=0;i<ix.count;i+=3) {
      const a=ix.getX(i),b=ix.getX(i+1),c=ix.getX(i+2),m=part.getX(a);
      if(!(m===PART.pants || m===PART.shoes || m===PART.skin && arm.getX(a)<0))continue;
      const verts=[a,b,c];
      for(let j=0;j<3;j++) {
        const q=verts[j],r=verts[(j+1)%3],y0=p.getY(q),y1=p.getY(r);
        const lo=Math.max(0,Math.ceil((Math.min(y0,y1)-.023)*100));
        const hi=Math.min(79,Math.floor((Math.max(y0,y1)-.023)*100));
        for(let k=lo;k<=hi;k++) {
          const t=(.023+k/100-y0)/(y1-y0);
          const x=T.MathUtils.lerp(p.getX(q),p.getX(r),t),z=T.MathUtils.lerp(p.getZ(q),p.getZ(r),t);
          const s=slices[Number(x>0)][k];s.x.push(x);s.z.push(z);s.parts.add(m);
        }
      }
    }
    for(const [side,leg] of slices.entries()) for(const [k,s] of leg.entries()) {
      const span=(v:number[])=>Math.max(...v)-Math.min(...v);
      assert.ok(span(s.x)>.032 && span(s.z)>.039,`${name} leg ${side}, y=${.023+k/100}: missing or collapsed surface`);
      if(name==='supporter-05.glb' && k>=29 && k<=60)
        assert.ok(s.parts.has(PART.skin),`denim shorts must have a skin surface at y=${.023+k/100}`);
    }
    g.dispose();
  }
});

test('all six real rigs keep both shoes planted through gestures and absolute-time seeks',async()=>{
  const rigs=await Promise.all(readdirSync(dir).filter(n=>n.endsWith('.glb')).map(n=>loadRig(new URL(n,dir))));
  for (const [k,r] of rigs.entries()) {
    const height=new T.Box3().setFromObject(r,true).getSize(new T.Vector3()).y;
    const fan=generateSupporter({...seat,key:`floor/${k}`},k,{height,build:1});
    const row=createHeroRow({templates:[r],dispose(){}},[fan]);
    const actor=row.group.children[0];
    const shoes=part(actor,'Shoes')!;
    const footmarks:{[key:string]:T.Vector3}={};
    for (const [t,cue] of [[7,'watch'],[11,'chant'],[7,'watch']] as const) {
      row.update(t,cue); row.group.updateMatrixWorld(true);
      for (const side of ['Left','Right']) {
        const p=point(actor,side+'Foot');
        assert.ok(Math.abs(p.y-point(r,side+'Foot').y)<.003,'ankle height relative to actual tread');
        if (footmarks[side]) assert.ok(footmarks[side].distanceTo(p)<1e-8,'foot slid between poses');
        footmarks[side]=p;
      }
      const bounds=new T.Box3().setFromObject(shoes,true);
      assert.ok(Math.abs(bounds.min.y)<.022,`shoe sole missed floor: ${bounds.min.y}m`);
    }
    assert.ok(Math.abs(footmarks.Left.z-footmarks.Right.z)>.01 || Math.abs(actor.children[0].rotation.y)>.1);
    row.dispose();
  }
});

test('close-up hands, hat and scarf are fitted to real assets, shared safely, and leave host colours intact',async()=>{
  const source=await loadRig(new URL('supporter.glb',dir));
  const f={...generateSupporter(seat,5,{skin:'#ffffff',hair:'#123456'}),wearHat:true,wearScarf:true};
  const row=createHeroRow({templates:[source],dispose(){}},[f,{...f,key:'test/floor/1',wearScarf:false}]);
  const [a,b]=row.group.children, skin=part(source,'Skin')!, instance=part(a,'Skin')!;
  assert.notEqual(instance.geometry,skin.geometry);
  assert.equal(instance.geometry,part(b,'Skin')!.geometry);
  assert.notDeepEqual(instance.geometry.attributes.position.array,skin.geometry.attributes.position.array);
  assert.equal(instance.material.color.getHexString(),'ffffff');
  assert.equal(part(a,'Hair')!.material.color.getHexString(),'123456');
  const hat=a.getObjectByName('Cotton bucket hat') as T.Mesh;
  assert.equal(hat.parent?.name,'Head');
  hat.geometry.computeBoundingBox();
  const width=hat.geometry.boundingBox!.getSize(new T.Vector3()).x*hat.scale.x;
  assert.ok(width>=.20 && width<.25,'brim width is bounded in bind-space metres');
  assert.equal(a.getObjectByName('Knitted terrace scarf')!.parent!.name,'Chest');
  assert.equal(b.getObjectByName('Knitted terrace scarf'),undefined);
  let releases=0,originalReleases=0;
  instance.geometry.addEventListener('dispose',()=>releases++);
  skin.geometry.addEventListener('dispose',()=>originalReleases++);
  row.dispose(); assert.equal(releases,1); assert.equal(originalReleases,0);
});

test('rest styles place the wrists on distinct sides of the actual torso',async()=>{
  const source=await loadRig(new URL('supporter.glb',dir));
  const f={...generateSupporter(seat),wearScarf:false,leadsConversation:false};
  const styles=['folded','behind','loose'] as const;
  const row=createHeroRow({templates:[source],dispose(){}},styles.map(restStyle=>({...f,key:restStyle,restStyle})));
  row.update(7,'watch'); row.group.updateMatrixWorld(true);
  for (const [i,actor] of row.group.children.entries()) {
    const chest=actor.getObjectByName('Chest')!;
    const left=chest.worldToLocal(point(actor,'LeftHand')),right=chest.worldToLocal(point(actor,'RightHand'));
    if (styles[i]==='folded') {
      assert.ok(left.x<right.x && left.z>.13 && right.z>.13,'folded arms should cross in front, not through the ribs');
      assert.ok(Math.abs(left.y-right.y)>.045,'separate the crossing forearms');
    } else if (styles[i]==='behind') {
      assert.ok(left.z<-.09 && right.z<-.09,'wrists should rest behind the back');
    } else {
      assert.ok(left.x-right.x>.36,'loose arms should clear the outer thighs');
    }
  }
  row.dispose();
});
