import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import puppeteer from 'puppeteer-core';
import {createServer} from 'vite';

/** Real renderer and project assets; separate browser/server per regression. */
export async function withCrowdFixture(run) {
  const root=fileURLToPath(new URL('../..',import.meta.url));
  const cacheDir=await mkdtemp(join(tmpdir(),'native-crowd-vite-'));
  const server=await createServer({root,configFile:false,cacheDir,logLevel:'error',server:{host:'127.0.0.1',port:0},
    optimizeDeps:{include:['three','three/addons/loaders/GLTFLoader.js','three/addons/utils/BufferGeometryUtils.js']},
    plugins:[{name:'native-crowd-fixture',configureServer(s){
      s.middlewares.use('/pose-fixture',(_,res)=>{
        res.setHeader('Content-Type','text/html');res.end('<link rel="icon" href="data:,"><body style="margin:0"><script type="module" src="/native-crowd-fixture.js"></script>');
      });
    },resolveId(id){if(id==='/native-crowd-fixture.js')return id;},
    load(id){if(id==='/native-crowd-fixture.js')return `
      import * as T from 'three';
      import {buildCrowd,DETAILED_BUDGET} from '/src/crowd/layer.ts';
      window.fixture={T,buildCrowd,DETAILED_BUDGET};`;}}]});
  let browser;
  try {
    await server.listen();
    browser=await puppeteer.launch({executablePath:process.env.CHROME??'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless:true,args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=metal']});
    const page=await browser.newPage(),errors=[],fetched=new Set();
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',msg=>{if(msg.type()==='error'|| /unavailable; keeping/.test(msg.text())){
      errors.push(msg.text());console.error(msg.text());
    }});
    page.on('request',req=>{
      const path=new URL(req.url()).pathname;
      if(path.endsWith('.rigpack')||path.endsWith('.glb'))fetched.add(path);
    });
    await page.goto(server.resolvedUrls.local[0]+'pose-fixture');
    await page.waitForFunction(()=>window.fixture);
    await run(page,fetched,errors);
  }finally{
    await browser?.close();await server.close();await rm(cacheDir,{recursive:true,force:true});
  }
}
