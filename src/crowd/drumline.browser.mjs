// Real WebGL / real rigpack regression. Run: node src/crowd/drumline.browser.mjs
import assert from 'node:assert/strict';
import {withCrowdFixture} from './render-fixture.mjs';

await withCrowdFixture(async(page,fetched,errors)=>{
  const result=await page.evaluate(async()=>{
    const {T}=window.fixture;
    const [{createDrumline},{loadWardrobe}]=await Promise.all([
      import('/src/crowd/drumline.ts'),import('/src/crowd/baked-wardrobe.ts'),
    ]);
    const {atlas}=await loadWardrobe();
    const p={id:'fixture',stand:'north',between:['44','45'],width:3.05,depth:.95,railHeight:1.10,
      deckAboveGangway:1.48,frontOffset:0};
    const portals=[-1,1].map((s,i)=>({stand:'north',entrance:p.between[i],mouth:[s*7,0,0],floorY:0,facing:[0,1]}));
    const store={count:2,stand:['north','north'],position:new Float32Array([-1.95,0,.81,-4.31,0,.49]),facing:new Float32Array([0,1,0,1])};
    const fan={seat:0,present:true,stance:'stand',pose:'rest',motion:'sway',prop:'none',outfit:'uh-ten-years-black',
      height:1.75,build:1,skin:.40,hair:'short',hairColor:'black',hat:null,pants:'black',beard:false,energy:.7};
    const line=createDrumline(store,p,portals,atlas);
    const {claimed}=line.setRoster([fan,{...fan,seat:1,outfit:'bare-torso'}],true);
    const R=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
    const W=420,H=270;R.setSize(W,H);
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(42,W/H,.05,180);
    scene.background=new T.Color('#62616a');
    const light=new T.DirectionalLight('#fff2d6',2.4), hemi=new T.HemisphereLight('#d3e2f5','#7f6d5f',1.8);
    light.position.set(-2,3,4);scene.add(line.group,light,hemi);
    camera.position.set(-3.1,1.58,4.0);camera.lookAt(-3.1,.91,.72);camera.updateMatrixWorld();
    const bodies=line.group.getObjectByName('Terrace percussion').children.map(g=>g.getObjectByName('Ticketed percussionist'));
    for(let i=0;i<500;i++){
      line.update(0,camera);
      if(bodies.every(m=>!m.geometry.hasAttribute('aBone')))break;
      await new Promise(resolve=>setTimeout(resolve,16));
    }
    const parts=bodies.map(m=>[...new Set(m.geometry.getAttribute('aPart').array)]);
    const detailed=bodies.every(b=>!b.geometry.hasAttribute('aBone'));
    const frame=t=>{
      line.update(t,camera);R.render(scene,camera);
      const gl=R.getContext(),pixels=new Uint8Array(W*H*4);
      gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);return pixels;
    };
    const changed=(a,b)=>{let n=0;for(let i=0;i<a.length;i+=4){
      if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>30)n++;
    }return n;};
    const day=frame(0),repeat=frame(0),upswing=frame(.38);
    light.color.set('#e5edfc');light.intensity=.8;hemi.intensity=.42;
    const night=frame(.38),nightStrike=frame(.5357);
    camera.position.z=110;camera.lookAt(-3,.91,.72);camera.updateMatrixWorld();line.update(200,camera);R.render(scene,camera);
    const wideDraws=R.info.render.calls;
    line.setRoster([],false);line.update(1,camera);R.render(scene,camera);const emptyDraws=R.info.render.calls;
    line.dispose();atlas.texture.dispose();R.dispose();
    return {claimed:[...claimed],detailed,parts,same:changed(day,repeat),dayBeat:changed(day,upswing),
      lightChange:changed(upswing,night),nightBeat:changed(night,nightStrike),wideDraws,emptyDraws};
  });
  assert.deepEqual(result.claimed,[0,1]);
  assert.ok(result.detailed && result.parts[0].includes(1) && !result.parts[1].includes(1),'both actual costume families must be posed');
  assert.ok([...fetched].some(p=>p.endsWith('.rigpack')));
  assert.equal(result.same,0);
  assert.ok(result.dayBeat>80 && result.nightBeat>60 && result.lightChange>400,JSON.stringify(result));
  assert.equal(result.wideDraws,1);assert.equal(result.emptyDraws,0);
  assert.deepEqual(errors,[]);
  console.log(result);
});
