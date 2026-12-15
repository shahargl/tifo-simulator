import type {Texture} from 'three';
import {loadClothPrint,prepareClothPrint} from '../asset-library/cloth-print';
import {seatId,type SeatStore} from '../geometry/seatplan';
import type {MatchdayFlagSpec} from '../spec/types';
import type {Fan} from './types';

export interface MatchdayFlag extends MatchdayFlagSpec { name:string; hoist:'left'|'right'; texture:Texture; holders:Set<number> }

export function flagHolders(specs:MatchdayFlagSpec[],store:SeatStore) {
  const wanted=new Map<string,Set<number>>();
  const assets=new Set<string>();
  const holders=specs.map(s=>{
    if(assets.has(s.asset)||!s.seats.length||![s.width,s.height,s.pole].every(n=>Number.isFinite(n)&&n>0)||s.pole<=s.height)
      throw Error(`Invalid matchday flag: ${s.asset}`);
    assets.add(s.asset);
    const set=new Set<number>();
    for(const seat of s.seats){
      if(wanted.has(seat))throw Error(`Two matchday flags assigned to ${seat}`);
      wanted.set(seat,set);
    }
    return set;
  });
  if(wanted.size)for(let i=0;i<store.count;i++){
    const ticket=seatId(store,i),group=wanted.get(ticket);
    if(group){group.add(i);wanted.delete(ticket);}
  }
  if(wanted.size)throw Error(`Unknown matchday flag seat: ${[...wanted.keys()].join(', ')}`);
  return holders;
}

type Print = Pick<MatchdayFlag, 'texture' | 'name' | 'hoist'>;

export async function loadMatchdayFlags(specs:MatchdayFlagSpec[],store:SeatStore,
  load:(asset:string)=>Promise<Print> = loadClothPrint):Promise<MatchdayFlag[]> {
  let holders:Set<number>[];
  try {holders=flagHolders(specs,store);}
  catch(e){console.warn('Invalid matchday flag assignments:',e);return [];}
  const flags=await Promise.all(specs.map(async(s,i)=>{
    try {const {texture,name,hoist}=await load(s.asset);return {...s,name,hoist,holders:holders[i],texture};}
    catch(e){console.warn(`Matchday flag ${s.asset} omitted:`,e);return null;}
  }));
  return flags.filter(f=>f!==null);
}

// The crowd builds its geometry and AO batches once. It needs the hoist edge now,
// but a historical display never uses the ordinary hand-flag artwork.
export async function prepareMatchdayFlags(specs:MatchdayFlagSpec[],store:SeatStore,defer:boolean) {
  const pending=new Map<string,()=>Promise<Print>>();
  async function mountOnly(asset:string) {
    const {print,hydrate}=await prepareClothPrint(asset);
    pending.set(asset,hydrate);
    return print;
  }
  const flags=await loadMatchdayFlags(specs,store,defer?mountOnly:loadClothPrint);
  let loading:Promise<void>|undefined;
  async function hydrate(flag:MatchdayFlag) {
    try {
      await pending.get(flag.asset)!();
      pending.delete(flag.asset);
    } catch(error) {
      flag.holders.clear();
      console.warn(`Matchday flag ${flag.asset} omitted:`,error);
    }
  }
  return {
    flags,
    ensurePrints() {
      if(defer) return loading??=Promise.all(flags.map(hydrate)).then(()=>{});
    },
  };
}

/** Leave the original cast untouched: historical displays must never inherit these props. */
export function castMatchdayFlags(fans:Fan[],flags:Pick<MatchdayFlag,'asset'|'holders'>[]):Fan[] {
  if(!flags.length||!fans.length)return fans;
  const assigned=new Map<number,string>();
  for(const f of flags)for(const seat of f.holders)assigned.set(seat,f.asset);
  return fans.map(f=>{
    const asset=assigned.get(f.seat);
    return asset && f.present ? {...f,pose:'flag',motion:'poleWave',stance:'stand',prop:'flag',flagAsset:asset} : f;
  });
}
