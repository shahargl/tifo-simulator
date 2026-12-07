import {Box3, Frustum, Matrix4, Vector3, type Camera} from 'three';

/** Coarse static bounds include the whole animated fan, not just the seat centre.
 * The logical population/seat indices are independent of the current render lists. */
export class VisibleCells {
  private cells: {slots:number[]; box:Box3; visible:boolean}[]=[];
  private readonly frustum=new Frustum();
  private readonly clip=new Matrix4();
  private previous:Matrix4 | undefined;
  private clipped=false;
  private fresh=true;

  reset(matrices:Float32Array) {
    const map=new Map<string,{slots:number[];box:Box3;visible:boolean}>();
    const pos=new Vector3();
    for(let i=0;i<matrices.length;i+=16){
      pos.fromArray(matrices,i+12);
      const key=`${Math.floor(pos.x/8)}:${Math.floor(pos.y/5)}:${Math.floor(pos.z/8)}`;
      let bin=map.get(key);
      if(!bin){bin={slots:[],box:new Box3(),visible:true};map.set(key,bin);}
      bin.slots.push(i/16);bin.box.expandByPoint(pos);
    }
    this.cells=[...map.values()];
    for(const c of this.cells){
      c.box.min.add(new Vector3(-2,-1,-2));c.box.max.add(new Vector3(2,3.8,2));
    }
    this.fresh=true;this.previous=undefined;
  }
  /** Repack instance streams only when a cell actually crosses a frustum plane. */
  update(camera?:Camera) {
    const fresh=this.fresh;this.fresh=false;
    if(camera) {
      this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      if(this.clipped&&!fresh&&this.previous?.equals(this.clip)) return false;
      (this.previous??=new Matrix4()).copy(this.clip);
      this.frustum.setFromProjectionMatrix(this.clip);
    }else if(!this.clipped&&!fresh)return false;
    this.clipped=!!camera;
    let changed=fresh;
    for(const c of this.cells){
      const visible=!camera||this.frustum.intersectsBox(c.box);
      if(c.visible!==visible){c.visible=visible;changed=true;}
    }
    return changed;
  }
  forEachVisible(fn:(slot:number)=>void) {
    for(const c of this.cells)if(c.visible)for(const slot of c.slots)fn(slot);
  }
}
