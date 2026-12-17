import { zoneMatches } from '../crowd/generate';
import type { Fan } from '../crowd/types';
import { hash01, seatId, type SeatStore } from '../geometry/seatplan';
import { isAllowedTextureUrl } from './primitives/asset-policy';
import type { TifoElement } from './types';

const clamp=(v:number)=>Math.max(0,Math.min(1,v));
function blend(a:number,b:number,t:number) {
  const f=clamp(t);
  return a+(b-a)*f*f*(3-2*f);
}

/** Smooth, signed local variation. Adjacent rows share a tendency, never a decision. */
function pocket(x:number,y:number,seed:number) {
  const i=Math.floor(x),j=Math.floor(y);
  const row=(r:number)=>blend(hash01(`${i}:${r}`,seed),hash01(`${i+1}:${r}`,seed),x-i);
  return 2*blend(row(j),row(j+1),y-j)-1;
}

function density(bands:NonNullable<TifoElement['handPrint']>['bands'],x:number,y:number) {
  if(!bands?.length)return 1;
  let i=1;
  while(i<bands.length && bands[i][0]<y)i++;
  const a=bands[i-1],b=bands[i];
  const across=([,left,centre,right]:typeof a)=>x<.5
    ? blend(left,centre,x*2) : blend(centre,right,2*x-1);
  return b ? blend(across(a),across(b),(y-a[0])/(b[0]-a[0])) : across(a);
}

/** Separate draws keyed to the ticket: switching views puts a print in a hand,
 * never reassigns that person's hat, clothing, or seat. */
export function dressCast(store:SeatStore, dress:NonNullable<TifoElement['dress']>,
  print:TifoElement['handPrint'], dir:string, fans:readonly Fan[]) {
  const zone={match:dress.area};
  const total=dress.shirts.reduce((n,s)=>n+s.weight,0);
  const dark=dress.shirts.reduce((n,s)=>n+(s.dark?s.weight:0),0);
  const z=dress.terraceZ;
  // Normalize over actual ticket positions, not occupied seats or numbered rows.
  let front=Infinity,back=-Infinity;
  const rows=new Map<string,number[]>();
  if(z)for(let i=0;i<store.count;i++){
    if(!zoneMatches(zone,store,i))continue;
    const y=store.position[i*3+1];
    front=Math.min(front,y);back=Math.max(back,y);
    const row=`${store.section[i]}:${store.row[i]}`;
    if(!rows.has(row))rows.set(row,[]);
    rows.get(row)!.push(i);
  }
  // Reserve the physical span of both poles. Near the west tangent two
  // adjacent seats differ almost entirely in X, not Z.
  const clearance=1.30;
  const holders=new Set<number>();
  if(z && print)for(const row of rows.values()){
    row.sort((a,b)=>store.position[b*3+2]-store.position[a*3+2] || store.position[a*3]-store.position[b*3]);
    let last:number|undefined;
    for(const i of row){
      const pos=store.position[i*3+2];
      if(last!==undefined && Math.hypot(store.position[last*3]-store.position[i*3],store.position[last*3+2]-pos)<clearance)continue;
      const x=(pos-z[0])/(z[1]-z[0]);
      const y=(store.position[i*3+1]-front)/Math.max(.01,back-front);
      const share=print.share*density(print.bands,x,y+.09*pocket(x*6,y*5,73))
        *(1+.65*pocket(x*9,y*8,74));
      // Each success excludes the next two tickets. Adjust the draw on
      // eligible tickets so dense sections keep the requested coverage.
      if(hash01(seatId(store,i),32103)<Math.min(.91,share/Math.max(.01,1-2*share))){
        if(fans[i].present)holders.add(i);
        last=i;
      }
    }
  }
  // Random placement can leave a whole pocket bare. Only fill uncovered
  // occupied tickets; a radius at least as large as the pole span preserves
  // clearance. Work once per roster, in 3D so the west turn counts too.
  if(print?.fillRadiusM && z){
    const r2=Math.max(clearance,print.fillRadiusM)**2;
    const p=store.position;
    for(const row of rows.values())for(const i of row){
      if(!fans[i].present || holders.has(i))continue;
      let covered=false;
      for(const j of holders){
        const dy=p[i*3+1]-p[j*3+1];
        if(dy*dy>r2)continue;
        const dx=p[i*3]-p[j*3],dz=p[i*3+2]-p[j*3+2];
        if(dx*dx+dy*dy+dz*dz<=r2){covered=true;break;}
      }
      if(!covered)holders.add(i);
    }
  }
  return (fan:Fan, showPrint=true):Fan=>{
    if((!fan.present && !dress.fill) || !zoneMatches(zone,store,fan.seat))return fan;
    const key=seatId(store,fan.seat);
    const x=z ? (store.position[fan.seat*3+2]-z[0])/(z[1]-z[0]) : 0;
    const y=z ? (store.position[fan.seat*3+1]-front)/Math.max(.01,back-front) : 0;
    // Groups of friends in dark jackets are commoner down by the rail.
    // Change their odds without changing the mix within either wardrobe.
    const low=z ? blend(1,0,y/.53) : 0;
    const odds=z ? Math.exp(-.6+1.38*low+1.9*pocket(x*12,y*9,71)) : 1;
    let draw=hash01(key,32101)*(total+dark*(odds-1));
    const shirt=dress.shirts.find(s=>(draw-=s.weight*(s.dark?odds:1))<0) ?? dress.shirts[dress.shirts.length-1];
    const hatBias=z ? .21*pocket(x*11,y*10,72)-.07*low-(shirt.dark?.13:0) : 0;
    const bucket=hash01(key,32102)<dress.bucket.share+hatBias;
    const dressed:Fan={...fan,present:true,stance:'stand',outfit:shirt.outfit,glossyShirt:!!shirt.glossy,
      hat:bucket?dress.bucket.color:null,bucketHat:bucket,beanie:undefined,neckScarf:undefined,looseStance:!!z};
    if(!print || !showPrint)return dressed;
    if(z ? !holders.has(fan.seat) : hash01(key,32103)>=print.share)return dressed;
    const crest=z ? .5+.47*pocket(x*7,y*6,75) : .5;
    // Match the red ground of extract-prints.mjs so the edge of the
    // rectangular atlas crop is invisible within the unprinted border.
    const sheet =
      print.sheet.startsWith('/') || print.sheet.startsWith('https://') || print.sheet.startsWith('blob:')
        ? (isAllowedTextureUrl(print.sheet, { allowBlob: !dir }) ? print.sheet : '')
        : `${dir}/${print.sheet}`;
    if (!sheet) return dressed;
    return {...dressed,pose:'flag',motion:'doublePole',prop:'flag',propColor:'#cf1430',srgbFlag:true,
      flagPrint:{sheet,panel:hash01(key,32104)<crest ? 0 : 1,raise:print.raise}};
  };
}
