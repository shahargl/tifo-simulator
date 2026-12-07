// Real framebuffer regression for the supporters share link. A rig can have
// two shin bones and still look legless behind the front wall or below the crop.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const url=new URL('/s/bloomfield/views/supporters?crowd=hapoel-home&ui=0&t=7',process.env.BASE||'http://127.0.0.1:5173');
const browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-gpu','--ignore-gpu-blocklist',...(process.platform==='darwin'?['--use-angle=metal']:[])]});
try{
  const page=await browser.newPage();await page.setViewport({width:1280,height:800,deviceScaleFactor:1});
  await page.evaluateOnNewDocument(()=>Object.defineProperty(performance,'now',{value:()=>0,configurable:true}));
  await page.goto(url.href);await page.waitForFunction(()=>window.__ready&&window.stadium.crowd.group.children.some(m=>m.visible&&m.count&&m.geometry?.attributes.aWeight));
  await page.waitForNetworkIdle({idleTime:350});
  const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const capture=async()=>{await settle();return page.screenshot({encoding:'base64',type:'png'});};
  const show=await capture();
  for(const [side,bone] of [['left',7],['right',9]]){
    const revert=await page.evaluateHandle(bone=>{
      const saved=[];
      for(const m of window.stadium.crowd.group.children){
        const a=m.geometry?.attributes;
        if(!a?.aRig||!m.visible||!m.count)continue;
        for(let i=0;i<a.aPart.count;i++){
          if(a.aPart.getX(i)!==4 || ![0,1,2,3].some(j=>a.aRig.getComponent(i,j)===bone&&a.aWeight.getComponent(i,j)>.2))continue;
          saved.push([a.aVar,i,a.aVar.getX(i)]);a.aVar.setX(i,255);
        }
        a.aVar.needsUpdate=true;
      }
      return ()=>{for(const [attr,i,old] of saved){attr.setX(i,old);attr.needsUpdate=true;}};
    },bone);
    const hidden=await capture();await revert.evaluate(f=>f());await revert.dispose();
    const {feetPixels,regions}=await page.evaluate(async(a,b)=>{
      const pixels=async encoded=>{
        const im=new Image();im.src='data:image/png;base64,'+encoded;await im.decode();
        const c=document.createElement('canvas');c.width=im.width;c.height=im.height;
        const ctx=c.getContext('2d');ctx.drawImage(im,0,0);return ctx.getImageData(0,0,c.width,c.height).data;
      };
      const [x,y]=await Promise.all([pixels(a),pixels(b)]),bins=new Uint32Array(10);let n=0;
      for(let i=4*1280*400;i<x.length;i+=4){
        if(Math.max(Math.abs(x[i]-y[i]),Math.abs(x[i+1]-y[i+1]),Math.abs(x[i+2]-y[i+2]))>18){
          n++;bins[Math.floor(i/4%1280/128)]++;
        }
      }
      return {feetPixels:n,regions:[...bins].filter(n=>n>40).length};
    },show,hidden);
    console.log(`${side}: ${feetPixels} visible shoe pixels in ${regions}/10 lower-frame columns`);
    assert.ok(feetPixels>300&&regions>=3,`Missing multiple visible ${side} shoes in main stadium preset`);
  }
}finally{await browser.close();}
