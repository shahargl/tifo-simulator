// Real replay, real preset, real clock. Nothing is pinned with stadium.setPose.
// BASE=http://127.0.0.1:5173 CLIP=1 node scripts/check-gate5-frame.mjs /tmp/gate5
// SOURCE=<reference mp4> also makes a synchronized two-up clip. Keep third-party frames out of git.
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {launchBrowser} from './browser.mjs';
import {frameReadability} from './gate5-readability.mjs';

const dir=resolve(process.argv[2]||'/tmp/gate5-review'), id='2026-27-gate5-acab-rebuild';
const W=Number(process.env.W||1280),H=Number(process.env.H||720),fps=30,start=Number(process.env.TIME||119/fps);
const src=new URL(`/s/bloomfield/tifos/${id}`,process.env.BASE||'http://127.0.0.1:5173');
src.search=new URLSearchParams({cam:'video',light:'night',ui:'0',t:String(start),...(process.env.POSE?{pose:process.env.POSE}:{})});
const edges=['flares-top','flares-left','flares-right'];
const browser=await launchBrowser();
const errors=[];
const frames=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
function ffmpeg(args) {
  const proc=spawn('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{stdio:['pipe','ignore','inherit']});
  const end=once(proc,'exit').then(([code])=>assert.equal(code,0,'ffmpeg'));
  return {proc,end};
}
async function load(off){
  const p=await browser.newPage();await p.setViewport({width:W,height:H,deviceScaleFactor:1});
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',e=>{if(/(?:GLSL|Shader Error)/i.test(e.text()))errors.push(e.text())});
  await p.evaluateOnNewDocument(()=>{window.reviewMs=0;performance.now=()=>window.reviewMs});
  // Keep the SAME seat allocation and held props in the A/B pair. Only their light/wisps
  // and contributions to the volumetric smoke are removed in the off version.
  await p.setRequestInterception(true);
  p.on('request',async r=>{
    if(off && new URL(r.url()).pathname===`/tifos/${id}/tifo.json`){
      const doc=await (await fetch(r.url())).json();
      for(const e of doc.elements){
        if(edges.includes(e.id)) Object.assign(e.placement,{sizeM:0,light:0});
        if(e.litBy)e.litBy=e.litBy.filter(id=>!edges.includes(id));
      }
      await r.respond({status:200,contentType:'application/json',body:JSON.stringify(doc)});
    }else await r.continue();
  });
  await p.goto(src.href,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__ready && !document.querySelector('#loading')?.checkVisibility({opacityProperty:true}),{timeout:120000});
  // Inspect native scene readiness, not unrelated HMR/telemetry network activity.
  await p.waitForFunction(()=>!!window.stadium?.stage.scene.getObjectByName('tifo-flashes'),{timeout:30000});
  await frames(p);
  const scene=await p.evaluate(edges=>{
    const {camera,scene}=window.stadium.stage;camera.updateMatrixWorld(true);
    const {store,crowd}=window.stadium, flags={};
    for(const f of crowd.fans())if(store.stand[f.seat]==='north'&&f.prop==='flag') flags[f.propColor]=(flags[f.propColor]??0)+1;
    const vec=camera.position.clone();
    const cue=scene.getObjectByName('tifo-flashes');
    const heldIds=scene.getObjectByName('handheld-supporter-props').children.map(m=>m.name.slice('in-hand-'.length));
    return {eye:camera.position.toArray(),forward:camera.getWorldDirection(vec).toArray(),fov:camera.fov,flags,
      sourceFrame:cue?.material.uniforms.uTracked?.value===true,
      carriers:Object.fromEntries(heldIds.map(id=>{
        const mesh=scene.getObjectByName(`in-hand-${id}`),roster=crowd.fans();
        return [id,{assigned:mesh?.userData.seats?.length??0,raised:mesh?.count??0,
          posed:(mesh?.userData.seats??[]).slice(0,mesh?.count??0).filter(s=>roster[s]?.pose==='fist'&&roster[s]?.motion==='hold'&&roster[s]?.prop==='none').length}];
      })),
      tracks:Object.fromEntries([...edges,'flashes'].map(id=>{
        const mesh=scene.getObjectByName(`tifo-${id}`),off=mesh?.geometry.attributes.aOffset;
        const points=[];for(let i=0;off&&i<off.count;i++){
          vec.fromBufferAttribute(off,i).applyMatrix4(mesh.matrixWorld).project(camera);
          points.push([(1+vec.x)*innerWidth/2,(1-vec.y)*innerHeight/2]);
        }return [id,points];
      }))};
  },edges);
  return {p,scene};
}
await mkdir(dir,{recursive:true});
try {
  const capture=async (off)=>{
    const {p,scene}=await load(off);const b=await p.screenshot({path:join(dir,off?'edge-off.png':'edge-on.png')});
    return {p,scene,b};
  };
  const off=await capture(true);await off.p.close();
  const on=await capture(false);
  for(const k of ['eye','forward'])assert.ok(on.scene[k].every((v,i)=>Math.abs(v-off.scene[k][i])<1e-8),`Different ${k}`);
  if(!process.env.POSE){
    const url=new URL(`/tifos/${id}/`,src);
    const spec=await (await fetch(new URL('tifo.json',url))).json();
    const {solution}=await (await fetch(new URL(spec.analysis.poses[0],url))).json();
    // The live bounds lift the pivot and eye together to clear the stands (including
    // on the pre-cleanup build). Reconstruct the unbounded pivot on the marked ray.
    const bounded=await on.p.evaluate(({position,forward})=>{
      const {stage,cameraBounds}=window.stadium;
      const eye=stage.camera.position.clone().fromArray(position);
      const distance=stage.controls.target.distanceTo(stage.camera.position);
      const pivot=eye.clone().addScaledVector(eye.clone().fromArray(forward).normalize(),distance);
      cameraBounds.constrain(eye,pivot);
      return eye.toArray();
    },solution);
    for(const [values,expected] of [[on.scene.eye,bounded],[on.scene.forward,solution.forward],[[on.scene.fov],[solution.vfovDeg]]])
      assert.ok(values.every((v,i)=>Math.abs(v-expected[i])<1e-4),`Camera: got ${values}, expected ${expected}`);
  }
  const c=createCanvas(W,H),ctx=c.getContext('2d');
  const pixels=async b=>{ctx.drawImage(await loadImage(b),0,0);return ctx.getImageData(0,0,W,H).data};
  const a=await pixels(off.b),b=await pixels(on.b);
  const pack=createCanvas(W,2*(H+28)),g=pack.getContext('2d');
  for(const [j,obj] of [off,on].entries()){
    const y=j*(H+28);g.fillStyle='#191920';g.fillRect(0,y,W,28);g.fillStyle='#fff';g.font='17px sans-serif';
    g.fillText(`${j?'Edge ON':'Edge OFF'}  ·  Gate 4–5  ·  ${start.toFixed(1)} s  ·  identical stadium lights and camera`,12,y+20);
    g.drawImage(await loadImage(obj.b),0,y+28);
  }
  await writeFile(join(dir,'off-on.jpg'),pack.toBuffer('image/jpeg',90));
  const results={};
  for(const name of edges){
    let visible=0,lit=0;const points=on.scene.tracks[name];
    for (const [px,py] of points){
      const x=Math.round(px),y=Math.round(py);if(x<4||x>=W-4||y<4||y>=H-4)continue;visible++;
      let found=false;for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
        const k=4*((y+dy)*W+x+dx);
        const l=(d)=>(d[k]*.2126+d[k+1]*.7152+d[k+2]*.0722);
        if(l(b)>155 && l(b)-l(a)>40)found=true;
      }if(found)lit++;
    }
    results[name]={inView:visible,brightNewCore:lit};
  }
  const wide=!process.env.POSE&&Math.abs(W/H-16/9)<.02;
  const readability=wide?await frameReadability(on.b,off.b):null;
  const report={time:start,camera:{eye:on.scene.eye,forward:on.scene.forward,fov:on.scene.fov},sourceFrame:on.scene.sourceFrame,flags:on.scene.flags,carriers:on.scene.carriers,results,readability};
  await writeFile(join(dir,'measurements.json'),JSON.stringify(report,null,2));console.log(report);
  if(process.env.VERIFY==='1'){
    assert.equal(on.scene.sourceFrame,start>=0&&start<16,'Unexpected measured/procedural flash mode');
    const url=new URL(`/tifos/${id}/`,src),spec=await(await fetch(new URL('tifo.json',url))).json();
    const field=spec.elements.find(e=>e.kind==='handFlags'),map=await(await fetch(new URL(field.seatMap,url))).json();
    if(start>=(field.from??0)&&start<(field.to??Infinity))for(const id of field.colors)assert.equal(on.scene.flags[map.palette[id]],Object.values(map.seats).filter(v=>v===id).length,`native ${id} flag count`);
    assert.deepEqual(on.scene.carriers,off.scene.carriers,'switching the light off must not move any actors');
    for(const [k,v] of Object.entries(on.scene.carriers)){assert.ok(v.assigned>0,k);assert.equal(v.posed,v.raised,`${k}: each active source needs a person`);}
    // At frame one the frame is partly active. By three seconds all three
    // runs must read; no row follows the rail.
    if(start<60&&!process.env.POSE) assert.ok(results['flares-top'].brightNewCore>=3,'no visibly lit group along the crown');
    if(wide && start>=0 && start<0.7){
      for(const side of ['left','right'])assert.ok(results[`flares-${side}`].brightNewCore>0,`opening ${side} edge is dark`);
    }
    if(readability && start>=3 && start<=4){
      for(const [side,v] of Object.entries(readability.edges)){
        assert.ok(v.coverage>=.70 && v.longestGap<=.20,`the ${side} edge disappears at thumbnail size: ${JSON.stringify(v)}`);
      }
      assert.ok(readability.brightenedInterior<.30,'spill washed out the flags between the edges');
    }
  }
  if(process.env.CLIP==='1'||process.env.PULSES==='1'){
    const {p}=on;const n=process.env.CLIP==='1'?4*fps:24;
    const msStep=process.env.CLIP==='1'?1000/fps:1000/6;
    const counts=[],areas=[],additional=[];
    await p.$eval('#tifo-play',el=>el.click());
    const encoder=process.env.CLIP==='1'?ffmpeg(['-f','image2pipe','-framerate',String(fps),'-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',join(dir,'replay.mp4')]):null;
    for(let i=0;i<n;i++){
      await p.evaluate(ms=>{window.reviewMs=ms;},i*msStep);await frames(p);
      const time=await p.evaluate(()=>window.stadium.stage.scene.getObjectByName('tifo-flashes').material.uniforms.uShow.value);
      assert.ok(Math.abs(start+i*msStep/1000-time)<.003,`expected replay at ${start+i*msStep/1000}; was ${time}`);
      if(i%5===0||!encoder){
        // Differential count of *only* visible strobe cores; dense white flags,
        // stadium floodlights, smoke and steady edge dots cancel out.
        const probe=await p.evaluate(()=>{
          const {scene,renderer,composer}=window.stadium.stage, m=scene.getObjectByName('tifo-flashes'),extra=scene.getObjectByName('tifo-flashes-interior-estimated');
          const c=window.probeCanvas??=document.createElement('canvas'),s=renderer.domElement;
          if(c.width!==s.width||c.height!==s.height){c.width=s.width;c.height=s.height;}
          const ctx=c.getContext('2d',{willReadFrequently:true}),read=()=>{ctx.drawImage(s,0,0);return ctx.getImageData(0,0,c.width,c.height).data};
          composer.render();const on=read();let off,measured;
          try{extra.visible=false;composer.render();measured=read();m.visible=false;composer.render();off=read();}
          finally{extra.visible=m.visible=true;composer.render();}
          const w=c.width,h=c.height;
          function cores(base,center){
          const mask=new Uint8Array(w*h),sizes=[];
          for(let j=0;j<mask.length;j++){const k=j*4,l=d=>(d[k]+2*d[k+1]+d[k+2])/4;
            if(center&&(j%w<w*.19||j%w>w*.87||j/w<h*.37||j/w>h*.59)) continue;
            mask[j]=Number(l(on)>165 && l(on)-l(base)>45);}
          for(let j=0;j<mask.length;j++)if(mask[j]){
            const stack=[j];mask[j]=0;let area=0;
            while(stack.length){const p=stack.pop();area++;for(const d of [-w-1,-w,-w+1,-1,1,w-1,w,w+1])if(mask[p+d]){mask[p+d]=0;stack.push(p+d);}}
            if(area>=2)sizes.push(area);
          }return sizes;}
          return {all:cores(off,false),extra:cores(measured,true).length};
        });counts.push(probe.all.length);areas.push(...probe.all);additional.push(probe.extra);
      }
      if(encoder&&!encoder.proc.stdin.write(await p.screenshot({type:'png'})))await once(encoder.proc.stdin,'drain');
    }
    if(encoder){encoder.proc.stdin.end();await encoder.end;}
    const area=areas.sort((a,b)=>a-b)[Math.floor(areas.length/2)]??0;
    const stats={frames:counts.length,visibleFlashCoresMean:counts.reduce((s,n)=>s+n,0)/counts.length,
      extraCenterCoresMean:additional.reduce((s,n)=>s+n,0)/additional.length,
      medianCoreAreaPx2:area,medianEquivalentDiameterPx:2*Math.sqrt(area/Math.PI),viewport:[W,H]};
    console.log(stats);await writeFile(join(dir,'flash-stats.json'),JSON.stringify(stats,null,2));
    if(process.env.VERIFY==='1'&&wide&&start>=3&&start<=12)
      assert.ok(stats.extraCenterCoresMean>=8,'estimated choreography did not visibly fill the center on playback');
    if(encoder&&process.env.SOURCE){
      const args=['-ss',String(start),'-t','4','-i',process.env.SOURCE,'-i',join(dir,'replay.mp4'),
        '-filter_complex','[0:v]fps=30,scale=768:432,setsar=1[l];[1:v]scale=768:432,setsar=1[r];[l][r]hstack=inputs=2[v]',
        '-map','[v]','-an','-c:v','libx264','-pix_fmt','yuv420p','-crf','17','-movflags','+faststart',join(dir,'reference-left-simulator-right.mp4')];
      await ffmpeg(args).end;
    }
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
