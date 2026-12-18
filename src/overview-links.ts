import { Container, MeshSimple, Texture } from "pixi.js";

// Four vertices per line. Keep each batch comfortably within 16-bit indices.
const CAPACITY=4096;

function createBatch(tint:number,alpha:number){
  const vertices=new Float32Array(CAPACITY*8);
  const indices=new Uint32Array(CAPACITY*6);
  for(let i=0;i<CAPACITY;i++){
    const a=i*4;
    indices.set([a,a+1,a+2,a,a+2,a+3],i*6);
  }
  const mesh=new MeshSimple({texture:Texture.WHITE,vertices,indices,uvs:new Float32Array(vertices.length)});
  mesh.eventMode="none";
  mesh.autoUpdate=false;
  mesh.tint=tint;
  mesh.alpha=alpha;
  return {mesh,vertices,used:0};
}

/** Same square-ended straight lines as the sprite path, in world coordinates. */
class LineBatch {
  readonly layer=new Container();
  private batches:ReturnType<typeof createBatch>[]=[];
  private count=0;

  private readonly tint:number;
  private readonly alpha:number;

  constructor(tint:number,alpha:number){
    this.tint=tint;
    this.alpha=alpha;
    this.layer.eventMode="none";
    this.layer.visible=false;
  }

  begin(){this.count=0}

  line(x:number,y:number,x2:number,y2:number,width:number){
    const dx=x2-x,dy=y2-y,length=Math.sqrt(dx*dx+dy*dy);
    if(length===0||width<=0)return;
    const i=Math.floor(this.count/CAPACITY);
    let batch=this.batches[i];
    if(!batch){
      batch=createBatch(this.tint,this.alpha);
      this.batches.push(batch);
      this.layer.addChild(batch.mesh);
    }
    const v=batch.vertices,j=(this.count++%CAPACITY)*8;
    const scale=width*.5/length,nx=-dy*scale,ny=dx*scale;
    v[j]=x-nx;v[j+1]=y-ny;
    v[j+2]=x2-nx;v[j+3]=y2-ny;
    v[j+4]=x2+nx;v[j+5]=y2+ny;
    v[j+6]=x+nx;v[j+7]=y+ny;
  }

  finish(){
    this.layer.visible=this.count>0;
    for(let i=0;i<this.batches.length;i++){
      const b=this.batches[i]!;
      const used=Math.max(0,Math.min(CAPACITY,this.count-i*CAPACITY))*8;
      b.mesh.visible=used>0;
      if(!used)continue;
      // Collapse leftover triangles when zooming, filtering or removing links.
      if(used<b.used)b.vertices.fill(0,used,b.used);
      b.used=used;
      b.mesh.geometry.getBuffer("aPosition").update();
    }
  }

  destroy(){
    for(const {mesh} of this.batches){
      const geometry=mesh.geometry;
      mesh.destroy();
      geometry.destroy(true);
    }
    this.batches=[];
    this.layer.destroy();
  }
}

// The focused overlay sits outside the blurred world. Background lines have
// just three styles while no search, arrows, lens or visibility fade is active.
export class OverviewLinks {
  private readonly distant=new LineBatch(0x334455,.32);
  private readonly adjacent=new LineBatch(0x334455,.32);
  private readonly normal=new LineBatch(0x668899,.32);
  private readonly highlight=new LineBatch(0x7da8b8,.42);
  readonly layer=new Container();
  readonly focused=this.highlight.layer;
  private readonly batches=[this.distant,this.adjacent,this.normal,this.highlight];

  constructor(){
    this.layer.eventMode="none";
    this.layer.visible=false;
    this.layer.addChild(this.distant.layer,this.adjacent.layer,this.normal.layer);
  }

  begin(active:boolean,progress:number){
    this.layer.visible=true;
    this.layer.alpha=active?1-progress*.88:1;
    this.distant.layer.alpha=1-progress*.85;
    this.focused.alpha=active?progress:0;
    for(const batch of this.batches)batch.begin();
  }

  line(x:number,y:number,x2:number,y2:number,width:number,active:boolean,related:boolean,dimmed:boolean){
    const batch=related?this.normal:dimmed?this.distant:this.adjacent;
    batch.line(x,y,x2,y2,width);
    if(active&&related)this.highlight.line(x,y,x2,y2,width);
  }

  finish(){for(const batch of this.batches)batch.finish()}
  hide(){this.layer.visible=this.focused.visible=false}
  destroy(){
    for(const batch of this.batches)batch.destroy();
    this.layer.destroy();
  }
}
