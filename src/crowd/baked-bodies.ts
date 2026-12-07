import {Color,Mesh,SRGBColorSpace,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import type {DetailedBody} from './detailed-body';

const files=import.meta.glob<string>('./generated/rigs/*.rigpack',{eager:true,query:'?url',import:'default'});
export async function loadBakedBody(index:number):Promise<DetailedBody>{
  const url=files[`./generated/rigs/supporter-${index+1}.rigpack`];
  if(!url)throw Error('Missing prepared supporter');
  const response=await fetch(url);
  if(!response.ok||!response.body)throw Error(`Rig ${index+1}: ${response.status}`);
  const bytes=await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const {scene,parser}=await new GLTFLoader().parseAsync(bytes,'');
  const mesh=scene.children[0] as Mesh,geometry=mesh.geometry,meta=parser.json.extras;
  if(!geometry?.index||meta.version!==1)throw Error('Invalid prepared supporter');
  for(const name of ['aRig','aWeight','aPart','aVar','aArmT']){
    const key='_'+name.toLowerCase(),attr=geometry.getAttribute(key);
    if(!attr)throw Error(`Rig ${index+1} missing ${name}`);
    geometry.setAttribute(name,attr);geometry.deleteAttribute(key);
  }
  if(!Array.isArray(mesh.material))mesh.material.dispose();
  const maps={} as DetailedBody['maps'];
  const loaded=await Promise.allSettled((['Skin','Pants','Shoes','Hair','Eyes','Shirt'] as const).map(async name=>{
    const texture=await parser.getDependency('texture',meta.maps[name]);
    if(!texture)throw Error(`Rig ${index+1} missing ${name} albedo`);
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
