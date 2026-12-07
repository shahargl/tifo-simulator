import * as T from 'three';
import {referenceCamera,referenceRay} from './reference-camera';

/**
 * The near-east waterfall crosses block boundaries. Six upper attachment
 * points read on the reference are intersected with the approximate X planes
 * of those blocks; six lower points land on the pitch-side barrier. Interpolate
 * in metres so the cascade stays on the terrace from a different viewpoint.
 */
export function photoCascade() {
  const eye=new T.Vector3(...referenceCamera.position);
  const top=(u:number,v:number,x:number)=>{
    const r=referenceRay(2*u,2*v);return eye.clone().addScaledVector(r,(x-eye.x)/r.x);};
  const bottom=(u:number,v:number,h:number)=>{
    const r=referenceRay(2*u,2*v);return eye.clone().addScaledVector(r,(h-eye.y)/r.y);};
  const upper=new T.CatmullRomCurve3([top(58,195,70),top(105,187,59),top(165,180,43),
    top(240,175,15),top(300,171,-26),top(345,166,-60)]);
  const lower=new T.CatmullRomCurve3([bottom(278,300,3.8),bottom(296,275,2.9),bottom(310,252,2.45),
    bottom(328,229,2.6),bottom(350,207,2.5),bottom(368,195,2.2)]);
  const xyz:number[]=[],rgb:number[]=[],index:number[]=[],color=new T.Color(),shade=new T.Color();
  let state=785356;const rand=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const strips=244,A=6,B=38;
  for(let i=0;i<strips;i++) {
    if(rand()<.035) continue;
    const f=(i+.18+.64*rand())/strips;
    const t0=upper.getPointAt(f), t1=lower.getPointAt(T.MathUtils.clamp(f+(rand()-.5)*.032,0,1));
    const tangent=upper.getTangentAt(f);tangent.y=0;tangent.normalize();
    const drift=(rand()-.45)*2.8,wind=(rand()-.5)*.75,phase=rand()*6.28,frequency=4+3*rand();
    const white=Math.cos((f+.12)*6.75*Math.PI+.4*Math.sin(f*12))>.30;
    const mostlyWhite=rand()<.065?!white:white;
    const palette=mostlyWhite?['#dedbd6','#eae5dd','#c9c5c6','#eeeae2']:['#a31929','#b5252b','#d12c35','#b41625','#b4212e'];
    color.set(palette[Math.floor(rand()*palette.length)]);
    const width=.32+rand()*.40,offset=xyz.length/3,short=rand()<.14 ? .79+rand()*.17 : 1;
    for(let j=0;j<=B;j++)for(let k=0;k<=A;k++){
      const t=j/B*short,s=k/A-.5,envelope=Math.sin(Math.PI*t),twist=.48*Math.sin(t*frequency+phase)+.27*Math.sin(t*13+2*phase);
      const p=t0.clone().lerp(t1,t);
      // Cloth is passed over heads: fullness near the top, loose torn tails
      // near the rail and several lengthwise ridges per sheet of fabric.
      p.addScaledVector(tangent,envelope*(drift+.4*Math.sin(t*9+phase)) + s*width*Math.cos(twist));
      p.y+=envelope*(.66+.35*Math.sin(t*11+phase)) + s*width*Math.sin(twist)
        + .09*Math.sin(s*9+t*13+phase)+.07*Math.sin(t*34+phase)*t;
      p.z-=envelope*(1.36+wind+.13*Math.cos(t*22+s*5+phase));
      const c=shade.copy(color).multiplyScalar(.86+.13*Math.cos(s*9+t*11+phase)+.045*Math.sin(t*34+phase));
      xyz.push(p.x,p.y,p.z);rgb.push(c.r,c.g,c.b);
      if(j&&k){const a=offset+j*(A+1)+k;index.push(a-A-2,a-A-1,a-1,a-A-1,a,a-1);}
    }
  }
  const g=new T.BufferGeometry();g.setIndex(index);
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  g.computeVertexNormals();
  const mesh=new T.Mesh(g,new T.MeshStandardMaterial({roughness:.96,vertexColors:true,side:T.DoubleSide}));
  mesh.name='Photo-blocked east waterfall';
  const rail=new T.Mesh(new T.TubeGeometry(upper,150,.048,6,false),new T.MeshStandardMaterial({color:'#827a70',roughness:.82}));
  mesh.add(rail);
  const pp:number[]=[],tri:number[]=[];
  for(let i=0;i<=120;i++) {
    const t=i/120,p=upper.getPointAt(t),n=upper.getTangentAt(t);
    // Narrow gangway behind the tie rail meets the existing tier.
    const outside=new T.Vector3(-n.z,0,n.x);if(outside.z<0)outside.negate();
    const a=p.clone().addScaledVector(outside,.08);a.y-=.50;
    const b=a.clone().addScaledVector(outside,1.3);b.y+=.05;
    const d=a.clone();d.y-=.63;
    for(const q of [a,b,d])pp.push(q.x,q.y,q.z);
    if(i){const k=i*3;tri.push(k-3,k-2,k,k-2,k+1,k,k-1,k-3,k+2,k-3,k,k+2);}
  }
  const deck=new T.BufferGeometry();deck.setIndex(tri);deck.setAttribute('position',new T.Float32BufferAttribute(pp,3));deck.computeVertexNormals();
  mesh.add(new T.Mesh(deck,new T.MeshStandardMaterial({color:'#8c8981',roughness:1,side:T.DoubleSide})));
  return mesh;
}
