import type { ContactDiagnostics, SimulationNode } from "./simulation-contract.ts";

type Point = {x:number;y:number};
type Phase = "startup" | "settling" | "search" | "search-return" | "drag" | "continuous";
type MotionTrack = {
  id:string;index:number;last:Point;dx:number;dy:number;steps:number;reversals:number;peakStep:number;
};
type Mark = {event:string;atMs:number;count?:number};
type PhysicsStatus = {phase:Phase;warmupTicks:number;pendingArrivals:number;centerRamps:number;alphaTarget:number;wind:boolean;dragError?:number;rimRotationPxPerSecond?:number;driftAssistance?:number;driftDirection?:number;driftRecovery?:number;driftForce?:number;windImpulse?:number};

export interface WorkerPhysicsSample extends PhysicsStatus {
  atMs:number;
  windowMs:number;
  ticks:number;
  averageTickMs:number;
  peakTickMs:number;
  measuredNodes:number;
  movingNodes:number;
  averageTravel:number;
  maximumTravel:number;
  width:number;
  height:number;
  contact?:ContactDiagnostics;
  trackedMotion?:{index:number;steps:number;reversals:number;peakStep:number}[];
  marks:Mark[];
}

export class PhysicsDiagnostics {
  private lastSample?:number;
  private ticks=0;
  private totalMs=0;
  private peakMs=0;
  private marks:Mark[]=[];
  private previous=new Map<string,Point>();
  private tracking:MotionTrack[]=[];

  mark(event:string,now:number,count?:number):void {
    if(this.marks.length===16)this.marks.shift();
    this.marks.push({event,atMs:Math.round(now),count});
  }

  due(now:number,busy:boolean):boolean {
    return this.marks.length>0||this.lastSample===undefined||now-this.lastSample>=(busy?1000:6000);
  }

  recordTick(duration:number,nodes:readonly SimulationNode[]):void {
    this.ticks++;
    this.totalMs+=duration;
    this.peakMs=Math.max(this.peakMs,duration);
    for(const track of this.tracking){
      const node=nodes[track.index];
      if(!node||node.id!==track.id)continue;
      const dx=node.x-track.last.x,dy=node.y-track.last.y,step=Math.hypot(dx,dy),prior=Math.hypot(track.dx,track.dy);
      if(step>.15&&prior>.15&&dx*track.dx+dy*track.dy<-.3*step*prior)track.reversals++;
      track.steps++;
      track.peakStep=Math.max(track.peakStep,step);
      track.dx=dx;track.dy=dy;
      track.last.x=node.x;track.last.y=node.y;
    }
  }

  take(now:number,nodes:readonly SimulationNode[],status:PhysicsStatus,contact?:ContactDiagnostics):WorkerPhysicsSample {
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    let measuredNodes=0,movingNodes=0,travel=0,maximumTravel=0;
    const next=new Map<string,Point>();
    for(const {id,x,y} of nodes){
      const prior=this.previous.get(id);
      if(prior){
        const distance=Math.hypot(x-prior.x,y-prior.y);
        measuredNodes++;
        if(distance>=.5)movingNodes++;
        travel+=distance;
        maximumTravel=Math.max(maximumTravel,distance);
      }
      minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
      next.set(id,{x,y});
    }
    const rounded=(value:number)=>Math.round(value*100)/100;
    const trackedMotion=this.tracking.filter(track=>nodes[track.index]?.id===track.id && track.steps>0)
      .map(track=>({index:track.index,steps:track.steps,reversals:track.reversals,peakStep:rounded(track.peakStep)}));
    const selected=new Set(contact?.hotContacts?.flatMap(pair=>[pair.a,pair.b]));
    this.tracking=[...selected].slice(0,20).flatMap(index=>{
      const node=nodes[index];
      return node?[{id:node.id,index,last:{x:node.x,y:node.y},dx:0,dy:0,steps:0,reversals:0,peakStep:0}]:[];
    });
    const sample={
      ...status,atMs:Math.round(now),windowMs:Math.round(now-(this.lastSample??now)),
      ticks:this.ticks,averageTickMs:rounded(this.totalMs/Math.max(1,this.ticks)),peakTickMs:rounded(this.peakMs),
      measuredNodes,movingNodes,averageTravel:rounded(travel/Math.max(1,measuredNodes)),maximumTravel:rounded(maximumTravel),
      width:nodes.length?rounded(maxX-minX):0,height:nodes.length?rounded(maxY-minY):0,contact,trackedMotion,marks:this.marks,
    };
    this.lastSample=now;
    this.previous=next;
    this.marks=[];
    this.ticks=this.totalMs=this.peakMs=0;
    return sample;
  }
}
