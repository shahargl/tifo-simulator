import * as T from 'three';
import {referenceCamera} from './reference-camera';
import {photoCascade} from './photo-cascade';
import {photoFlags} from './photo-flags';

export function attachMatchDetails(scene:T.Scene) {
  const layer=scene.getObjectByName('reference: estimated daylight match');
  if (!layer) throw Error('Match daylight must be active before attaching the scene details');
  const flags=photoFlags();
  for(const name of ['east streamers','north rail flags']) {
    const old=layer.getObjectByName('reference: '+name);
    if(old) old.visible=false;
  }
  layer.add(photoCascade(),flags.group);
  const key=layer.children.find((o):o is T.DirectionalLight=>o instanceof T.DirectionalLight);
  if(key) {
    const direction=key.position.clone().sub(key.target.position).normalize();
    key.target.position.fromArray(referenceCamera.position).add(new T.Vector3(-3,-1,0));
    key.position.copy(key.target.position).addScaledVector(direction,26);
    key.castShadow=true;key.shadow.mapSize.set(1024,1024);
    Object.assign(key.shadow.camera,{left:-8,right:8,top:8,bottom:-8,near:3,far:48});
    key.shadow.camera.updateProjectionMatrix();key.shadow.normalBias=.012;
  }
  return flags.update;
}
