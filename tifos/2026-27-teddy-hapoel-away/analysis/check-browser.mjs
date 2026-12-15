// Start Vite first. BASE, CHROME and OUT (optional screenshot directory) are configurable.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import puppeteer from 'puppeteer-core';
import {tsImport} from 'tsx/esm/api';
const {corner,nose,stairs,tunnel}=await tsImport('../../../src/geometry/teddy-corner.ts',import.meta.url);
const landmarks=[corner(nose(8),(tunnel[0]+tunnel[1])/2,4.8),corner(nose(20),stairs[1],11),
  [-84.16,16.77,-25.14],corner(nose(43)+.8,.36,20.88)];
const id='2026-27-teddy-hapoel-away';
const browser=await puppeteer.launch({
  executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']
});
try {
  const page=await browser.newPage(),errors=[];
  await page.setViewport({width:1152,height:648});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('response',r=>{
    if(!/teddy-.*\.webp$|flag-prints\.png$/.test(r.url()))return;
    if(r.status()===304)return; // second view revalidates the same fixed signs
    const type=r.headers()['content-type'];
    if(!r.ok() || !type?.startsWith('image/')) errors.push(`${r.status()} ${type}: ${r.url()}`);
  });
  page.on('console',m=>{if(/Shader Error|VALIDATE_STATUS/.test(m.text()))errors.push(m.text());});
  const base=process.env.BASE??'http://127.0.0.1:5173';
  const replay=`${base}/s/teddy/tifos/${id}`;
  await page.goto(`${replay}?light=night`);
  await page.waitForFunction(()=>window.__ready);
  assert.deepEqual(await page.$$eval(`#tifos [data-tifo^="${id}"]`,els=>els.map(el=>el.dataset.tifo)),[id]);
  assert.equal(await page.$$eval('.show-part',els=>els.length),2);
  await page.addStyleTag({content:'#loading{display:none!important}'});
  let first;
  for(const phase of ['hats','flags']){
    if(phase==='flags'){
      await page.$eval('#tifo-play',b=>b.click());
      await page.waitForFunction(()=>document.querySelector('.show-part[data-part="1"]').ariaPressed==='true');
      await page.$eval('#tifo-play',b=>b.click());
      assert.equal(await page.$eval('#tifo-play',b=>b.dataset.state),'ready');
    }
    await page.waitForFunction(()=>['tunnel','rear','jerusalem','lower','hundred','middle','right'].every(name=>
      performance.getEntriesByType('resource').some(r=>r.name.endsWith(`/teddy-${name}.webp`) && r.responseEnd>0)));
    if(phase==='flags')await page.waitForFunction(()=>performance.getEntriesByType('resource').some(r=>r.name.endsWith('/design/flag-prints.png') && r.responseEnd>0));
    const state=await page.evaluate(async landmarks=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const {spec,stage,crowd}=window.stadium,cast=crowd.fans().concat(crowd.stairFans().map(s=>s.fan));
      const visible=([x,y,z])=>{
        const ndc=stage.camera.position.clone().set(x,y,z).project(stage.camera);
        return Math.abs(ndc.x)<1 && Math.abs(ndc.y)<1 && Math.abs(ndc.z)<1;
      };
      return {id:spec.id,height:stage.camera.position.y,x:stage.camera.position.x,z:stage.camera.position.z,
        framed:landmarks.every(visible),
        pairs:crowd.group.getObjectByName('crowd-double-poles').count,
        stairs:crowd.stairFans().length,instances:crowd.group.getObjectByName('crowd-bucket-hats').count,
        hats:cast.filter(f=>f.bucketHat).map(f=>f.seat),prints:cast.filter(f=>f.flagPrint).length};
    },landmarks);
    assert.equal(state.id,'teddy');assert.ok(state.height>1 && state.height<22 && Math.abs(state.x)<90 && Math.abs(state.z)<70,`camera must remain inside the bowl, got ${[state.x,state.height,state.z]}`);
    assert.ok(state.framed,'Tunnel, middle sign, upper sheet and rear fascia should be inside the wide frame');
    assert.ok(state.stairs>0);assert.ok(state.hats.length>100);assert.equal(state.instances,state.hats.length);
    assert.equal(state.pairs,state.prints);
    if(phase==='hats'){assert.equal(state.prints,0);first=state.hats;}
    else {assert.ok(state.prints>0);assert.deepEqual(state.hats,first);}
    // Read the clocks actually sent to the crowd shader. Neither chapter
    // should freeze the spectators while waiting for Play or after Pause.
    const clocks=await page.evaluate(async()=>{
      const renderer=window.stadium.stage.renderer,gl=renderer.getContext();
      const program=renderer.info.programs.find(({program})=>gl.getUniformLocation(program,'uPrintTime'))?.program;
      if(!program)throw Error('No active print shader');
      const sample=()=>['uTime','uPrintTime'].map(key=>gl.getUniform(program,gl.getUniformLocation(program,key)));
      const before=sample();
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      return [before,sample()];
    });
    assert.ok(clocks[1][0]>clocks[0][0],`Frozen ${phase} cheering`);
    assert.equal(clocks[0][1],clocks[1][1]);
    assert.ok(phase==='hats'?clocks[0][1]===0:clocks[0][1]>=4.399);
    console.log(`${phase}: ${state.instances} bucket hats, ${state.prints} prints`);
    if(process.env.OUT){
      await mkdir(process.env.OUT,{recursive:true});
      const style=await page.addStyleTag({content:'body > :not(#view){visibility:hidden!important}'});
      await page.screenshot({path:`${process.env.OUT}/teddy-${phase}.png`});
      if(phase==='flags')for(const [name,x,y,z,tx,ty,tz,f] of [
        ['entrances',-29,9.4,-36.8,-66,9,-49,19],
        ['corner',-15,23,-16,-65,9,-48,36],['west',0,18,0,-49,9,-53,46],
        ['overview',0,15,0,-70,9,18,58],['north',0,15,0,70,10,-41,50],
        ['sideline',-33,9,-39,-71,9,-44,39],['away',-39,9,-31,-71,9,-46,46],
        ['bare',-31,21,-20,-67,10,-48,45],
      ]){
        if(name==='bare')await page.evaluate(()=>window.stadium.applyCrowd('none'));
        await page.evaluate(async pose=>{
          window.stadium.setPose(pose);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        },{position:[x,y,z],forward:[tx-x,ty-y,tz-z],up:[0,1,0],vfovDeg:f});
        await page.screenshot({path:`${process.env.OUT}/teddy-${name}.png`});
        if(name==='bare')await page.evaluate(()=>window.stadium.applyCrowd('hapoel-away'));
      }
      await style.evaluate(s=>s.remove());
    }
  }
  await page.$eval('#tifo-reset',b=>b.click());
  await page.waitForFunction(()=>!window.stadium.crowd.group.getObjectByName('crowd-double-poles').count);
  await page.$eval('.show-part[data-part="1"]',b=>b.click());
  await page.waitForFunction(()=>window.stadium.crowd.group.getObjectByName('crowd-double-poles').count>0);
  for(const phase of ['hats','flags']){
    await page.goto(`${replay}__${phase}?light=night`);
    await page.waitForFunction(()=>window.__ready);
    assert.equal(await page.evaluate(()=>window.stadium.crowd.fans().some(f=>f.flagPrint)),phase==='flags');
  }
  assert.deepEqual(errors,[]);
} finally {await browser.close();}
