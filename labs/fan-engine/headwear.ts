import * as T from 'three';

/** Floppy cotton bucket hat. One mesh/material per wearer; crown, band and brim share vertices. */
export function makeBucketHat() {
  // Metres, not a fraction of the actor height. A short cloth brim sticks
  // out ~25 mm from the band, unlike the wide felt/sunhat silhouette.
  const profile = [[0,.049],[.064,.052],[.077,.046],[.085,.012],[.086,0],[.09,-.004],[.105,-.017],[.11,-.023]];
  const geometry = new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),32);
  const pos = geometry.getAttribute('position'), colors = [];
  for (let i=0;i<pos.count;i++) {
    const x=pos.getX(i), z=pos.getZ(i), y=pos.getY(i), r=Math.hypot(x,z);
    const wave=Math.max(0,(r-.09)/.02)*.003*Math.sin(3*Math.atan2(x,z)+0.4);
    pos.setXYZ(i,x,y+wave,z*1.18);
    const tint = y > -.005 && y < .019 ? .70 : 1;
    colors.push(tint,tint,tint);
  }
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const material = new T.MeshStandardMaterial({color:'#514946',vertexColors:true,roughness:1,side:T.DoubleSide});
  return {geometry,material};
}

/** Fit off the actual haircut in the asset's rest frame; leave long styles uncovered. */
export function fitBucketHat(root:T.Object3D, hat:ReturnType<typeof makeBucketHat>) {
  root.updateMatrixWorld(true);
  const hair = new T.Box3();
  root.traverse(o=>{
    if (o instanceof T.Mesh && !Array.isArray(o.material) && o.material.name==='Hair') {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      hair.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld));
    }
  });
  if (hair.isEmpty()) return;
  const size=hair.getSize(new T.Vector3());
  if(size.y>.245 || size.z>.26 || size.x>.198 || size.x<.125) return;
  const center=hair.getCenter(new T.Vector3());
  center.y=hair.max.y-.038;
  // The merged Hair primitive also contains the eyebrows; they're forward
  // of the hairline, and shouldn't drag the brim down over the eyes.
  center.z-=.009;
  const head=root.getObjectByName('Head');
  if (!head) return;
  const mesh=new T.Mesh(hat.geometry,hat.material);
  mesh.name='Cotton bucket hat';
  mesh.position.copy(head.worldToLocal(center));
  mesh.scale.set(T.MathUtils.clamp(size.x/.163,.94,1.10),1,T.MathUtils.clamp(size.z/.205,.94,1.08));
  mesh.rotation.z=.045;
  mesh.castShadow=mesh.receiveShadow=true;
  head.add(mesh);
}
