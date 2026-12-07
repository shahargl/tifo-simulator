import * as T from 'three';

/** Separate from hand props: even a seated/clapping supporter can wear it. */
export const NECK_SCARF_PART = 14;

/** One two-sided strip resting over the shoulders, with a folded cross-section
 * and short tassels. U follows the entire real scarf from one end to the other.
 * The shared body transform supplies build, sit, jump and lean, across all LODs. */
export function buildNeckScarfGeometry() {
  // centre xyz, cross-strip direction xyz. At each shoulder the material turns
  // back over the neck, so the two ends retain their real opposite orientation.
  const keys = [
    [-.096,1.005,.111, -1,0,0],[-.094,1.15,.122,-1,0,0],
    [-.088,1.30,.126,-1,0,0],[-.094,1.40,.126,-1,0,0],
    [-.098,1.476,.081,-.92,.17,.1],[-.097,1.504,.006,-.84,.5,0],
    [-.077,1.508,-.050,-.66,.47,-.47],[0,1.512,-.073,0,.62,-.8],
    [.077,1.508,-.050,.66,.47,-.47],[.097,1.504,.006,.84,.5,0],
    [.098,1.476,.081,.92,.17,.1],[.094,1.40,.126,1,0,0],
    [.098,1.29,.128,1,0,0],[.103,1.135,.121,1,0,0],[.098,.962,.117,1,0,0],
  ];
  const rows=keys.flatMap((r,i)=>{
    const next=keys[i+1];
    return next && Math.abs(next[1]-r[1])>.08
      ? [r,r.map((v,k)=>(v+next[k])*.5)] : [r];
  });
  const pos:number[]=[], uv:number[]=[], index:number[]=[];
  const arc=[0];
  for(let i=1;i<rows.length;i++)
    arc.push(arc[i-1]+Math.hypot(...rows[i].slice(0,3).map((v,k)=>v-rows[i-1][k])));
  rows.forEach(([x,y,z,dx,dy,dz],i)=>{
    for(let j=0;j<3;j++){
      const w=(j-1)*.056;
      pos.push(x+w*dx,y+w*dy,z+w*dz+(j===1?.006:0)); uv.push(arc[i]/arc.at(-1)!,j/2);
      if(i && j) {const n=i*3+j;index.push(n-4,n-1,n,n-4,n,n-3);}
    }
  });
  // Fringe forms a real uneven silhouette, not the white photo background.
  for(const end of [0,rows.length-1]){
    const [x,y,z,dx]=rows[end];
    for(let j=0;j<9;j++){
      const cx=x+(j-4)*.012*dx, n=pos.length/3, u=end===0?0:1;
      pos.push(cx-.003,y+.001,z,cx+.003,y+.001,z,cx+.002,y-.022-(j%3)*.004,z+.003);
      uv.push(u,.03,u,.04,u,.05); index.push(n,n+1,n+2);
    }
  }
  const g=new T.BufferGeometry(), n=pos.length/3;
  g.setIndex(index); g.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2)); g.computeVertexNormals();
  for(const [key,value] of [['aBone',0],['aVar',0],['aArmT',0],['aPart',NECK_SCARF_PART]] as const)
    g.setAttribute(key,new T.Uint8BufferAttribute(new Uint8Array(n).fill(value),1));
  return g;
}

/** Fit once per sculpt, never per fan/frame. Forward rays follow the authored
 * shirt (hoodies especially bulge forward). Vertical rays seat the collar on
 * the shoulders. The procedural body and its independent instance batch retain
 * their own silhouette. */
export function fitScarfToShirt(shirt:T.Mesh, trim:T.Mesh|undefined) {
  const g=buildNeckScarfGeometry(), p=g.getAttribute('position'), ray=new T.Raycaster();
  const surfaces=trim?[shirt,trim]:[shirt], N=p.count;
  for(let i=0;i<N;i++){
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    if(z>.065){
      ray.ray.origin.set(x,y,1);ray.ray.direction.set(0,0,-1);
      const hit=ray.intersectObjects(surfaces,false)[0];
      // The low-poly shirt bulges between cross-strip sample points and some
      // shoulder vertices blend with the arms. Leave room for both in motion.
      if(hit) p.setZ(i,hit.point.z+.021+(i%3===1?.003:0));
    }else{
      ray.ray.origin.set(x,1.8,z);ray.ray.direction.set(0,-1,0);
      const hit=ray.intersectObjects(surfaces,false)[0];
      if(hit && hit.point.y>1.38) p.setY(i,hit.point.y+.012);
    }
  }
  g.computeVertexNormals();
  g.deleteAttribute('aBone');
  g.setAttribute('aRig',new T.Uint8BufferAttribute(new Uint8Array(N*4),4));
  const weights=new Float32Array(N*4);
  for(let i=0;i<N;i++) weights[i*4]=1;
  g.setAttribute('aWeight',new T.BufferAttribute(weights,4));
  g.setAttribute('aVar',new T.Uint8BufferAttribute(new Uint8Array(N).fill(4),1));
  g.setAttribute('aArmT',new T.Float32BufferAttribute(new Float32Array(N),1));
  return g;
}

export function loadAccessoryWear(onReady:(t:T.Texture)=>void) {
  if(typeof document==='undefined' || !document.createElementNS) return ()=>{}; // Headless scene tools use the geometric fallback.
  let disposed=false, loaded:T.Texture|undefined;
  new T.TextureLoader().load(`${import.meta.env?.BASE_URL ?? '/'}supporter-wear/accessories/wear.jpg`, texture=>{
    if(disposed){texture.dispose();return;}
    texture.colorSpace=T.SRGBColorSpace; texture.anisotropy=4;
    loaded=texture; onReady(texture);
  }, undefined, ()=>{ /* Shader retains the persona hat colour and woven scarf stripes. */ });
  return ()=>{disposed=true; loaded?.dispose();};
}
