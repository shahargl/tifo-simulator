// Offline art step. Feed the original full-resolution UV wraps through the same
// tile layout as the fallback; neither Canvas/Skia nor the source wraps are
// needed by the normal browser path. Vite fingerprints the PNG and descriptor.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {CLUB_OUTFITS,OUTFITS,paintOutfitSheet} from '../src/crowd/outfits.ts';

const root=resolve(import.meta.dirname,'..'), directory=resolve(root,'src/crowd/generated');
const {shirts}=JSON.parse(await readFile(resolve(root,'public/supporter-wear/shirts/manifest.json'),'utf8'));
const ids=new Set([...OUTFITS,...CLUB_OUTFITS].map(o=>o.id));
const garments=await Promise.all(shirts.map(async s=>{
  if(ids.has(s.id)||!/^\/supporter-wear\/shirts\/[\w-]+\.png$/.test(s.texture))throw Error(`Invalid shirt: ${s.id}`);
  ids.add(s.id);
  const image=await loadImage(resolve(root,'public',s.texture.slice(1)));
  return {...s,draw(ctx,w,h){ctx.fillStyle=s.sleeveColor;ctx.fillRect(0,0,w,h);ctx.drawImage(image,0,0,w,h);}};
}));
const outfits=[...OUTFITS,...garments,...CLUB_OUTFITS],canvas=createCanvas(1,1);
const {tiles,sleeves,cols,rows}=paintOutfitSheet(outfits,true,canvas);
const manifest={cols,rows,tiles:Object.fromEntries(tiles),sleeves:[...sleeves],names:Object.fromEntries(outfits.map(o=>[o.id,o.name]))};
await mkdir(directory,{recursive:true});
for(const [name,data] of [['wardrobe.json',Buffer.from(JSON.stringify(manifest)+'\n')],['wardrobe.png',await canvas.encode('png')]]){
  const file=resolve(directory,name),previous=await readFile(file).catch(()=>null);
  if(!previous?.equals(data))await writeFile(file,data);
}
console.log(`Baked ${garments.length} authentic shirts into the shared ${canvas.width}×${canvas.height} wardrobe.`);
