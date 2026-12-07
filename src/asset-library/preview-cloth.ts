import * as T from 'three';
import {hungCloth,printedCloth} from '../render/stand-banners';
import type {Asset} from './catalog';

/** Free-standing display fixture, never a claim about a historical rail location. */
export async function clothModel(asset:Asset) {
  if(!asset.artwork)throw Error('Cloth has no prepared artwork.');
  const flag=asset.kind==='flag', aspect=asset.width/asset.height;
  const w=Math.min(4,aspect*2.2), h=w/aspect;
  const image=await new T.TextureLoader().loadAsync(asset.artwork);
  image.colorSpace=T.SRGBColorSpace; image.anisotropy=4;
  const left=new T.Vector3(-w/2,h/2,0), right=new T.Vector3(w/2,h/2,0);
  const geometry=flag?new T.PlaneGeometry(w,h,36,14):hungCloth([left,right],aspect);
  const face=printedCloth(geometry,image),object=new T.Group();
  object.add(face);
  face.name=`Documented ${asset.side}`;
  const pos=geometry.getAttribute('position'),uv=geometry.getAttribute('uv');
  const rest=new Float32Array(pos.array),steel=new T.MeshStandardMaterial({color:'#809096',metalness:.48,roughness:.48});
  const cord=new T.MeshStandardMaterial({color:'#37343b',roughness:1});
  function tube(a:T.Vector3,b:T.Vector3,r:number,material:T.Material){
    const d=b.clone().sub(a);
    const mesh=new T.Mesh(new T.CylinderGeometry(r,r,d.length(),12),material);
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),d.normalize());
    mesh.position.copy(a).lerp(b,.5);object.add(mesh);
  }
  const p=(x:number,y:number,z:number)=>new T.Vector3(x,y,z);
  if(flag){
    const poleX=(asset.hoist==='right'?1:-1)*(w/2+.022);
    tube(p(poleX,-h*.83,-.025),p(poleX,h*.54,-.025),.023,steel);
  } else {
    const barY=h/2+.065,z=-.06;
    tube(p(-w/2-.09,barY,z),p(w/2+.09,barY,z),.023,steel);
    for(const side of [-1,1]){
      const x=side*w/2;
      tube(p(x,-h/2-.12,z),p(x,barY,z),.019,steel);
      tube(p(x,barY+.013,z),p(x,h/2-.019,.007),.009,cord);
    }
  }
  function deform(time:number,wind:number) {
    for(let i=0;i<pos.count;i++) {
      const u=flag&&asset.hoist==='right'?1-uv.getX(i):uv.getX(i),v=1-uv.getY(i),j=i*3;
      // The pole seam never moves. Rail corners stay tied while the hem lifts.
      const loose=flag?u*u:v*(.35+.65*Math.sin(Math.PI*u));
      const wave=Math.sin((flag?8:11)*u+1.6*v-3.1*time)+.28*Math.sin(17*u-2.2*v-4.1*time);
      const drape=flag?.07*u*Math.sin(7*u+v):0;
      pos.setXYZ(i,rest[j],rest[j+1]+(flag?-h*.09*u:0)+h*.032*loose*wave*wind,
        rest[j+2]+drape+Math.min(w,h)*.25*loose*wave*wind);
    }
    pos.needsUpdate=true;geometry.computeVertexNormals();
  }
  deform(0,0);
  return {object,deform,caption:flag
    ? 'Hand flag on a display pole. Only the documented side is printed.'
    : 'Stadium banner mesh on a display rail. Only the documented side is printed; the rail is not a historical placement.',
  dispose(){
    const geometries=new Set<T.BufferGeometry>(),materials=new Set<T.Material>();
    object.traverse(o=>{if(o instanceof T.Mesh){geometries.add(o.geometry);for(const m of [o.material].flat())materials.add(m);}});
    for(const g of geometries)g.dispose();for(const m of materials)m.dispose();image.dispose();
  }};
}
