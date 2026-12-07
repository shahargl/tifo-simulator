import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import type {BlockingMark} from './photo-blocking';

/** Two candid beats visible from this angle: checking a phone and filming
 * the opposite stand. World-space two-bone reach keeps wrist and prop together. */
export function photoPhones(group:T.Group,marks:readonly BlockingMark[]) {
  const shell=new RoundedBoxGeometry(.068,.137,.009,2,.005);
  const glass=new T.PlaneGeometry(.061,.126);
  const frame=new T.MeshStandardMaterial({color:'#3c3536',roughness:.65});
  const screen=new T.MeshStandardMaterial({color:'#3d414c',roughness:.20,metalness:.18});
  const jobs:(()=>void)[]=[];
  const a=new T.Vector3(),e=new T.Vector3(),w=new T.Vector3(),goal=new T.Vector3(),
    axis=new T.Vector3(),pole=new T.Vector3(),desired=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3();
  const local=new T.Quaternion(),world=new T.Quaternion(),rot=new T.Quaternion();
  function pointBone(b:T.Object3D,child:T.Object3D,from:T.Vector3,to:T.Vector3) {
    child.getWorldPosition(u).sub(from).normalize();v.subVectors(to,from).normalize();
    rot.setFromUnitVectors(u,v);b.getWorldQuaternion(world).premultiply(rot);
    b.parent!.getWorldQuaternion(local).invert();b.quaternion.copy(local.multiply(world));
  }
  for(const {key,mark} of marks) {
    if (!mark.phone) continue;
    const root=group.getObjectByName(key),chest=root?.getObjectByName('Chest'),head=root?.getObjectByName('Head'),
      arm=root?.getObjectByName('RightUpperArm'),elbow=root?.getObjectByName('RightLowerArm'),hand=root?.getObjectByName('RightHand');
    if (!chest||!head||!arm||!elbow||!hand) continue;
    const phone=new T.Mesh(shell,frame),pane=new T.Mesh(glass,screen);
    pane.position.z=-.0049;pane.rotation.y=Math.PI;phone.add(pane);hand.add(phone);
    phone.castShadow=true;
    const record=mark.phone==='record';
    jobs.push(()=>{
      head.rotateX(record?.025:.23);
      arm.getWorldPosition(a);elbow.getWorldPosition(e);hand.getWorldPosition(w);
      const upper=a.distanceTo(e),lower=e.distanceTo(w);
      goal.set(-.10,record?.19:-.055,record?.365:.29);chest.localToWorld(goal);
      axis.subVectors(goal,a);
      const d=Math.min(upper+lower-.005,Math.max(Math.abs(upper-lower)+.005,axis.length()));
      axis.normalize();goal.copy(a).addScaledVector(axis,d);
      pole.set(-.43,-.54,-.22).applyQuaternion(chest.getWorldQuaternion(world));
      pole.addScaledVector(axis,-pole.dot(axis)).normalize();
      const t=(upper*upper-lower*lower+d*d)/(2*d);
      desired.copy(a).addScaledVector(axis,t).addScaledVector(pole,Math.sqrt(Math.max(0,upper*upper-t*t)));
      pointBone(arm,elbow,a,desired);elbow.getWorldPosition(e);pointBone(elbow,hand,e,goal);
      chest.getWorldQuaternion(world);rot.setFromEuler(new T.Euler(record?-.05:-.47,record?-.02:-.18,.06));
      world.multiply(rot);hand.getWorldQuaternion(local).invert();phone.quaternion.copy(local.multiply(world));
      phone.position.set(0,-.045,.012);phone.translateY(.053);
    });
  }
  return {update(){for(const job of jobs)job();},dispose(){for(const o of [shell,glass,frame,screen])o.dispose();}};
}
