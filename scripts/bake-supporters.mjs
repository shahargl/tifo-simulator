// Pre-fit the authored rigs to the crowd joints, hats and scarf. Write ordinary
// glTF 2.0 geometry + the ORIGINAL embedded albedos, gzip it once for static hosts.
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {adaptSupporter} from '../src/crowd/detailed-body.ts';
const root=resolve(import.meta.dirname,'..'),out=resolve(root,'src/crowd/generated/rigs');
// The fitter needs material identities, not decoded pixels. Copy the original
// PNG/JPEG bytes below rather than decoding and re-encoding them in Node.
globalThis.self=globalThis;
globalThis.createImageBitmap=async()=>({width:1,height:1});
await mkdir(out,{recursive:true});
const models=Array.from({length:6},(_,i)=>({file:'supporter'+(i?'-0'+(i+1):'')+'.glb',name:`supporter-${i+1}`,style:i,family:'clothed'}));
models.push({file:'summer/supporter.glb',name:'summer',style:0,family:'summer'});
for(const {file,name,style,family} of models){
  const input=await readFile(resolve(root,'labs/fan-engine/assets',file));
  const length=input.readUInt32LE(12),source=JSON.parse(input.toString('utf8',20,20+length)),binary=input.subarray(28+length);
  const {scene}=await new GLTFLoader().parseAsync(input.buffer.slice(input.byteOffset,input.byteOffset+input.length),'');
  const b=adaptSupporter(scene,style,family),g=b.geometry;
  const chunks=[],views=[],accessors=[],attributes={},images=[],textures=[],maps={};let offset=0;
  function view(bytes){
    const align=(4-offset%4)%4;chunks.push(Buffer.alloc(align),bytes);offset+=align;
    views.push({buffer:0,byteOffset:offset,byteLength:bytes.length});offset+=bytes.length;return views.length-1;
  }
  function attribute(a){
    const t=a.array,componentType={Float32Array:5126,Uint8Array:5121,Uint16Array:5123,Uint32Array:5125}[t.constructor.name];
    if(!componentType)throw Error(`Unsupported attribute ${t.constructor.name}`);
    accessors.push({bufferView:view(Buffer.from(t.buffer,t.byteOffset,t.byteLength)),componentType,
      count:a.count,type:['','SCALAR','VEC2','VEC3','VEC4'][a.itemSize]});
    return accessors.length-1;
  }
  for(const [name,a] of Object.entries(g.attributes))
    attributes[({position:'POSITION',normal:'NORMAL',uv:'TEXCOORD_0'})[name]??('_'+name.toUpperCase())]=attribute(a);
  g.computeBoundingBox();Object.assign(accessors[attributes.POSITION],{min:g.boundingBox.min.toArray(),max:g.boundingBox.max.toArray()});
  const indices=attribute(g.index);
  for(const name of Object.keys(b.maps)){
    const m=source.materials.find(m=>m.name===name),tex=source.textures[m.pbrMetallicRoughness.baseColorTexture.index];
    const image=source.images[tex.source],v=source.bufferViews[image.bufferView],start=v.byteOffset??0;
    maps[name]=textures.length;textures.push({source:images.length,...(tex.sampler!==undefined?{sampler:tex.sampler}:{})});
    images.push({mimeType:image.mimeType,bufferView:view(binary.subarray(start,start+v.byteLength))});
  }
  const document={asset:{version:'2.0',generator:'Tifo native crowd fitter'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes,indices}]}],extras:{version:1,maps,eyes:b.eyes.toArray(),shoes:b.shoes.toArray(),complexion:b.complexion.toArray()},
    textures,images,samplers:source.samplers,accessors,bufferViews:views,buffers:[{byteLength:offset}]};
  const json=Buffer.from(JSON.stringify(document)),jsonSize=Math.ceil(json.length/4)*4,binSize=Math.ceil(offset/4)*4;
  const bytes=Buffer.alloc(28+jsonSize+binSize);bytes.write('glTF');bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);
  bytes.writeUInt32LE(jsonSize,12);bytes.write('JSON',16);bytes.fill(32,20,20+jsonSize);json.copy(bytes,20);
  bytes.writeUInt32LE(binSize,20+jsonSize);bytes.write('BIN\0',24+jsonSize);Buffer.concat(chunks).copy(bytes,28+jsonSize);
  const packed=gzipSync(bytes,{level:9}),path=resolve(out,`${name}.rigpack`);
  const old=await readFile(path).catch(()=>null);if(!old?.equals(packed))await writeFile(path,packed);
  console.log(`${file}: ${g.attributes.position.count} fitted vertices, ${(packed.length/1024).toFixed(0)} KiB`);
}
