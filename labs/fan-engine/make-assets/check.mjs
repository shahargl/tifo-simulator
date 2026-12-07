// Khronos syntax/format validation plus the fan-engine's stronger rig contract.
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const validator = (() => {
  try {return require('gltf-validator')} catch {return require('./.source/tools/node_modules/gltf-validator')}
})();
const assets = new URL('../assets/',import.meta.url);
const names = ['Hips','Spine','Chest','Neck','Head',...['Left','Right'].flatMap(s =>
  ['UpperArm','LowerArm','Hand','UpperLeg','LowerLeg','Foot'].map(n=>s+n))];
const mats = ['Shirt','Skin','Hair','Pants','Shoes','Eyes','Print','Trim'];
const files = readdirSync(assets).filter(s=>s.endsWith('.glb')).sort();
assert.equal(files.length,6);
assert(files.includes('supporter.glb'));
for (const name of files) {
  const b = readFileSync(new URL(name,assets));
  const r = await validator.validateBytes(new Uint8Array(b),{uri:name});
  assert.equal(r.issues.numErrors,0,JSON.stringify(r.issues.messages,null,2));
  assert.equal(r.issues.numWarnings,0,JSON.stringify(r.issues.messages,null,2));
  const jsonLen=b.readUInt32LE(12);
  const g=JSON.parse(b.subarray(20,20+jsonLen));
  const offset=jsonLen+28;
  assert(g.buffers.length===1 && !g.buffers[0].uri);
  assert(g.images.every(x=>Number.isInteger(x.bufferView) && !x.uri));
  assert.deepEqual(g.skins[0].joints.map(i=>g.nodes[i].name),names);
  assert.deepEqual(g.materials.map(m=>m.name).sort(),[...mats].sort());
  function accessor(id) {
    const a=g.accessors[id], v=g.bufferViews[a.bufferView];
    const ctor=({5121:Uint8Array,5123:Uint16Array,5126:Float32Array})[a.componentType];
    const stride=({MAT4:16,VEC4:4,VEC3:3,VEC2:2,SCALAR:1})[a.type];
    return new ctor(b.buffer,b.byteOffset+offset+(v.byteOffset||0)+(a.byteOffset||0),a.count*stride);
  }
  const active=new Set();
  let low=Infinity,high=-Infinity,triangles=0;
  for (const p of g.meshes[0].primitives) {
    const pos=accessor(p.attributes.POSITION), js=accessor(p.attributes.JOINTS_0), ws=accessor(p.attributes.WEIGHTS_0);
    for(let i=0;i<ws.length;i+=4) {
      assert.equal(ws[i]+ws[i+1]+ws[i+2]+ws[i+3],255);
      for(let j=0;j<4;j++) if(ws[i+j]) active.add(js[i+j]);
    }
    for(let i=1;i<pos.length;i+=3){low=Math.min(low,pos[i]);high=Math.max(high,pos[i])}
    triangles+=accessor(p.indices).length/3;
  }
  assert(low>=-1e-5 && low<.001,`feet at ${low}m`);
  assert(high>1.55 && high<1.95);
  assert.equal(active.size,names.length,`Missing joint influence in ${name}`);
  const ibm=accessor(g.skins[0].inverseBindMatrices);
  const joints=new Map(names.map((s,i)=>[s,[-ibm[i*16+12],-ibm[i*16+13],-ibm[i*16+14]]]));
  for(const s of ['Left','Right']) {
    assert(joints.get(s+'Hand')[1] < joints.get(s+'UpperArm')[1]-.37);
    assert(joints.get(s+'Foot')[1]<.14);
  }
  console.log(`${name}: ${triangles} tris, ${high.toFixed(3)} m, ${active.size} weighted joints, Khronos: 0 errors / 0 warnings`);
}
