// Native moving-pixel check, not a count of the authored JSON. With Vite running:
// BASE=http://127.0.0.1:5173 node scripts/check-gate5-interior.mjs
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

const id = 'flashes-interior-estimated';
const url = new URL('/s/bloomfield/tifos/2026-27-gate5-acab-rebuild', process.env.BASE ?? 'http://127.0.0.1:5173');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--enable-gpu','--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', e => { if (/GLSL|Shader Error/i.test(e.text())) errors.push(e.text()); });
  await page.setViewport({width:1024, height:576, deviceScaleFactor:1});
  await page.evaluateOnNewDocument(() => { window.testMs = 0; performance.now = () => window.testMs; });
  const tick = ms => page.evaluate(async ms => {
    window.testMs = ms;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, ms);
  const capture = () => page.evaluate(id => {
    const {stage:{renderer,composer,scene,camera},crowd} = window.stadium;
    const mesh = name => scene.getObjectByName(`tifo-${name}`);
    const extra = mesh(id), measured = mesh('flashes');
    const hands = scene.getObjectByName('in-hand-'+id), roster = crowd.fans();
    const canvas = renderer.domElement, w = canvas.width, h = canvas.height;
    const buf = window.probeCanvas ??= document.createElement('canvas');
    buf.width = w; buf.height = h;
    const ctx = buf.getContext('2d',{willReadFrequently:true});
    const read = () => {
      composer.render();
      ctx.drawImage(canvas,0,0);
      return ctx.getImageData(0,0,w,h).data;
    };
    const both = read();
    let source, base;
    try {
      extra.visible = false; source = read();
      measured.visible = false; base = read();
    } finally { extra.visible = measured.visible = true; }
    // Both differences are taken in the same animation callback. Keep all props,
    // flags, edge effects, smoke, camera and stadium lights identical.
    const v = camera.position.clone();
    const project = (obj, attr, i) => {
      v.fromBufferAttribute(attr,i).applyMatrix4(obj.matrixWorld).project(camera);
      return [(v.x+1)*w/2,(1-v.y)*h/2];
    };
    const active = [];
    for (let i=0; i<hands.count; i++) if (extra.geometry.attributes.aFlashSample.getX(i)) {
      active.push([i,...project(extra,extra.geometry.attributes.aOffset,i)]);
    }
    const edge = ['flares-left','flares-right','flares-top'].flatMap(id => {
      const m = mesh(id), a = m.geometry.attributes.aOffset;
      return Array.from({length:a.count}, (_,i) => [...project(m,a,i),id]);
    });
    const banner = mesh('banners'), cloth = banner.geometry.attributes.position;
    const verts = Array.from({length:cloth.count},(_,i) => project(banner,cloth,i));
    const bx = verts.map(p=>p[0]), by = verts.map(p=>p[1]);
    // An inset rectangle strictly INSIDE the front cloths, not an arbitrary lower-screen ROI.
    const box = [Math.min(...bx)+8,Math.min(...by)+8,Math.max(...bx)-8,Math.max(...by)-8];
    const components = (on,off) => {
      const mask = new Uint8Array(w*h), cores=[];
      let clothPixels=0;
      for (let i=0; i<mask.length; i++) {
        const k=4*i, l=d=>(d[k]+2*d[k+1]+d[k+2])/4;
        if (l(on)<158 || l(on)-l(off)<42) continue;
        mask[i]=1;
        const x=i%w,y=Math.floor(i/w);
        if(x>box[0]&&y>box[1]&&x<box[2]&&y<box[3]) clothPixels++;
      }
      for (let i=0;i<mask.length;i++) if (mask[i]) {
        const stack=[i]; mask[i]=0; let x=0,y=0,n=0;
        while(stack.length) {
          const j=stack.pop(); x+=j%w; y+=Math.floor(j/w); n++;
          for(const d of [-w-1,-w,-w+1,-1,1,w-1,w,w+1]) if(mask[j+d]) {
            stack.push(j+d); mask[j+d]=0;
          }
        }
        if(n>=2) cores.push([x/n,y/n]);
      }
      return {cores,clothPixels};
    };
    const {cores,clothPixels} = components(both,source);
    const seen = new Set(), thirds = new Set();
    for (const [x,y] of cores) {
      let nearest=-1, d=7;
      for(const [i,px,py] of active) {
        const dist=Math.hypot(x-px,y-py);
        if(dist<d){nearest=i;d=dist;}
      }
      if(nearest>=0){seen.add(nearest);thirds.add(Math.floor(x/w*3));}
    }
    return {
      time: extra.material.uniforms.uShow.value, sourceTracked: measured.material.uniforms.uTracked.value,
      posed: hands.userData.seats.filter(s=>roster[s]?.pose==='fist'&&roster[s]?.motion==='hold'&&roster[s]?.prop==='none').length,
      added: cores.length, source: components(source,base).cores.length, seen:[...seen], thirds:thirds.size, clothPixels,
      onEdge: cores.flatMap(([x,y])=>{
        const hit=edge.find(([a,b])=>Math.hypot(a-x,b-y)<5);
        return hit ? [{x,y,edge:hit[2],nearestHand:Math.min(...active.map(([,a,b])=>Math.hypot(a-x,b-y)))}] : [];
      }),
    };
  },id);
  const reveal=[];
  for (const start of [1.8, 3.0, 4.4, 11.8, 37.8, 63.8]) {
    url.search = new URLSearchParams({cam:'video',light:'night',ui:'0',t:String(start)});
    await page.goto(url.href, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(id => window.__ready && window.stadium?.stage.scene.getObjectByName('tifo-'+id), {timeout:120000},id);
    await tick(0);
    await page.$eval('#tifo-play',el=>el.click());
    let previous=[];
    for(let n=1;n<=4;n++) {
      await tick(n*200);
      const {seen,...r} = await capture();
      const fresh = seen.filter(i=>!previous.includes(i)).length;
      console.log({...r,visibleHands:seen.length,newlyVisible:fresh});
      assert.ok(Math.abs(r.time-start-n*.2)<.002,'play clock mismatch');
      assert.equal(r.sourceTracked, r.time<16);
      assert.equal(r.posed,887);
      if(start<=4.4)reveal.push(seen.length);
      if(r.time>=4.45){
        assert.ok(seen.length>=36, 'too few optically distinguishable flashing hands');
        assert.ok(fresh>=10,'bright spots stay put across successive playback samples');
        assert.equal(r.thirds,3,'light fails to cross the interior');
      }
      assert.equal(r.clothPixels,0,'added bright emission over the banners');
      assert.equal(r.onEdge.length,0,'added core in perimeter lighting');
      previous=seen;
    }
    await page.$eval('#tifo-play',el=>el.click());
    await tick(1300);
    assert.deepEqual((await capture()).seen.sort((a,b)=>a-b),previous.sort((a,b)=>a-b),'paused bright hands changed');
  }
  assert.ok(reveal[0]>0 && reveal[0]<.6*Math.min(...reveal.slice(-4)),'center already at full density at its first beat');
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
