import {createCanvas, loadImage} from '@napi-rs/canvas';

// Landmarks in the locked 1024 × 576 review view, not positions read from live
// emitters. A misplaced line must fail even when each hand is individually bright.
// The aisle-side seats are just inside the concrete bend on the right.
const paths = {
  top: [[28,198],[114,215],[285,223],[552,225],[815,225],[980,219]],
  left: [[28,201],[71,260],[112,309],[153,344]],
  right: [[977,218],[996,261],[979,293],[950,336]],
};
const W=512,H=288;
async function thumbnail(bytes) {
  const c=createCanvas(W,H), ctx=c.getContext('2d');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  ctx.drawImage(await loadImage(bytes),0,0,W,H);
  return ctx.getImageData(0,0,W,H).data;
}
const luma=(pixels,k)=>.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2];
export async function frameReadability(onImage,offImage) {
  const [on,off]=await Promise.all([thumbnail(onImage),thumbnail(offImage)]);
  const edges={};
  for (const [name,points] of Object.entries(paths)){
    const length=[0];
    for(let i=1;i<points.length;i++)length.push(length[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
    let hits=0,gap=0,longestGap=0;
    for(let j=0;j<64;j++){
      const d=(j+.5)/64*length.at(-1), i=length.findIndex(s=>s>d);
      const [x,y]=points[i-1], dx=points[i][0]-x, dy=points[i][1]-y,len=length[i]-length[i-1];
      const t=(d-length[i-1])/len;
      // Short cross-section normal to the line, ±6 thumbnail pixels. Require
      // two neighbouring bright pixels AND a change vs the identical unlit cast:
      // a white flag, scoreboard, wall or a single sparkling pixel can't pass.
      let prev=false,visible=false;
      for(let n=-6;n<=6;n++){
        const px=Math.round((x+t*dx)/2-n*dy/len),py=Math.round((y+t*dy)/2+n*dx/len);
        const k=4*(py*W+px),lit=luma(on,k)>=130 && luma(on,k)-luma(off,k)>=25;
        if(lit&&prev)visible=true;
        prev=lit;
      }
      if(visible){hits++;gap=0;}else{gap++;longestGap=Math.max(longestGap,gap);}
    }
    edges[name]={coverage:hits/64,longestGap:longestGap/64};
  }
  // Avoid passing by flooding the entire terrace with orange light. This
  // interior region, between banner tops and crown, is predominantly flags.
  let affected=0,count=0;
  for(let y=125;y<147;y++)for(let x=127;x<436;x++){
    const k=4*(y*W+x);affected+=Number(luma(on,k)-luma(off,k)>45);count++;
  }
  return {thumbnailWidth:W,edges,brightenedInterior:affected/count};
}
