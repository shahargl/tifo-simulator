// Same live playback twice, changing only the sustained center flares' smoke.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import puppeteer from 'puppeteer-core';
import {createCanvas,loadImage} from '@napi-rs/canvas';
const dir=process.argv[2]??'/tmp/gate5-smoke';
const base=process.env.BASE??'http://127.0.0.1:4173', id='2026-27-gate5-acab-rebuild';
const times=[5,12,17.9,18.1,24,36,65,86];
const doc=await(await fetch(`${base}/tifos/${id}/tifo.json`)).json();
const flags=doc.elements.find(e=>e.kind==='handFlags');
const map=await(await fetch(`${base}/tifos/${id}/${flags.seatMap}`)).json();
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
await mkdir(dir,{recursive:true});
try {
  const W=1024,H=576,c=createCanvas(W,H),ctx=c.getContext('2d'),samples=new Map();
  for(const on of [false,true]){
    const p=await browser.newPage();await p.setViewport({width:W,height:H,deviceScaleFactor:1});
    const errors=[];p.on('pageerror',e=>errors.push(String(e)));
    await p.evaluateOnNewDocument(()=>{window.ms=0;performance.now=()=>window.ms;});
    if(!on){await p.setRequestInterception(true);p.on('request',r=>{
      if(new URL(r.url()).pathname!==`/tifos/${id}/tifo.json`)return r.continue();
      const copy=structuredClone(doc);copy.elements.find(e=>e.id==='smoke-field').density=0;
      return r.respond({status:200,contentType:'application/json',body:JSON.stringify(copy)});
    });}
    await p.goto(`${base}/s/bloomfield/tifos/${id}?cam=video&light=night&t=5&ui=0`,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.__ready&&window.stadium?.stage.scene.getObjectByName('tifo-flashes')&&!document.querySelector('#loading')?.checkVisibility({opacityProperty:true}),{timeout:120000});
    await p.$eval('#tifo-play',el=>el.click());
    for(const t of times){
      await p.evaluate(async ms=>{
        while(window.ms<ms){window.ms=Math.min(ms,window.ms+250);await new Promise(r=>requestAnimationFrame(r));}
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      },(t-5)*1000);
      const state=await p.evaluate(()=>{
        const {stage,store,crowd}=window.stadium;
        return {t:stage.scene.getObjectByName('tifo-flashes').material.uniforms.uShow.value,
          flags:crowd.fans().filter(f=>store.stand[f.seat]==='north'&&f.prop==='flag').length};
      });
      assert.ok(Math.abs(state.t-t)<.01,`clock ${state.t} vs ${t}`);assert.equal(state.flags,Object.keys(map.seats).length);
      const b=await p.screenshot({path:join(dir,`${t}-${on?'on':'off'}.png`)});
      ctx.drawImage(await loadImage(b),0,0);
      const d=ctx.getImageData(240,202,560,125).data;
      if(!on)samples.set(t,d);
      else{
        const off=samples.get(t);let changed=0;
        for(let i=0;i<d.length;i+=4)if(Math.max(...[0,1,2].map(k=>Math.abs(d[i+k]-off[i+k])))>=12)changed++;
        const fraction=changed/(d.length/4);console.log({t,flags:state.flags,centerFractionChanged:fraction});
        if(t===5||t===86)assert.ok(fraction<.02);
        if([24,36,65].includes(t))assert.ok(fraction>.16,'missing visible smoke from the center hands');
      }
    }
    assert.deepEqual(errors,[]);await p.close();
  }
  const sheet=createCanvas(W,2*(H+30)),g=sheet.getContext('2d');
  for(const [i,mode] of ['off','on'].entries()){
    const y=i*(H+30);g.fillStyle='#17171c';g.fillRect(0,y,W,30);g.fillStyle='white';g.font='17px sans-serif';
    g.fillText(`65 seconds · Center flare smoke ${mode} · Same camera and flag holders`,14,y+21);
    g.drawImage(await loadImage(join(dir,`65-${mode}.png`)),0,y+30);
  }
  await writeFile(join(dir,'center-smoke.jpg'),sheet.toBuffer('image/jpeg',90));
}finally{await browser.close();}
