import {Color,Mesh,SRGBColorSpace,Vector3,type Texture} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import type {DetailedBody} from './detailed-body';

// Literal asset URLs (not eager ?url module imports) keep every model off the
// network until its family is selected, including in the Vite dev server.
const files=[
  new URL('./generated/rigs/supporter-1.rigpack',import.meta.url),
  new URL('./generated/rigs/supporter-2.rigpack',import.meta.url),
  new URL('./generated/rigs/supporter-3.rigpack',import.meta.url),
  new URL('./generated/rigs/supporter-4.rigpack',import.meta.url),
  new URL('./generated/rigs/supporter-5.rigpack',import.meta.url),
  new URL('./generated/rigs/supporter-6.rigpack',import.meta.url),
];
const summer=new URL('./generated/rigs/summer.rigpack',import.meta.url);
// Numbered sculpts still guarantee a real shirt albedo to the garment viewer.
export function loadBakedBody(index:number):Promise<DetailedBody & {maps:{Shirt:Texture}}>;
export function loadBakedBody(index:number|'summer'):Promise<DetailedBody>;
export async function loadBakedBody(index:number|'summer'):Promise<DetailedBody>{
  const bare=index==='summer',id=bare?'summer':index+1,url=bare?summer:files[index];
  if(!url)throw Error(`Missing prepared supporter ${id}`);
  const response=await fetch(url);
  if(!response.ok||!response.body)throw Error(`Rig ${id}: ${response.status}`);
  const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const {scene,parser}=await new GLTFLoader().parseAsync(bytes,'');
  const mesh=scene.children[0] as Mesh,geometry=mesh.geometry,meta=parser.json.extras;
  if(!geometry?.index||meta.version!==1)throw Error('Invalid prepared supporter');
  for(const name of ['aRig','aWeight','aPart','aVar','aArmT']){
    const key='_'+name.toLowerCase(),attr=geometry.getAttribute(key);
    if(!attr)throw Error(`Rig ${id} missing ${name}`);
    geometry.setAttribute(name,attr);geometry.deleteAttribute(key);
  }
  if(!Array.isArray(mesh.material))mesh.material.dispose();
  const maps={} as DetailedBody['maps'];
  const names:(keyof DetailedBody['maps'])[]=['Skin','Pants','Shoes','Hair','Eyes'];
  if(!bare)names.push('Shirt');
  const loaded=await Promise.allSettled(names.map(async name=>{
    const texture=await parser.getDependency('texture',meta.maps[name]);
    if(!texture)throw Error(`Rig ${id} missing ${name} albedo`);
    texture.colorSpace=SRGBColorSpace;maps[name]=texture;
  }));
  const failure=loaded.find(r=>r.status==='rejected');
  if(failure){
    geometry.dispose();
    for(const texture of Object.values(maps)){
      texture.dispose();
      if(typeof ImageBitmap!=='undefined'&&texture.image instanceof ImageBitmap)texture.image.close();
    }
    throw failure.reason;
  }
  geometry.computeBoundingSphere();geometry.boundingSphere!.radius=2.6;
  return {geometry,maps,eyes:new Vector3().fromArray(meta.eyes),shoes:new Color().fromArray(meta.shoes),
    complexion:new Color().fromArray(meta.complexion)};
}
