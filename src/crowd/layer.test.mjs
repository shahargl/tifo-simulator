import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import * as T from 'three';
import {buildCrowd} from './layer.ts';
import {VisibleCells} from './visible-cells.ts';

const fan = (seat,patch={}) => ({
  seat, present:true, height:1.75, build:1, outfit:'bare-torso', hair:'short', hairColor:'#222',
  skin:.5, beard:false, hat:null, pants:'jeans', stance:'stand', pose:'rest', motion:'still',
  energy:.5, prop:'none', propColor:'#fff', ...patch,
});
function fixture(t) {
  const store = {count:8, position:new Float32Array(24), facing:new Float32Array(16)};
  for (let i=0; i<store.count; i++) { store.position[i*3]=i; store.facing[i*2+1]=1; }
  const crowd = buildCrowd(store,{
    texture:new T.Texture(), tiles:new Map([['red-tee',{first:0,count:1}]]), sleeves:new Float32Array(128),
  },[{asset:'print', holders:new Set([6]), hoist:'left', width:1, height:.7, pole:2, texture:new T.Texture()}],1);
  t.after(() => crowd.dispose());
  const stairs = [{mark:{key:'step',position:[20,1,0],facing:[0,1],nearSeat:3}, fan:fan(8,{neckScarf:'lyric'})}];
  const cast = [fan(2,{prop:'card',neckScarf:'graffiti'}), fan(0,{present:false}),
    fan(6,{prop:'flag',flagAsset:'print'}), fan(1,{prop:'flag'}), fan(4,{prop:'card'})];
  crowd.setFans(cast,stairs);
  const eye = new T.Vector3(0,0,30); // near, outside the detailed radius
  crowd.update(0,eye);
  const mesh = name => crowd.group.getObjectByName(`crowd-${name}`);
  const instances = name => {
    const m=mesh(name), slots=m.geometry.getAttribute('aFan');
    return Array.from({length:m.count},(_,i)=>[slots.getX(i),m.instanceMatrix.array[i*16+12]]).sort((a,b)=>a[0]-b[0]);
  };
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  mesh('near').material.onBeforeCompile(shader);
  return {crowd,mesh,instances,stairs,cast,tex:shader.uniforms.uFanData.value};
}

test('one stroke moves native props, prints and scarves without repacking bodies',t=>{
  const {crowd,mesh,instances,cast,tex}=fixture(t);
  const reset=t.mock.method(VisibleCells.prototype,'reset'), version=tex.version, revision=crowd.revision;
  const matrixVersion=name=>mesh(name).instanceMatrix.version;
  const near=matrixVersion('near'), flags=matrixVersion('flags'), cards=matrixVersion('cards');
  crowd.updateFans(new Map([
    [0,fan(2,{prop:'flag',propColor:'#00ff00'})], [2,fan(6,{prop:'flag'})],
    [3,fan(1,{prop:'card'})], [4,fan(4,{neckScarf:'lyric'})],
  ]));
  assert.equal(reset.mock.callCount(),0);
  assert.equal(matrixVersion('near'),near);
  assert.equal(matrixVersion('flags'),flags+1);
  assert.equal(matrixVersion('cards'),cards+1);
  assert.equal(tex.version,version+1);
  assert.equal(crowd.revision,revision+1);
  assert.equal(tex.image.data[15],0x00ff00);
  assert.deepEqual(instances('flags'),[[0,2],[1,6]]);
  assert.deepEqual(instances('cards'),[[2,1]]);
  assert.deepEqual(instances('matchday-flag:print'),[]);
  assert.deepEqual(instances('neck-scarves'),[[3,4],[4,20]]);

  crowd.updateFans(new Map([[0,{...cast[0],propColor:'#f00'}]]));
  assert.equal(matrixVersion('flags'),flags+1,'recolouring needs only the persona texture');
  assert.equal(tex.image.data[15],0xff0000);
  crowd.updateFans(new Map([[2,fan(6,{prop:'flag',flagAsset:'print'})],[3,fan(1,{prop:'scarf'})]]));
  assert.deepEqual(instances('flags'),[[0,2]]);
  assert.deepEqual(instances('matchday-flag:print'),[[1,6]]);
  assert.deepEqual(instances('scarves'),[[2,1]]);
  assert.deepEqual(instances('cards'),[]);
});

test('one repack installs every occupancy and seat change while preserving unticketed extras',t=>{
  const {crowd,instances,stairs,cast,tex}=fixture(t);
  const reset=t.mock.method(VisibleCells.prototype,'reset'), version=tex.version, revision=crowd.revision;
  crowd.updateFans(new Map([
    [3,fan(1,{prop:'card'})], [0,fan(2,{present:false})], [1,fan(0,{prop:'flag'})],
    [4,fan(3,{prop:'card'})], [cast.length,fan(99)], // not a ticket-list index
  ]));
  assert.equal(reset.mock.callCount(),1);
  assert.equal(tex.version,version+1);
  assert.equal(crowd.revision,revision+1);
  assert.equal(crowd.stairFans(),stairs);
  assert.equal(crowd.fans(),cast);
  assert.deepEqual(instances('near'),[[0,0],[1,6],[2,1],[3,3],[4,20]]);
  assert.deepEqual(instances('flags'),[[0,0]]);
  assert.deepEqual(instances('cards'),[[2,1],[3,3]]);
  assert.deepEqual(instances('neck-scarves'),[[4,20]]);
  assert.equal(tex.image.data[4*16+14],-1,'stairs use foot origins, not seats');
  crowd.updateFans(new Map());
  crowd.updateFans(new Map([[-1,fan(0)],[cast.length,fan(99)],[0,fan(7,{present:false})]]));
  assert.equal(cast[0].seat,7);
  assert.equal(tex.version,version+1,'no upload for absent or invalid slots');
  assert.equal(reset.mock.callCount(),1);
});

test('painted props follow detail promotion and foreground masking at a stationary camera',async t=>{
  // Decode the real prepared summer mesh; the headless renderer needs no image pixels.
  const fetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',(url,...rest)=>url.protocol==='file:' ?
    readFile(url).then(bytes=>new Response(bytes)) : fetch(url,...rest));
  const oldSelf=globalThis.self,oldBitmap=globalThis.createImageBitmap;
  globalThis.self=globalThis;
  globalThis.createImageBitmap=async()=>({width:1,height:1});
  t.after(()=>{globalThis.self=oldSelf;globalThis.createImageBitmap=oldBitmap;});
  const {crowd,instances,cast}=fixture(t), eye=new T.Vector3();
  const deadline=performance.now()+8000;
  while (!instances('summer').length) {
    assert.ok(performance.now()<deadline,'timed out waiting for the summer mesh');
    crowd.update(0,eye);
    await delay(5);
  }
  crowd.updateFans(new Map([[0,fan(2,{prop:'flag'})],[3,fan(1,{prop:'card',neckScarf:'lyric'})]]));
  assert.deepEqual(instances('cards'),[[2.25,1],[3.25,4]]);
  assert.deepEqual(instances('flags'),[[.25,2]]);
  assert.deepEqual(instances('neck-scarves'),[[2.25,1],[4,20]]);
  const restore=cast[3];
  crowd.updateFans(new Map([[3,{...restore,height:0}]]));
  crowd.update(0,eye);
  assert.deepEqual(instances('cards'),[[2,1],[3.25,4]]);
  assert.deepEqual(instances('neck-scarves'),[[2,1],[4,20]]);
  crowd.updateFan(3,restore); // the existing single-fan foreground path
  crowd.commit();
  crowd.update(0,eye);
  assert.deepEqual(instances('cards'),[[2.25,1],[3.25,4]]);
});
