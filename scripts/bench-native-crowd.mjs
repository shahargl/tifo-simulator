#!/usr/bin/env node
// Compare two production build directories using the exact same camera and viewport.
// BENCH_DIR=dist BENCH_OUT=/tmp/result.json node scripts/bench-native-crowd.mjs
import {writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {preview} from 'vite';
import puppeteer from 'puppeteer-core';
const server=await preview({configFile:false,logLevel:'error',build:{outDir:resolve(process.env.BENCH_DIR||'dist')},
  preview:{host:'127.0.0.1',port:0}});
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
const all=[], q=(a,p)=>[...a].sort((a,b)=>a-b)[Math.ceil(a.length*p)-1];
try {
  for(let trial=0;trial<Number(process.env.TRIALS??2);trial++)for(const camera of ['front','aerial']){
    const ctx=await browser.createBrowserContext(),page=await ctx.newPage();await page.setViewport({width:1280,height:800,deviceScaleFactor:1});
    await page.evaluateOnNewDocument(()=>{
      let ready=false;Object.defineProperty(window,'__ready',{get:()=>ready,set:v=>{if(v&&!ready)window.__bootMs=performance.now();ready=v;}});
    });
    const route=camera==='front'?'supporters?pose=58.12,2.52,-4.18,60.86,2.23,-4.87,28&crowd=hapoel-home&ui=0':'aerial?crowd=hapoel-home&ui=0';
    await page.goto(server.resolvedUrls.local[0]+'s/bloomfield/views/'+route,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__ready,{timeout:60000});
    if(camera==='front')await page.waitForFunction(()=>window.stadium.crowd.group.children.some(m=>m.visible&&m.count&&m.geometry?.attributes.aWeight),{timeout:60000});
    await page.waitForNetworkIdle({idleTime:200});
    const run=await page.evaluate(async ({disableScarf,pan})=>{
      const {stage,crowd}=window.stadium,info=stage.renderer.info;
      const scarf=crowd.group.getObjectByName('crowd-neck-scarves');
      if(disableScarf && scarf)scarf.visible=false;
      const next=()=>new Promise(requestAnimationFrame);for(let i=0;i<20;i++)await next();
      const times=[],triangles=[],calls=[];info.autoReset=false;let last=await next();info.reset();
      const {camera:eye,controls}=stage,direction=controls.target.clone().sub(eye.position),up=eye.up.clone().normalize();
      for(let i=0;i<75;i++){
        if(pan)controls.target.copy(direction).applyAxisAngle(up,.22*Math.sin(i*Math.PI/37)).add(eye.position);
        const t=await next();times.push(t-last);last=t;triangles.push(info.render.triangles);calls.push(info.render.calls);info.reset();
      }
      info.autoReset=true;
      return {readyMs:window.__bootMs,times,triangles,calls,roster:crowd.fans().filter(f=>f.present).length};
    },{disableScarf:process.env.NO_SCARVES==='1',pan:process.env.PAN==='1'});
    const row={trial,camera,pan:process.env.PAN==='1',readyMs:Math.round(run.readyMs),p50Ms:+q(run.times,.5).toFixed(1),p95Ms:+q(run.times,.95).toFixed(1),
      meanMs:+(run.times.reduce((s,n)=>s+n,0)/run.times.length).toFixed(1),triangles:q(run.triangles,.5),calls:q(run.calls,.5),fans:run.roster};
    console.log(JSON.stringify(row));all.push(row);await ctx.close();
  }
  if(process.env.BENCH_OUT)await writeFile(process.env.BENCH_OUT,JSON.stringify(all,null,2)+'\n');
} finally {await browser.close();await server.close();}
