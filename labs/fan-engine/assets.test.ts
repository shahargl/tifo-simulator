import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {test} from 'node:test';

test('bundled character assets are self-contained skinned GLBs with the animation contract', () => {
  const dir = new URL('./assets/',import.meta.url);
  const names = [...readdirSync(dir).filter(n=>n.endsWith('.glb')), 'summer/supporter.glb'];
  assert.ok(names.includes('supporter.glb'),'Default supporter is missing');
  for (const name of names) {
    const bytes=readFileSync(new URL(name,dir));
    assert.equal(bytes.toString('ascii',0,4),'glTF',name);
    assert.equal(bytes.readUInt32LE(4),2);
    assert.equal(bytes.readUInt32LE(8),bytes.length);
    const gltf=JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
    const bones=new Set(gltf.skins.flatMap((s:{joints:number[]})=>s.joints.map(i=>gltf.nodes[i].name)));
    for (const b of ['Spine','Chest','Head','LeftUpperArm','RightUpperArm','LeftLowerArm','RightLowerArm'])
      assert.ok(bones.has(b),`${name}: missing ${b}`);
    for (const mesh of gltf.meshes) for (const p of mesh.primitives) {
      assert.ok(p.attributes.POSITION>=0 && p.attributes.NORMAL>=0);
    }
    assert.ok(gltf.meshes.some((m:{primitives:{attributes:Record<string,number>}[]})=>
      m.primitives.some(p=>p.attributes.WEIGHTS_0>=0 && p.attributes.JOINTS_0>=0)),name);
    for (const src of [...gltf.buffers,...(gltf.images ?? [])])
      assert.ok(!src.uri || src.uri.startsWith('data:'),`${name} has an external asset: ${src.uri}`);
  }
});
