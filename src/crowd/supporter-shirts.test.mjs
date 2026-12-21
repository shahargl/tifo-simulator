import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {createCanvas, loadImage} from '@napi-rs/canvas';
import {isSupporterShirt, loadSupporterShirts} from './supporter-shirts.ts';
import {buildSeatStore} from '../geometry/seatplan.ts';
import {buildFanGeometry, PART} from './body.ts';
import {generateCrowd,inBlocks} from './generate.ts';

const read = p => JSON.parse(readFileSync(new URL(p,import.meta.url)));
const catalog = read('../../public/supporter-wear/shirts/manifest.json').shirts;
const names = catalog.map(s => s.id);
const plain = new Set(['red-tee', 'white-tee', 'black-tee', 'casual-jacket', 'red-hoodie', 'yellow-tee', 'green-tee', 'blue-tee']);

test('all photographed kits keep their own torso when foreground actors are selected',()=>{
  assert.deepEqual(names.slice(0,3),['uh-against-the-scum-red','uh-ten-years-black','uh-red-army-star']);
  assert.ok(names.includes('club-fc-home-2021-22') && names.includes('uh-shop-ultras-99-striped'));
  assert.equal(new Set(names).size,names.length);
  assert.ok(names.every(isSupporterShirt));
  assert.ok([...plain,'hapoel-home','ultras-tee','unknown-kit','__proto__'].every(id=>!isSupporterShirt(id)));
});

test('packed prints retain their photographed side, scale and placement',async()=>{
  const layout=read('./generated/wardrobe.json');
  const sheet=await loadImage(readFileSync(new URL('./generated/wardrobe.png',import.meta.url)));
  const w=sheet.width/layout.cols,h=sheet.height/layout.rows,ctx=createCanvas(w,h).getContext('2d');
  function print(id){
    const tile=layout.tiles[id].first;
    ctx.drawImage(sheet,(tile%layout.cols)*w,Math.floor(tile/layout.cols)*h,w,h,0,0,w,h);
    const rgb=ctx.getImageData(0,0,w,h).data;
    const base=Buffer.from(catalog.find(s=>s.id===id).sleeveColor.slice(1),'hex');
    const front=[],back=[];
    // Exclude the knit collar and hem. The centre half of the wrap is the
    // chest; the other two quarters meet at the centre of the back.
    for(let y=Math.ceil(.10*h);y<.88*h;y++)for(let x=0;x<w;x++){
      const i=4*(w*y+x);
      if(base.some((c,j)=>Math.abs(rgb[i+j]-c)>45))(x>=w/4&&x<3*w/4?front:back).push(x/w);
    }
    return {front,back};
  }
  const graffiti=print('uh-shop-graffiti-red');
  assert.ok(graffiti.front.length>0 && graffiti.front.every(u=>u>.55 && u<.66),'small left-chest badge');
  assert.ok(graffiti.back.length>5*graffiti.front.length,'the large wordmark belongs on the reverse');
  const portrait=print('uh-archive-2006-2007-che-red');
  assert.ok(portrait.front.length>500 && portrait.front.some(u=>u<.48) && portrait.front.some(u=>u>.52));
  assert.equal(portrait.back.length,0,'no photographed reverse');
});

test('a missing garment falls back independently; plain fabric is drawn before any artwork',async t=>{
  const rows=names.map((id,i)=>({id,name:id,texture:`/supporter-wear/shirts/${i}.png`,sleeveColor:'#880022'}));
  t.mock.method(globalThis,'fetch',async()=>Response.json({version:1,shirts:rows}));
  const orig=Object.getOwnPropertyDescriptor(globalThis,'Image');
  Object.defineProperty(globalThis,'Image',{configurable:true,value:class {
    async decode(){if(this.src.endsWith('/1.png')) throw Error('missing');}
  }});
  t.after(()=>{if(orig)Object.defineProperty(globalThis,'Image',orig);else delete globalThis.Image;});
  t.mock.method(console,'warn',()=>{});
  const shirts=await loadSupporterShirts();
  for(const [i,s] of shirts.entries()){
    const calls=[];
    const ctx={fillRect(){calls.push('fabric');},drawImage(img){calls.push(img.src);}};
    s.draw(ctx,256,256,0);
    assert.equal(s.id,names[i]);
    assert.equal(ctx.fillStyle,rows[i].sleeveColor);
    assert.deepEqual(calls,i===1?['fabric']:['fabric',rows[i].texture]);
  }
});

test('a missing manifest preserves every outfit slot and its actual sleeve colour',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:404}));
  t.mock.method(console,'warn',()=>{});
  const shirts=await loadSupporterShirts();
  assert.deepEqual(shirts.map(s=>s.id),names);
  assert.deepEqual(shirts.map(s=>s.sleeveColor),catalog.map(s=>s.sleeveColor));
});

test('a cached three-shirt manifest does not substitute the first kit for new IDs',async t=>{
  const cached=catalog.slice(0,3);
  t.mock.method(globalThis,'fetch',async()=>Response.json({version:1,shirts:cached}));
  const orig=Object.getOwnPropertyDescriptor(globalThis,'Image');
  Object.defineProperty(globalThis,'Image',{configurable:true,value:class {async decode(){}}});
  t.after(()=>{if(orig)Object.defineProperty(globalThis,'Image',orig);else delete globalThis.Image;});
  const shirts=await loadSupporterShirts();
  assert.deepEqual(shirts.map(s=>s.id),names);
  const draws=[];
  shirts.forEach(shirt=>shirt.draw({fillRect(){},drawImage(img){draws.push(img.src);}},256,256,0));
  assert.deepEqual(draws,cached.map(s=>s.texture));
  assert.deepEqual(shirts.map(s=>s.sleeveColor),catalog.map(s=>s.sleeveColor));
});

test('deterministic home match assignment follows stand rules rather than redressing the whole stadium',()=>{
  const path='../../stadiums/bloomfield/';
  const store=buildSeatStore(read(path+'stadium.json'),read(path+'derived/seatplan.json'));
  const profile=read(path+'crowds/hapoel-home.json'), fans=generateCrowd(store,profile);
  const ids=new Set(names.filter(id=>!id.startsWith('ga-')));
  const allIds=new Set(names);
  // Check configured possibilities too: a rare made-up design might not be sampled by seed 1.
  const away=profile.away, awayOutfits=[away.outfits,...Object.values(away.clubs).map(c=>c.outfits)];
  for(const outfitWeights of [profile.base,...profile.zones].map(z=>z.outfits).filter(Boolean).concat(awayOutfits)){
    assert.ok(Object.keys(outfitWeights).every(id=>isSupporterShirt(id) || plain.has(id)));
    assert.ok(Math.abs(Object.values(outfitWeights).reduce((a,b)=>a+b,0)-1)<1e-8);
  }
  const summary=scope=>{
    const section=fans.filter(f=>f.present && scope(f.seat));
    const worn=section.filter(f=>allIds.has(f.outfit));
    return {share:worn.length/section.length,designs:new Set(worn.map(f=>f.outfit))};
  };
  const north=summary(i=>store.stand[i]==='north');
  const visiting=i=>away.match.gates.includes(store.sections[store.section[i]].gate);
  const rest=summary(i=>store.stand[i]!=='north' && !visiting(i));
  // the visitors' end wears none of the home shirts, whoever the opponent
  for(const club of [undefined,...Object.keys(away.clubs)]){
    const guests=generateCrowd(store,profile,1,undefined,club).filter(f=>f.present && visiting(f.seat));
    assert.ok(guests.length>0 && guests.every(f=>!allIds.has(f.outfit) && !f.outfit.startsWith('hapoel') && !f.neckScarf && !f.beanie));
  }
  assert.deepEqual(north.designs,ids);
  assert.ok(north.share>.75 && north.share<.85);
  assert.ok(rest.share>.5 && rest.share<.65);
  assert.equal(summary(i=>store.sections[store.section[i]].name==='MEDIA').share,0);
  assert.deepEqual(generateCrowd(store,profile).map(f=>f.outfit),fans.map(f=>f.outfit));
});

test('Sammy Ofer Maccabi Haifa home crowd assigns all Green Apes archive shirts and no Hapoel shirts',()=>{
  const path='../../stadiums/sammy-ofer/';
  const store=buildSeatStore(read(path+'stadium.json'),read(path+'derived/seatplan.json'));
  const profile=read(path+'crowds/maccabi-home.json'), fans=generateCrowd(store,profile);
  const gaIds=new Set(names.filter(id=>id.startsWith('ga-')));
  const hapoelIds=new Set(names.filter(id=>!id.startsWith('ga-')));
  const present=fans.filter(f=>f.present);
  assert.ok(present.every(f=>!hapoelIds.has(f.outfit)));
  const wornGa=new Set(present.filter(f=>gaIds.has(f.outfit)).map(f=>f.outfit));
  assert.deepEqual(wornGa,gaIds);
});

test('the Maccabi home crowd is yellow and blue with a standing south end and a visiting north end',()=>{
  const path='../../stadiums/bloomfield/';
  const spec=read(path+'stadium.json');
  assert.deepEqual(spec.crowds.map(c=>c.id).slice(0,2),['hapoel-home','maccabi-home'],'hapoel-home stays the default');
  const store=buildSeatStore(spec,read(path+'derived/seatplan.json'));
  const profile=read(path+'crowds/maccabi-home.json'), fans=generateCrowd(store,profile);
  const zones=[profile.base,...profile.zones], allowed=new Set([
    'yellow-tee','blue-tee','white-tee','black-tee','casual-jacket','track-jacket-dark','grey-hoodie',
    'maccabi-ta-home','maccabi-ta-stripes','maccabi-ta-away','maccabi-ta-hoodie',
  ]);
  for(const w of zones.map(z=>z.outfits).filter(Boolean)){
    assert.ok(Object.keys(w).every(id=>allowed.has(id) && !isSupporterShirt(id) && !id.startsWith('hapoel')),'Maccabi TA kits and terrace wear only: no Hapoel shirt');
    assert.ok(Math.abs(Object.values(w).reduce((a,b)=>a+b,0)-1)<1e-8);
  }
  assert.ok(!profile.stairCrowd && !profile.bareTorso,'no Hapoel capo-platform rules');
  assert.deepEqual(profile.away.match.blocks,['316','216','217','317#1-194'],'the visitors sit on part of Gate 5');
  assert.ok(!('red' in profile.people.hatColors));
  const seen=fans.filter(f=>f.present);
  assert.ok(seen.length>20000);
  const mtaScarves=new Set(['mta-bars','mta-ultras']);
  assert.ok(seen.every(f=>allowed.has(f.outfit) && f.outfit!=='bare-torso' && !f.beanie && (!f.neckScarf || mtaScarves.has(f.neckScarf)) && f.hat!=='red' && f.prop==='none'));
  const share=ids=>seen.filter(f=>ids.includes(f.outfit)).length/seen.length;
  assert.ok(share(['yellow-tee','maccabi-ta-home','maccabi-ta-stripes'])>.4 && share(['blue-tee','maccabi-ta-away','maccabi-ta-stripes','maccabi-ta-hoodie'])>.28,'the bowl is yellow and blue');
  const south=seen.filter(f=>store.stand[f.seat]==='south'), rest=seen.filter(f=>store.stand[f.seat]!=='south');
  assert.ok(south.length>3000 && south.every(f=>f.stance==='stand'),'Gate 10–11 is all standing');
  assert.ok(south.filter(f=>f.motion!=='still').length/south.length>.95,'and moving');
  assert.ok(rest.filter(f=>f.stance==='sit').length/rest.length>.7,'the rest of the bowl is mostly seated');
  assert.deepEqual(generateCrowd(store,profile).map(f=>f.outfit),fans.map(f=>f.outfit));
  // Hapoel Jerusalem fill only those blocks, in red and black; nobody else changes
  const visit=generateCrowd(store,profile,1,undefined,'Hapoel Jerusalem'), inAway=i=>inBlocks(profile.away.match.blocks,store,i);
  const seenAway=visit.filter(f=>f.present && inAway(f.seat));
  assert.ok(seenAway.length>500 && seenAway.filter(f=>f.outfit==='red-tee').length/seenAway.length>.4,'the visitors wear red');
  const gapList=['318','317#195-999'], gapSeats=visit.filter(f=>inBlocks(gapList,store,f.seat));
  assert.ok(gapSeats.length>300 && gapSeats.every(f=>!f.present),'the security gap is empty');
  assert.ok(visit.every((f,i)=>inAway(f.seat) || inBlocks(gapList,store,f.seat) || (f.outfit===fans[i].outfit && f.present===fans[i].present)),'every other seat is unchanged');
});

test('rear-seam triangles do not pull the front print across the back at near or far LOD',()=>{
  for(const lod of [0,1]){
    const body=buildFanGeometry(lod),{uv,aPart,position}=body.attributes;
    for(let i=0;i<body.index.count;i+=3){
      const tri=[i,i+1,i+2].map(j=>body.index.getX(j));
      if(tri.some(j=>aPart.getX(j)!==PART.shirt || position.getZ(j)>=-.001))continue;
      const u=tri.map(j=>uv.getX(j));
      assert.ok(Math.max(...u)-Math.min(...u)<=.5);
    }
    body.dispose();
  }
});
