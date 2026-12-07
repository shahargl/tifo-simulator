import * as T from 'three';
import {referenceCamera,referenceRay} from './reference-camera';

/** Match the clear sightline along the near goal rather than scattering flags at
 * regular intervals. The artwork is newly drawn, not extracted from the JPEG. */
export function photoFlags() {
  const group=new T.Group();group.name='Photo-blocked rail banners';
  // Top corners and hanging depth in half-size reference pixels.
  const shapes=[[300,300,344,307,37],[566,289,604,280,33],[602,297,635,291,28],
    [632,284,661,272,32],[667,276,692,270,24],[689,268,712,255,28],[708,257,729,248,23],
    [728,248,750,239,24],[745,241,768,231,20],[763,234,784,224,21],
    [780,228,798,220,17],[796,219,813,212,16],[812,213,826,207,14]];
  const tile=192,cv=document.createElement('canvas');cv.width=tile*shapes.length;cv.height=tile;
  const c=cv.getContext('2d')!;
  const xyz:number[]=[],uv:number[]=[],ix:number[]=[],rgb:number[]=[];
  const eye=new T.Vector3(...referenceCamera.position);
  const at=(u:number,v:number,x:number)=>{
    const r=referenceRay(2*u,2*v);return eye.clone().addScaledVector(r,(x-eye.x)/r.x);};
  const white='#e6ddd0',red='#b32934',dark='#32282a';
  for(let i=0;i<shapes.length;i++){
    const [u0,v0,u1,v1,h]=shapes[i];
    c.save();c.translate(i*tile,0);c.beginPath();c.rect(0,0,tile,tile);c.clip();
    c.fillStyle=i%4===1?red:white;c.fillRect(0,0,tile,tile);
    c.lineWidth=12;c.strokeStyle=i%4===1?dark:red;c.strokeRect(5,5,tile-10,tile-10);
    c.strokeStyle=dark;c.lineWidth=3;c.strokeRect(13,13,tile-26,tile-26);
    if(i===0 || i%4===2){
      c.fillStyle=dark;c.font='bold 145px Georgia';c.textAlign='center';c.fillText(i===0?'5':'ה',96,142);
      c.fillStyle=red;c.fillRect(47,150,98,8);
    }else if(i%4===1){
      c.strokeStyle=white;c.lineWidth=5;
      for(let j=0;j<20;j++){const a=j*Math.PI/10;c.beginPath();c.moveTo(96+40*Math.cos(a),96+40*Math.sin(a));
        c.lineTo(96+124*Math.cos(a+.13),96+124*Math.sin(a+.13));c.stroke();}
      c.fillStyle=dark;c.beginPath();c.arc(96,96,44,0,Math.PI*2);c.fill();
      c.fillStyle=white;c.font='bold 28px sans-serif';c.textAlign='center';c.fillText('תל אביב',96,103);
    }else if(i%4===3){
      c.fillStyle=red;c.font='900 41px sans-serif';c.textAlign='center';c.fillText('הפועל',96,90);c.fillText('תל אביב',96,135);
    }else{
      c.fillStyle=red;c.beginPath();for(let j=0;j<10;j++){const a=j*Math.PI/5-Math.PI/2,r=j%2?25:68;
        if(!j)c.moveTo(96+r*Math.cos(a),96+r*Math.sin(a));else c.lineTo(96+r*Math.cos(a),96+r*Math.sin(a));}
      c.fill();
    }
    c.restore();
    const A=17,B=11,off=xyz.length/3,worldX=59.6+.38*Math.sin(i*1.6);
    for(let b=0;b<=B;b++)for(let a=0;a<=A;a++){
      const u=a/A,t=b/B;
      const x=u0+(u1-u0)*u+.10*h*t*Math.sin(i*.66+u*1.7);
      const y=v0+(v1-v0)*u+h*t+.06*h*Math.sin(u*6.28+i)*t+.056*h*Math.sin(u*4+i);
      const pos=at(x,y,worldX+.25*Math.sin(u*8+t*4+i)+.15*Math.sin(u*16-t*4));
      xyz.push(pos.x,pos.y,pos.z);uv.push((i+.012+.976*u)/shapes.length,1-t);
      const grey=.85+.14*Math.sin(u*8+t*4+i);rgb.push(grey,grey,grey);
      if(a&&b){const j=off+b*(A+1)+a;ix.push(j-A-2,j-A-1,j-1,j-A-1,j,j-1);}
    }
  }
  const map=new T.CanvasTexture(cv);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  const g=new T.BufferGeometry();g.setIndex(ix);g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));g.setAttribute('color',new T.Float32BufferAttribute(rgb,3));g.computeVertexNormals();
  const m=new T.MeshStandardMaterial({map,vertexColors:true,side:T.DoubleSide,roughness:.98}),clock={value:0};
  m.onBeforeCompile=sh=>{
    sh.uniforms.clock=clock;sh.vertexShader='uniform float clock;\n'+sh.vertexShader.replace('#include <begin_vertex>',
      `#include <begin_vertex>
       transformed+=normal*(.11*fract(uv.x*${shapes.length}.)*sin(clock*1.9+position.z+uv.y*3.));`);
  };
  group.add(new T.Mesh(g,m));return {group,update(t:number){clock.value=t;}};
}
