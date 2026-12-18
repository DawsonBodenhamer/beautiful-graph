import {Buffer, BufferUsage, Geometry, Mesh, Shader, type Texture} from "pixi.js";
import {GLOW_CORE_CONTACT, GLOW_EDGE_STEPS, GLOW_NOISE_LEVELS} from "./node-glow.ts";

// The two quads per instance preserve the normal sprite order: halo, then core.
// Coordinates, atlas frames, colors and opacity come from the same CPU styling.
const vertex=`
  in vec2 aPosition;
  in float aCore;
  in vec4 aCircle;
  in vec4 aFrame;
  in vec4 aTint;
  uniform mat3 uProjectionMatrix;
  uniform mat3 uWorldTransformMatrix;
  uniform mat3 uTransformMatrix;
  out vec2 vUV;
  out vec4 vColor;
  out float vCore;
  void main(){
    vec2 uv=aPosition*.5+.5;
    vec2 offset=aPosition*aCircle.w;
    vCore=aCore;
    if(aCore>.5){
      vUV=uv;
      vColor=vec4(aFrame.w);
    }else{
      vUV=(aFrame.xy+uv)/vec2(${GLOW_EDGE_STEPS}.0,${GLOW_NOISE_LEVELS}.0);
      vColor=vec4(aTint.rgb*aTint.a,aTint.a);
      float c=cos(aFrame.z),s=sin(aFrame.z);
      offset=mat2(c,s,-s,c)*aPosition*aCircle.z;
    }
    vec3 pos=uProjectionMatrix*uWorldTransformMatrix*uTransformMatrix*vec3(aCircle.xy+offset,1.);
    gl_Position=vec4(pos.xy,0.,1.);
  }
`;
const fragment=`
  in vec2 vUV;
  in vec4 vColor;
  in float vCore;
  uniform sampler2D uAtlas;
  uniform sampler2D uCore;
  out vec4 finalColor;
  void main(){
    finalColor=(vCore>.5?texture(uCore,vUV):texture(uAtlas,vUV))*vColor;
  }
`;

const STRIDE=12;
export class OverviewGlow {
  readonly mesh:Mesh<Geometry,Shader>;
  private data=new Float32Array(STRIDE*1024);
  private phases=new Float32Array(1024);
  private readonly attributes=new Buffer({data:this.data,usage:BufferUsage.VERTEX|BufferUsage.COPY_DST});
  private used=0;
  private time=0;
  private animated=false;

  constructor(atlas:Texture,core:Texture){
    const instance=(offset:number)=>({buffer:this.attributes,stride:STRIDE*4,offset:offset*4,format:"float32x4" as const,instance:true});
    const geometry=new Geometry({
      attributes:{
        aPosition:{buffer:new Float32Array([-1,-1,1,-1,1,1,-1,1,-1,-1,1,-1,1,1,-1,1]),format:"float32x2"},
        aCore:{buffer:new Float32Array([0,0,0,0,1,1,1,1]),format:"float32"},
        aCircle:instance(0),aFrame:instance(4),aTint:instance(8),
      },
      indexBuffer:new Uint16Array([0,1,2,0,2,3,4,5,6,4,6,7]),
    });
    const shader=Shader.from({gl:{vertex,fragment},resources:{uAtlas:atlas.source,uCore:core.source}});
    this.mesh=new Mesh({geometry,shader});
    this.mesh.eventMode="none";
    this.mesh.visible=false;
  }
  begin(capacity:number){
    if(this.phases.length<capacity){
      this.phases=new Float32Array(capacity);
      this.data=new Float32Array(capacity*STRIDE);
      this.attributes.data=this.data;
    }
    this.used=0;
    this.animated=false;
  }
  add(x:number,y:number,diameter:number,radius:number,frame:number,noise:number,phase:number,tint:number,opacity:number,coreAlpha:number){
    const j=this.used*STRIDE,d=this.data;
    this.phases[this.used++]=phase;
    d[j]=x;d[j+1]=y;d[j+2]=diameter*.5;d[j+3]=radius/GLOW_CORE_CONTACT;
    d[j+4]=frame;d[j+5]=noise;d[j+6]=this.angle(phase,noise);d[j+7]=coreAlpha;
    d[j+8]=(tint>>16&255)/255;d[j+9]=(tint>>8&255)/255;d[j+10]=(tint&255)/255;d[j+11]=opacity;
    if(noise)this.animated=true;
  }
  finish(){
    this.mesh.geometry.instanceCount=this.used;
    this.mesh.visible=this.used>0;
    if(this.used)this.attributes.update(this.used*STRIDE*4);
  }
  private angle(phase:number,noise:number){
    return noise&&this.time?phase+.23*Math.sin(this.time*.00135+phase):phase;
  }
  twinkle(now:number){
    if(!this.animated)return false;
    this.time=now;
    for(let i=0;i<this.used;i++){
      const j=i*STRIDE;
      this.data[j+6]=this.angle(this.phases[i]!,this.data[j+5]!);
    }
    this.attributes.update(this.used*STRIDE*4);
    return true;
  }
  destroy(){
    const {geometry,shader}=this.mesh;
    this.mesh.destroy();geometry.destroy(true);shader?.destroy(false);
  }
}
