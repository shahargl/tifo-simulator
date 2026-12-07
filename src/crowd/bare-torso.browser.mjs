// Real WebGL2 and the checked-in summer sculpt. Run: node src/crowd/bare-torso.browser.mjs
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {withCrowdFixture} from './render-fixture.mjs';

await withCrowdFixture(async(page,fetched,errors)=>{
  await page.evaluate(async()=>{
    const {T,buildCrowd}=window.fixture, count=120;
    const position=new Float32Array(count*3), facing=new Float32Array(count*2);
    for(let i=0;i<count;i++)facing[i*2+1]=1;
    position[2]=4;position[5]=-4;
    // Both the kit AND its full sleeves are bright green. No part of the
    // summer body may sample either, even on a procedural loading fallback.
    const pixels=new Uint8Array(64*32*4);
    for(let i=0;i<pixels.length;i+=4){pixels[i+1]=255;pixels[i+3]=255;}
    const texture=new T.DataTexture(pixels,64,32);texture.needsUpdate=true;
    const crowd=buildCrowd({count,position,facing},{texture,tiles:new Map([['red-tee',{first:0,count:1}]]),
      sleeves:new Float32Array(Array.from({length:32},()=>[0,1,0,3]).flat())});
    const fan={seat:0,present:true,pose:'rest',motion:'still',prop:'none',height:1.75,build:1,energy:.8,
      propColor:'#ffb120',stance:'stand',skin:.15,hair:'short',hairColor:'brown',beard:false,hat:null,pants:'jeans',outfit:'bare-torso'};
    const camera=new T.PerspectiveCamera(85,1,.05,1100);
    camera.position.y=1;camera.lookAt(0,1,-1);camera.updateMatrixWorld();
    const mesh=id=>crowd.group.getObjectByName('crowd-'+id);
    async function waitFor(test) {
      for(let i=0;i<400;i++){
        crowd.update(.31,camera);if(test())return;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      throw Error('Timed out waiting for selected sculpt');
    }
    crowd.setFans([fan,{...fan,seat:1,outfit:'red-tee'}]);
    await waitFor(()=>crowd.group.children.some(o=>o.name.startsWith('crowd-detailed-') && o.count));
    window.summerFixture={T,crowd,camera,fan,position,mesh,waitFor,count};
  });
  assert.equal(fetched.size,6);
  assert.ok([...fetched].every(p=>/supporter-[1-6]\.rigpack$/.test(p)),'a close but off-screen bare fan must not fetch summer');

  const result=await page.evaluate(async()=>{
    const {T,crowd,camera,fan,position,mesh,waitFor,count}=window.summerFixture;
    const check=(v,m)=>{if(!v)throw Error(m);};
    camera.lookAt(0,1,4);camera.updateMatrixWorld();crowd.update(.31,camera);
    crowd.setFans([]);
    const summer=mesh('summer');
    await waitFor(()=>summer.geometry.hasAttribute('aRig'));
    check(!summer.count && !summer.visible,'late summer arrival resurrected an empty cast');
    const g=summer.geometry,part=g.attributes.aPart,pos=g.attributes.position,parts=new Set(part.array);
    check(!parts.has(1) && !parts.has(12) && [0,3,4,5,6,13,14].every(k=>parts.has(k)),'missing skin, trousers, footwear or fitted wear, or residual shirt/trim');
    // The real anatomical surface spans both chest and abdomen, front AND back.
    const surface=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));
    for(const y of [1.06,1.22,1.36])for(const side of [-1,1]){
      const ray=new T.Raycaster(new T.Vector3(0,y,side),new T.Vector3(0,0,-side));
      const skin=ray.intersectObject(surface).find(h=>part.getX(h.face.a)===0);
      check(skin && skin.point.z*side>0,`missing ${side} skin at y=${y}`);
    }
    surface.material.dispose();
    const authored={Skin:0,Pants:0,Shoes:0,Hair:0,Eyes:0},names={0:'Skin',3:'Pants',4:'Shoes',5:'Hair',13:'Eyes'};
    for(let i=0;i<g.index.count;i+=3){
      const name=names[part.getX(g.index.getX(i))];if(name)authored[name]++;
    }
    for(let i=0;i<part.count;i++)if(part.getX(i)===14)check(pos.getY(i)<1.56,'scarf fitted over the head');
    const fans=Array.from({length:count},(_,i)=>{
      position.set([i%10*.32-1.6,0,-3-Math.floor(i/10)*.46],i*3);
      return {...fan,seat:i,outfit:i%2?'red-tee':'bare-torso'};
    });
    camera.lookAt(0,1,-1);camera.updateMatrixWorld();crowd.setFans(fans);crowd.update(.31,camera);
    const sculpts=crowd.group.children.filter(o=>o===summer||o.name.startsWith('crowd-detailed-'));
    const total=sculpts.reduce((a,m)=>a+m.count,0);
    check(total===window.fixture.DETAILED_BUDGET && summer.count>1 && summer.count<total,'separate or undersubscribed detailed budget');
    check(total+mesh('near').count===count && summer.isInstancedMesh && !crowd.group.getObjectByProperty('isSkinnedMesh',true),'body duplication or per-fan rig');
    for(const m of sculpts)for(let i=0;i<m.count;i++)check((Math.floor(m.geometry.attributes.aFan.getX(i))%2===0)===(m===summer),'wrong outfit promoted');
    const promoted=summer.count;

    position.fill(0);crowd.setFans([fan]);
    const W=384,H=400,scene=new T.Scene(),photo=new T.OrthographicCamera(-.8,.8,1,-1,.05,120);
    photo.position.set(0,.95,3);photo.lookAt(0,.95,0);photo.updateMatrixWorld();
    scene.add(crowd.group,new T.AmbientLight(0xffffff,Math.PI));
    const renderer=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});renderer.setSize(W,H);
    const gl=renderer.getContext();
    camera.position.z=100;camera.lookAt(0,1,0);camera.updateMatrixWorld();
    const checks=[];
    for(const [id,view,px] of [['near',new T.Vector3(0,0,20)],['far',new T.Vector3(0,0,60)],['horizon',camera,30],['summer',photo]]){
      function frame(f,ao=false){
        crowd.updateFan(0,f);crowd.commit();crowd.update(.31,view,px);
        const orig=crowd.aoStandIns.map(([m,standIn])=>{const mat=m.material;if(ao)m.material=standIn;return mat;});
        renderer.render(scene,photo);
        if(ao)crowd.aoStandIns.forEach(([m],i)=>{m.material=orig[i];});
        const pixels=new Uint8Array(W*H*4);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
      }
      const light=frame(fan);check(mesh(id).count===1,`not testing ${id}`);
      const dark=frame({...fan,skin:.95}),pants=frame({...fan,pants:'khaki'});
      const diff=(a,b,xMin=-1,xMax=1,yMin=-1,yMax=2)=>{
        let changed=0;
        for(let y=0;y<H;y++)for(let x=0;x<W;x++){
          const wx=Math.abs((x/W-.5)*1.6),wy=y/H*2-.05;
          if(wx<xMin||wx>xMax||wy<yMin||wy>yMax)continue;
          const i=(y*W+x)*4;
          if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)changed++;
        }return changed;
      };
      const green=a=>{let n=0;for(let i=0;i<a.length;i+=4)if(a[i+1]>100&&a[i+1]>a[i]*2&&a[i+1]>a[i+2]*2)n++;return n;};
      const chest=diff(light,dark,0,.115,1.04,1.38),arms=diff(light,dark,.19,.33,1.22,1.39);
      check(chest>1800 && arms>150,`${id}: torso and upper arms must both follow skin: ${chest}/${arms}`);
      check(green(light)===0 && green(frame({...fan,outfit:'red-tee'}))>1500,`${id}: residual fabric or untested kit/sleeve`);
      check(diff(light,pants,0,.15,.4,.7)>100,`${id}: missing trousers`);
      if(id!=='summer')check(diff(light,pants,0,.09,.9,.95)>100 && diff(light,dark,0,.09,.9,.95)===0,`${id}: skin below waistband`);
      // Include the end of the raised flagpole above the head close-up.
      photo.top=2.15;photo.updateProjectionMatrix();
      const held={...fan,pose:'flag',prop:'flag'},withFlag=frame(held);
      check(diff(withFlag,frame({...held,prop:'none'}))>80,`${id}: missing held flag`);
      check(diff(withFlag,frame({...held,neckScarf:'lyric'}))>300,`${id}: missing neck scarf`);
      check(diff(frame(held,true),frame({...held,stance:'sit'},true))>1100,`${id}: unposed AO stand-in`);
      photo.top=1;photo.updateProjectionMatrix();
      checks.push({lod:id,chest,arms});
    }
    crowd.dispose();renderer.dispose();
    return {authored,sharedBudget:total,summerSeats:promoted,checks};
  });
  const raw=await readFile(new URL('../../labs/fan-engine/assets/summer/supporter.glb',import.meta.url));
  const source=JSON.parse(raw.toString('utf8',20,20+raw.readUInt32LE(12))), triangles={};
  for(const {primitives} of source.meshes)for(const p of primitives){
    const name=source.materials[p.material].name;
    triangles[name]=(triangles[name]??0)+source.accessors[p.indices].count/3;
  }
  assert.deepEqual(result.authored,triangles,'the fitted body must retain each original summer GLB surface');
  assert.equal(fetched.size,7);
  assert.ok([...fetched].some(p=>p.endsWith('/summer.rigpack')));
  assert.ok([...fetched].every(p=>p.endsWith('.rigpack')),'browser fell back to the raw rig instead of its prepared mesh');
  assert.deepEqual(errors,[]);
  console.log(result);
});
