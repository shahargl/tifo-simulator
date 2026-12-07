// Isolate the actual viewer from the stadium and modal layout. Run from the repo root:
// node --test src/asset-library/preview-stability.test.mjs
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import puppeteer from 'puppeteer-core';
import {createServer} from 'vite';

const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
test('native preview presents complete frames through resize and asynchronous replacement', {skip: !existsSync(chrome),timeout:45_000}, async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'preview-stability-'));
  t.after(() => rm(cacheDir, {recursive:true, force:true}));
  const panel = (await readFile('index.html', 'utf8')).match(/<section id="asset-model"[^>]*>[\s\S]*?<\/section>/)[0];
  const server = await createServer({configFile:false, cacheDir, logLevel:'error', server:{host:'127.0.0.1', port:0},
    plugins:[{name:'preview-fixture', configureServer(s) {
      s.middlewares.use('/preview-test', (_,res) => {
        res.setHeader('Content-Type','text/html');
        res.end('<style>#asset-stage{width:360px;height:220px}canvas{display:block;width:100%;height:100%}</style>'+panel);
      });
    }}]});
  t.after(() => server.close());
  await server.listen();
  const browser = await puppeteer.launch({executablePath:chrome, pipe:true,
    args:process.platform === 'darwin' ? ['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']
      : ['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]+'preview-test');
  const result = await page.evaluate(async () => {
    const {createAssetViewer} = await import('/src/asset-library/preview.ts');
    const assets = (await (await fetch('/asset-library/catalog.json')).json()).assets;
    const panel = document.querySelector('#asset-model'); panel.hidden=false;
    const host = panel.querySelector('#asset-stage'), viewer = createAssetViewer(panel);
    const canvas = host.querySelector('canvas'), gl = canvas.getContext('webgl2');
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const wait = async n => {while(n--) await nextFrame();};
    // Sample before compositing only. After compositing, a non-preserved default
    // framebuffer is allowed to be empty even while the screen still shows it.
    const copy = document.createElement('canvas'); copy.width=96; copy.height=64;
    const ctx = copy.getContext('2d',{willReadFrequently:true});
    function pixels(){
      ctx.clearRect(0,0,96,64);ctx.drawImage(canvas,0,0,96,64);
      const data=ctx.getImageData(0,0,96,64).data;
      let opaque=0, red=0;
      for(let i=0;i<data.length;i+=4) if(data[i+3]>220){
        opaque++;if(data[i]>data[i+1]*1.6)red++;
      }
      return {opaque,red};
    }
    let draws=0, writes=0;
    const draw = gl.drawElements;
    gl.drawElements=function(...args){draws++;return draw.apply(this,args);};
    new MutationObserver(records=>{writes+=records.length;}).observe(canvas,{attributes:true,attributeFilter:['width','height']});
    async function resize(width){
      // Registered after the viewer observer, in the same pre-paint notification.
      return new Promise(resolve=>{
        const ob=new ResizeObserver(()=>{ob.disconnect();resolve(pixels().opaque);});
        ob.observe(host);host.style.width=`${width}px`;
      });
    }
    const banner = assets.find(a=>a.id==='hapo-hell-2019'), flag=assets.find(a=>a.id==='hapoel-red-athlete-flag');
    const delayed = assets.find(a=>a.id==='one-hundred-percent-anti-maccabi');
    await viewer.show(banner,'0,1.5708,1,0');
    const first=pixels().opaque;
    await wait(3);
    const idleStart=draws, pose=viewer.snapshot();
    await wait(8);
    const idle=draws-idleStart;
    const before=writes;
    for(const width of [360.1,360.2,360.3])await resize(width);
    const unchangedWrites=writes-before;
    const coverage=[];
    for(const width of [400,379,341,360]) coverage.push(await resize(width));
    const stablePose=pose===viewer.snapshot();
    const face=async side=>{panel.querySelector(`[data-move="${side}"]`).click();await nextFrame();return pixels();};
    const front=await face('front'), back=await face('back'), again=await face('front');
    const wind=panel.querySelector('#asset-wind');
    const setWind=n=>{wind.value=String(n);wind.dispatchEvent(new Event('input',{bubbles:true}));};
    setWind(90);
    await nextFrame();const windyStart=draws, windyPrint=pixels();
    await wait(9);const windyDraws=draws-windyStart, windyLater=pixels();
    setWind(0);await wait(2);const still=draws;await wait(4);
    Object.assign(window,{viewer,canvas,flag,delayed,resize,pixels,wait});
    return {gpu,first,idle,unchangedWrites,coverage,stablePose,front,back,again,windyDraws,windyPrint,windyLater,afterWind:draws-still};
  });
  // Hold a real texture request across paints and resizes, then let its stale
  // result arrive after the user has already selected a third item.
  await page.setRequestInterception(true);
  let arrived;
  const held=new Promise(resolve=>{arrived=resolve;});
  page.on('request',r=>r.url().endsWith('?held') ? arrived(r) : r.continue());
  await page.evaluate(()=>{window.pending=viewer.show({...delayed,artwork:delayed.artwork+'?held'},null);});
  const request=await held;
  const switching=await page.evaluate(async()=>{
    const pendingPose=viewer.snapshot(), pendingPixels=await resize(373);
    await viewer.show(flag,'0,1.5708,1,0');
    return {pendingPose,pendingPixels,committed:pixels().opaque};
  });
  await request.continue();
  const current=await page.evaluate(async()=>{await pending;await wait(3);return {id:canvas.dataset.asset,pose:viewer.snapshot()};});
  const element=await page.$('#asset-stage canvas');
  const idleFrame=await element.screenshot();
  await page.evaluate(()=>wait(6));
  assert.deepEqual(await element.screenshot(),idleFrame,'idle composited model changed');
  const failure=await page.evaluate(async()=>{
    await viewer.show({...flag,artwork:undefined},null);
    const failed={id:canvas.dataset.asset??null,pose:viewer.snapshot(),coverage:pixels().opaque,
      retry:!document.querySelector('#asset-preview-retry').hidden};
    await viewer.show(flag,null);
    failed.recovered=canvas.dataset.asset===flag.id && document.querySelector('#asset-preview-retry').hidden && pixels().opaque>100;
    viewer.dispose();
    return failed;
  });
  t.diagnostic(JSON.stringify({result,switching,current}));
  assert.equal(result.idle,0,'still camera must not render continuously');
  assert.ok(result.windyDraws>0 && result.windyPrint.opaque>100 && result.windyLater.opaque>100,'wind animation stopped or disappeared');
  assert.equal(result.afterWind,0,'wind-off must return to rendering on demand');
  assert.ok(result.stablePose,'resize changed the saved orbit or zoom');
  assert.deepEqual(result.front,result.again);
  assert.ok(result.front.red>100 && result.front.red>result.back.red*2 && result.back.opaque>100,'printed front or plain reverse missing');
  assert.equal(result.unchangedWrites,0,'fractional layout jitter reset the same backing buffer');
  assert.ok(result.coverage.every(n=>n>100),'resize cleared the frame before paint');
  assert.ok(result.first>100 && switching.committed>100,'model marked ready before its first draw');
  assert.equal(switching.pendingPose,null,'do not share a previous model’s pose as the new selection');
  assert.ok(switching.pendingPixels>100,'previous presentation vanished before replacement was ready');
  assert.equal(current.id,'hapoel-red-athlete-flag');
  assert.equal(current.pose,'0,1.5708,1,0','late completion replaced the chosen pose');
  assert.deepEqual(failure,{id:null,pose:null,coverage:0,retry:true,recovered:true});
});
