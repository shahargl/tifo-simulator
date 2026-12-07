import * as T from 'three';
import type { SeatStore } from '../geometry/seatplan';
import type {createStage} from '../render/scene';
import {referenceCamera} from '../../labs/fan-engine/reference-camera';
import {makePhotoLens, photoFrame} from '../../labs/fan-engine/photo-preset';
import {streamerMark} from './streamer-mark';

/** A panoramic lens on the live scene. No crowd, stadium, tifo, weather or lights are owned here. */
export function createPhotoCamera(stage:ReturnType<typeof createStage>,store:SeatStore,seats:T.InstancedMesh) {
  const {scene,camera,renderer,controls}=stage;
  const mark=streamerMark(store)??referenceCamera;
  const eye=new T.Vector3(...mark.position),direction=new T.Vector3(...mark.target).sub(eye).normalize();
  const lens=makePhotoLens(),raycaster=new T.Raycaster();
  let active=false,playing=false,time=7;
  const lastEye=new T.Vector3(),lastRotation=new T.Quaternion(),size=new T.Vector2(),lastSize=new T.Vector2();
  let lastRevision=-1,lastTime=NaN;
  function reset(){
    controls.enableDamping=false;controls.update();controls.enableDamping=true;
    camera.up.set(0,1,0);camera.position.copy(eye);
    controls.target.copy(eye).addScaledVector(direction,4);camera.near=.045;camera.fov=referenceCamera.vfov;
    camera.updateProjectionMatrix();controls.update();stage.resetNav();
    lastRevision=-1;
  }
  return {
    get active(){return active;},get playing(){return playing;},get time(){return time;},
    activate(){active=true;playing=false;time=7;reset();},
    deactivate(){active=false;playing=false;camera.near=.3;camera.updateProjectionMatrix();stage.resetNav();},
    reset,togglePlay(){return playing=!playing;},
    restorePlayback(t:number,run:boolean){time=t;playing=run;},
    tick(dt:number){if(playing)time+=Math.min(.10,dt);return time;},
    draw(revision:number){
      renderer.getDrawingBufferSize(size);
      if(revision===lastRevision && lastTime===time && lastEye.distanceToSquared(camera.position)<1e-12 &&
          lastRotation.angleTo(camera.quaternion)<1e-7 && lastSize.equals(size))return;
      lens.render(renderer,scene,camera,true);
      lastEye.copy(camera.position);lastRotation.copy(camera.quaternion);lastSize.copy(size);
      lastRevision=revision;lastTime=time;
    },
    pick(x:number,y:number) {
      const r=renderer.domElement.getBoundingClientRect(),box=photoFrame(r.width,r.height);
      const u=(x-r.left-box.x)/box.width,v=(y-r.top-box.y)/box.height;
      if(u<0||u>1||v<0||v>1)return;
      raycaster.set(camera.position,lens.ray(u*2048,v*932,camera));
      return raycaster.intersectObject(seats,false)[0]?.instanceId;
    },
  };
}
export type PhotoCamera=ReturnType<typeof createPhotoCamera>;
