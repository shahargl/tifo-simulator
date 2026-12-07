import * as T from 'three';
import {referenceCamera as shot,referenceRay} from './reference-camera';
export {referenceCamera as photoPreset} from './reference-camera';

export function photoFrame(w:number,h:number) {
  const width=Math.min(w,h*shot.aspect),height=width/shot.aspect;
  return {x:(w-width)/2,y:(h-height)/2,width,height};
}

/**
 * Draw just the three sectors visible in this crop. A full cubemap renders
 * the stand behind us as well and the back of the sky twice. Reproject the
 * sectors through the same calibrated lens while orbiting, not just at reset.
 */
export function makePhotoLens() {
  const p=shot.panorama;
  const pivot=new T.PerspectiveCamera();
  pivot.position.fromArray(shot.position);pivot.lookAt(...shot.target);
  const inv=pivot.quaternion.clone().invert();
  const f=referenceRay(p.centerX,p.centerY),r=referenceRay(p.centerX+1,p.centerY);
  r.addScaledVector(f,-r.dot(f)).normalize();
  const u=new T.Vector3().crossVectors(r,f);
  const basis=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(r,u,f.clone().negate()));
  const angle=p.width/p.focalPx/3;
  const tanX=Math.tan(angle/2)*1.007;
  const ymax=Math.sinh(p.centerY/p.focalPx)/Math.cos(angle/2)*1.005;
  const ymin=Math.sinh((p.centerY-p.height)/p.focalPx)/Math.cos(angle/2)*1.005;
  const cams=[-angle,0,angle].map(a=>({
    camera:new T.PerspectiveCamera(),rot:new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-a),
  }));
  const target=new T.WebGLRenderTarget(3,1,{type:T.HalfFloatType,samples:2,depthBuffer:true});
  const mat=new T.ShaderMaterial({
    depthWrite:false,depthTest:false,
    uniforms:{image:{value:target.texture},params:{value:new T.Vector4(angle,tanX,ymin,ymax)},
      optical:{value:new T.Vector3(p.width/p.focalPx,p.height/p.focalPx,p.centerY/p.focalPx)}},
    vertexShader:`varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`uniform sampler2D image;uniform vec4 params;uniform vec3 optical;varying vec2 v;
      void main(){
        float lon=(v.x-.5)*optical.x, tile=min(2.,floor(v.x*3.));
        float d=lon-(tile-1.)*params.x;
        float s=optical.z-(1.-v.y)*optical.y;
        float Y=.5*(exp(s)-exp(-s))/cos(d);
        vec2 uv=vec2((tile+.5+.5*tan(d)/params.y)/3.,(Y-params.z)/(params.w-params.z));
        gl_FragColor=texture2D(image,uv);
        #include <tonemapping_fragment>
        // Shadows in the JPEG retain colour/detail. A mild camera-wide toe
        // and chroma compression avoids solid black hair and electric-red kits.
        float l=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
        gl_FragColor.rgb=mix(vec3(l),gl_FragColor.rgb,.88)+.0035*(1.-smoothstep(.0,.19,l));
        #include <colorspace_fragment>
      }`,
  });
  const geo=new T.PlaneGeometry(2,2),quad=new T.Mesh(geo,mat);
  quad.frustumCulled=false;const post=new T.Scene();post.add(quad);
  const ortho=new T.OrthographicCamera(-1,1,1,-1,0,1),size=new T.Vector2();
  return {
    ray(x:number,y:number,master:T.PerspectiveCamera) {
      return referenceRay(x,y).applyQuaternion(inv).applyQuaternion(master.quaternion);
    },
    render(renderer:T.WebGLRenderer,scene:T.Scene,master:T.PerspectiveCamera,contain=false) {
      renderer.getDrawingBufferSize(size);
      const box=contain?photoFrame(size.x,size.y):{x:0,y:0,width:size.x,height:size.y};
      const tile=Math.max(1,Math.ceil(box.width/3)),h=Math.max(1,Math.ceil(box.height*1.12));
      if (target.width!==tile*3||target.height!==h) target.setSize(tile*3,h);
      const previous=renderer.getRenderTarget(),auto=renderer.shadowMap.autoUpdate;
      for (let i=0;i<3;i++){
        const {camera,rot}=cams[i], n=master.near;
        camera.position.copy(master.position);
        camera.quaternion.copy(master.quaternion).multiply(inv).multiply(basis).multiply(rot);
        camera.near=n;camera.far=master.far;
        camera.projectionMatrix.makePerspective(-tanX*n,tanX*n,ymax*n,ymin*n,n,master.far);
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        target.viewport.set(tile*i,0,tile,h);target.scissor.copy(target.viewport);target.scissorTest=true;
        renderer.setRenderTarget(target);renderer.setViewport(i*tile,0,tile,h);renderer.setScissor(i*tile,0,tile,h);
        renderer.setScissorTest(true);
        renderer.shadowMap.autoUpdate=auto && i===0;
        renderer.render(scene,camera);
      }
      renderer.setRenderTarget(previous);renderer.setScissorTest(false);
      const ratio=renderer.getPixelRatio();
      renderer.setViewport(0,0,size.x/ratio,size.y/ratio);
      if(contain) {
        const old=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
        renderer.setClearColor(0x171719,1);renderer.clear();renderer.setClearColor(old,alpha);
        renderer.setScissor(box.x/ratio,box.y/ratio,box.width/ratio,box.height/ratio);
        renderer.setScissorTest(true);
        renderer.setViewport(box.x/ratio,box.y/ratio,box.width/ratio,box.height/ratio);
      }
      renderer.shadowMap.autoUpdate=auto;
      renderer.render(post,ortho);
      if(contain) {
        renderer.setScissorTest(false);renderer.setViewport(0,0,size.x/ratio,size.y/ratio);
      }
    },
    dispose(){geo.dispose();mat.dispose();target.dispose();},
  };
}
