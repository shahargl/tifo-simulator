import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { JOINT } from './body';
import type { DrumStation } from './drumline-placement';

const v = () => new T.Vector3(), up = new T.Vector3(0,1,0);
const FELT = .035, BEATER = .255;
const smooth=(x:number)=>x*x*(3-2*x);
const aim=(side:number,e:number,out:T.Vector3)=>out.set(-side*.42*Math.cos(e),Math.sin(e),Math.sqrt(1-.42**2)*Math.cos(e));
export function instrument(s: DrumStation) {
  const tilt = s.tilt ?? .065, radius = s.radius ?? .285;
  return {
    radius, depth:s.depth ?? .50, tilt, shell:s.shell ?? '#282629', skin:s.head ?? '#c0baad', spurs:s.spurs??true,
    head:new T.Vector3(0,s.headY ?? .99,s.headZ ?? .405),
    normal:new T.Vector3(0,Math.cos(tilt),Math.sin(tilt)),
    tangent:new T.Vector3(0,-Math.sin(tilt),Math.cos(tilt)),
  };
}
type Instrument = ReturnType<typeof instrument>;

/** +Y at the player's feet, +Z toward the pitch. Targets, percussion and
 * skinning share THIS frame, including when a seat's size/yaw is changed. */
export function strokeBuffer() {
  return {shoulder:v(), elbow:v(), grip:v(), tip:v(), axis:v(), lift:0};
}
export type Stroke = ReturnType<typeof strokeBuffer>;
const dir=v(), hint=v(), delta=v();
const [sx,sy,sz]=JOINT.shoulder, [ex,ey,ez]=JOINT.elbow;
export const restGrip = [JOINT.wrist[0],JOINT.wrist[1]-.06,JOINT.wrist[2]+.005] as const;
const [gx,gy,gz]=restGrip;
const a=Math.hypot(sx-ex,sy-ey,sz-ez), b=Math.hypot(gx-ex,gy-ey,gz-ez);

/** One arm cycle per two hits. Quick rebound, slower recovery, then a short
 * downswing. At phase zero the PAD SURFACE (not its centre) meets the head. */
export function sampleStroke(d: Instrument, side: number, cycle: number, out: Stroke) {
  const f=cycle-Math.floor(cycle);
  const lift=f<.26 ? .68*smooth(f/.26) : f<.77 ? .68+.32*smooth((f-.26)/.51) : 1-smooth((f-.77)/.23);
  out.lift=lift;
  const elevation=-.43+1.40*lift;
  out.tip.copy(d.head).addScaledVector(d.normal,FELT).addScaledVector(d.tangent,.015);
  out.tip.x=side*d.radius*.33;
  out.grip.copy(out.tip).addScaledVector(aim(side,-.43,dir),-BEATER);
  out.grip.x+=side*.025*lift; out.grip.y+=.14*lift; out.grip.z-=.015*lift;
  out.tip.copy(out.grip).addScaledVector(aim(side,elevation,out.axis),BEATER);

  // Two links with fixed lengths. The shoulder comes forward/up a little
  // during recovery. The elbow bends OUT and down, not through the ribs.
  out.shoulder.set(side*sx,sy+.015*lift,sz+.016*lift);
  delta.copy(out.grip).sub(out.shoulder);
  const distance=T.MathUtils.clamp(delta.length(),Math.abs(a-b)+1e-5,a+b-1e-5);
  dir.copy(delta).normalize();
  // Keep the elbows near the waist in the crowded row. Rolling them far
  // outward makes the upper arm enter the neighbouring ticket's torso.
  hint.set(side*.27,-.67,-.85).addScaledVector(dir,-hint.dot(dir)).normalize();
  const along=(a*a-b*b+distance*distance)/(2*distance);
  out.elbow.copy(out.shoulder).addScaledVector(dir,along).addScaledVector(hint,Math.sqrt(Math.max(0,a*a-along*along)));
  return out;
}

function paint(g:T.BufferGeometry, color:string) {
  const c=new T.Color(color), attr=new Float32Array(g.getAttribute('position').count*3);
  for(let i=0;i<attr.length;i+=3)c.toArray(attr,i);
  g.setAttribute('color',new T.BufferAttribute(attr,3));
  g.deleteAttribute('uv');
  return g;
}
function rod(a:T.Vector3,b:T.Vector3,r:number,r2=r,n=6) {
  const g=new T.CylinderGeometry(r2,r,a.distanceTo(b),n);
  g.applyQuaternion(new T.Quaternion().setFromUnitVectors(up,v().subVectors(b,a).normalize()));
  return g.translate((a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);
}
function weld(parts:T.BufferGeometry[]) {
  const g=mergeGeometries(parts)!;
  for(const p of parts)p.dispose();
  return g;
}

/** Curved paper on the shell, not a floating tangent plane. */
function label(r:number,theta:number,width:number,y:number,height:number,slant=0) {
  const g=new T.PlaneGeometry(width,height,4,1),p=g.getAttribute('position');
  for(let i=0;i<p.count;i++){
    const x=p.getX(i), a=theta+x/r;
    p.setXYZ(i,r*Math.sin(a),y+p.getY(i)+x*slant,r*Math.cos(a));
  }
  g.computeVertexNormals();return g;
}

/** One mesh including instrument fittings. No shoulder harness was resolved
 * in the close-up; narrow portable spurs are an estimate below the obscured
 * lower shell, not a rail attachment or a permanent riser. */
export function buildDrum(d:Instrument) {
  const {radius:r, depth:h}=d, parts:T.BufferGeometry[]=[];
  const add=(g:T.BufferGeometry,col:string)=>parts.push(paint(g,col));
  const cyl=(radius:number,height:number,y:number,n=32,open=false) =>
    new T.CylinderGeometry(radius,radius,height,n,1,open).translate(0,y,0);
  const hoop=(radius:number,wire:number,y:number) =>
    new T.TorusGeometry(radius,wire,6,36).rotateX(-Math.PI/2).translate(0,y,0);
  add(cyl(r,h,-h/2,32,true),d.shell);
  add(cyl(r,.009,-.0045),d.skin);
  add(cyl(r,.007,-h+.0035),'#c4bfb4');
  for(const [offset,sign] of [[0,-1],[-h,1]]) {
    add(cyl(r+.005,.028,offset+sign*.012,32,true),'#6b6964');
    add(hoop(r+.007,.008,offset-sign*.006),'#c6c5ba');
    add(hoop(r-.007,.005,offset-sign*.009),'#94918b');
    add(cyl(r+.001,.008,offset+sign*.057,32,true),'#312f30');
  }
  // Tie rods and cast lug casings stand clear of the lacquer; each has a
  // tension key at the hoop, visible in silhouette as well as head-on.
  for(let i=0;i<10;i++) {
    const theta=i*Math.PI/5, x=Math.cos(theta)*(r+.012), z=Math.sin(theta)*(r+.012);
    add(rod(new T.Vector3(x,-h+.024,z),new T.Vector3(x,-.018,z),.0042),'#c7c7c2');
    add(new T.BoxGeometry(.020,.080,.016).rotateY(-theta).translate(x,-h/2,z),'#565957');
    for (const y of [-.025,-h+.025]) add(cyl(.010,.022,y,6).translate(x,0,z),'#adafa9');
  }
  // Irregular red/cream sticker blocks as in the home shell crop. Not a
  // transcription of the lettering or invented sponsor/club insignia.
  for(const [angle,y,w,ht,slant] of [[-.94,-.20,.073,.06,.22],[-.35,-.32,.08,.063,-.12],
    [.25,-.145,.096,.084,.03],[.96,-.24,.072,.054,-.24],[1.44,-.13,.052,.044,.12]]) {
    add(label(r+.0013,angle,w,y,ht,slant),'#e7dacc');
    add(label(r+.0022,angle,w*.85,y,ht*.79,slant),'#a32236');
    add(label(r+.003,angle,w*.59,y+.008,ht*.27,slant),'#e8dacb');
  }
  const shell=weld(parts).rotateX(d.tilt).translate(d.head.x,d.head.y,d.head.z);
  if(!d.spurs)return shell;
  const kit=[shell];
  for (const a of [-1.25,1.25,Math.PI]) {
    const top=new T.Vector3(Math.sin(a)*(r+.008),-h+.10,Math.cos(a)*(r+.008))
      .applyAxisAngle(new T.Vector3(1,0,0),d.tilt).add(d.head);
    const foot=new T.Vector3(top.x+.047*Math.sin(a),.018,top.z+.039*Math.cos(a));
    kit.push(paint(rod(top,foot,.008),'#5f6361'),
      paint(new T.CylinderGeometry(.013,.018,.026,8).translate(foot.x,foot.y-.004,foot.z),'#2d2b2b'));
  }
  return weld(kit);
}

/** Origin at the closed palm; local +Y along the stick. The felt centre and
 * radius MUST match sampleStroke(), so changing sizes can't fake a hit. */
export function buildMallet() {
  const p=(y:number)=>new T.Vector3(0,y,0);
  return weld([
    paint(rod(p(-.063),p(BEATER-.015),.0095,.008),'#373334'),
    paint(rod(p(-.052),p(.033),.011),'#292727'),
    paint(rod(p(BEATER-.051),p(BEATER-.023),.012,.013),'#504b4a'),
    paint(new T.SphereGeometry(FELT,12,8).translate(0,BEATER,0),'#28292c'),
  ]);
}
