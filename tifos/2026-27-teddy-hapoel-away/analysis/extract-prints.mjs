// node analysis/extract-prints.mjs <third supplied 768×1024 still>
// Extract INK, not a photograph of folded cloth, background fans or television overlays.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
const image=await loadImage(process.argv[2]);
if(image.width!==768 || image.height!==1024)throw Error('Expected the original uncropped flag still');
const src=createCanvas(768,1024).getContext('2d');src.drawImage(image,0,0);
const pixels=src.getImageData(0,0,768,1024).data;
// Top left, top right, bottom right, bottom left inside each individual flag.
const patches=[[[446,534],[505,532],[507,593],[447,590]],
               [[461,622],[552,621],[550,683],[462,681]]];
const W=256,H=192, canvas=createCanvas(W*2,H), ctx=canvas.getContext('2d');
const out=ctx.createImageData(W*2,H);
const clamp=n=>Math.max(0,Math.min(1,n));
function ink(x,y,panel){
  const i=4*(y*768+x), [r,g,b]=pixels.subarray(i,i+3);
  // The TV pushes whites toward violet. Green/red separates its pale print
  // from bright red folds better than luminance, even in the dark crest text.
  return panel ? clamp((g/Math.max(1,r)-.30)/.44)*clamp((b-40)/55)
    : clamp((g-24)/45)*clamp((b-44)/42);
}
for(const [panel,[tl,tr,br,bl]] of patches.entries())for(let j=0;j<H;j++)for(let i=0;i<W;i++){
  const u=(i/W-.05)/.90,v=(j/H-.035)/.93;
  const point=k=>(1-v)*((1-u)*tl[k]+u*tr[k])+v*((1-u)*bl[k]+u*br[k]);
  const X=point(0),Y=point(1),x=Math.floor(X),y=Math.floor(Y),a=X-x,b=Y-y;
  const k=u<0||u>1||v<0||v>1 ? 0 :
    (1-b)*((1-a)*ink(x,y,panel)+a*ink(x+1,y,panel))+b*((1-a)*ink(x,y+1,panel)+a*ink(x+1,y+1,panel));
  out.data.set([207+(248-207)*k,20+(245-20)*k,48+(239-48)*k,255],4*(j*2*W+panel*W+i));
}
ctx.putImageData(out,0,0);
writeFileSync(new URL('../design/flag-prints.png',import.meta.url),canvas.toBuffer('image/png'));
