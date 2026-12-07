import * as T from 'three';
import {createHeroRow,type CharacterLibrary} from './hero-row';
import type {Supporter} from './identity';

/**
 * For the next few rows a real head/shoulder silhouette is still prominent,
 * but a separate skeleton + draw call per garment per seat isn't necessary.
 * Bake two poses per character once, then instance them at actual tread locations.
 * No image planes; leaning around a spectator reveals their far shoulder.
 */
export function createMiddleRow(library:CharacterLibrary, fans:readonly Supporter[]) {
  const group=new T.Group();
  group.name='terrace-middle-distance';
  const n=library.templates.length;
  const batches=Array.from({length:2*n},()=>[] as Supporter[]);
  for (const f of fans) batches[f.model%n+(f.leadsConversation?n:0)].push(f);
  const baked:ReturnType<typeof createHeroRow>[]=[];
  const geometries:T.BufferGeometry[]=[], draws:T.InstancedMesh[]=[];
  const world=new T.Object3D(), point=new T.Vector3(), color=new T.Color();
  for (const batch of batches) {
    if (!batch.length) continue;
    const example:Supporter={...batch[0],position:[0,0,0],facing:[0,1],
      height:1.75,build:1,wearHat:false,shirtPrint:true,shirt:'#ffffff',hair:'#ffffff',pants:'#ffffff',skin:'#ffffff'};
    const template=createHeroRow(library,[example]);
    baked.push(template);
    template.update(example.phase+4,'watch');
    template.group.updateMatrixWorld(true);
    template.group.traverseVisible(obj=>{
      if (!(obj instanceof T.Mesh) || Array.isArray(obj.material)) return;
      const geo=new T.BufferGeometry();
      const attr=obj.geometry.getAttribute('position');
      const positions=new Float32Array(attr.count*3);
      for (let j=0;j<attr.count;j++) {
        obj.getVertexPosition(j,point).applyMatrix4(obj.matrixWorld).toArray(positions,j*3);
      }
      geo.setAttribute('position',new T.BufferAttribute(positions,3));
      // These indices and UVs are copied so disposing this LOD cannot evict hero buffers.
      if (obj.geometry.index) geo.setIndex(obj.geometry.index.clone());
      for (const key of ['uv','color']) {
        const attr=obj.geometry.getAttribute(key);
        if (attr) geo.setAttribute(key,attr.clone());
      }
      geo.computeVertexNormals();
      const name=obj.material.name.toLowerCase();
      const instances=name==='print'?batch.filter(f=>f.shirtPrint):batch;
      if (!instances.length) {geo.dispose();return;}
      const mesh=new T.InstancedMesh(geo,obj.material,instances.length);
      instances.forEach((f,i)=>{
        world.position.fromArray(f.position);
        world.rotation.set(0,Math.atan2(f.facing[0],f.facing[1]),0);
        const s=f.height/1.75;
        world.scale.set(s*f.build,s,s);
        world.updateMatrix();
        mesh.setMatrixAt(i,world.matrix);
        const tint=name==='skin'?f.skin:name==='shirt'?f.shirt:name==='pants'?f.pants:
          name==='hair'?f.hair:name==='print'&&f.shirt==='#e7e2dd'?'#942234':'#ffffff';
        mesh.setColorAt(i,color.set(tint));
      });
      mesh.receiveShadow=true;
      group.add(mesh);draws.push(mesh);geometries.push(geo);
    });
  }
  return {group,dispose(){
    group.removeFromParent();group.clear();
    for (const mesh of draws) mesh.dispose();
    for (const g of geometries) g.dispose();
    for (const row of baked) row.dispose();
  }};
}
