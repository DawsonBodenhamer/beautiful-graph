import { paintedNodeRadius } from "./node-hit-area.ts";
import type { ContactDiagnostics, ContactPairSample, SimulationNode } from "./simulation-contract.ts";

type Pair = {a:number;b:number;before:number;after:number;correction:number;corrections:number};

export class ContactSampler {
  private pairs=new Map<number,Pair>();
  private nodes:readonly SimulationNode[];

  constructor(nodes:readonly SimulationNode[]){this.nodes=nodes}

  private pair(a:number,b:number):Pair {
    const first=Math.min(a,b),second=Math.max(a,b),key=first*this.nodes.length+second;
    let pair=this.pairs.get(key);
    if(!pair)this.pairs.set(key,pair={a:first,b:second,before:0,after:0,correction:0,corrections:0});
    return pair;
  }

  record(a:number,b:number,distance:number,correction:number):void {
    const pair=this.pair(a,b);
    const overlap=paintedNodeRadius(this.nodes[a]!.radius+this.nodes[b]!.radius)-distance;
    pair.before=Math.max(pair.before,overlap);
    pair.correction+=correction;
    if(correction>.001)pair.corrections++;
  }

  finish(diagnostics:ContactDiagnostics):void {
    const ordered=this.nodes.map((node,index)=>({node,index,radius:paintedNodeRadius(node.radius)}))
      .sort((a,b)=>a.node.x-b.node.x);
    const largest=ordered.reduce((max,item)=>Math.max(max,item.radius),0);
    let count=0,deepest=0;
    for(let i=0;i<ordered.length;i++){
      const a=ordered[i]!,reach=a.radius+largest;
      for(let j=i+1;j<ordered.length;j++){
        const b=ordered[j]!,dx=b.node.x-a.node.x;
        if(dx>=reach)break;
        const dy=b.node.y-a.node.y,radius=a.radius+b.radius,distanceSquared=dx*dx+dy*dy;
        if(distanceSquared>=radius*radius)continue;
        const overlap=radius-Math.sqrt(distanceSquared);
        if(overlap<.025)continue;
        this.pair(a.index,b.index).after=overlap;
        count++;
        deepest=Math.max(deepest,overlap);
      }
    }
    diagnostics.remainingPaintedPairs=count;
    diagnostics.deepestRemainingPaintedOverlap=deepest;
    const pairs=[...this.pairs.values()];
    const deepestPairs=pairs.filter(pair=>pair.after>0).sort((a,b)=>b.after-a.after).slice(0,6);
    const mostCorrected=pairs.filter(pair=>pair.correction>0).sort((a,b)=>b.correction-a.correction).slice(0,6);
    const selected=new Set([...deepestPairs,...mostCorrected]);
    diagnostics.hotContacts=Array.from(selected,(pair):ContactPairSample=>{
      const a=this.nodes[pair.a]!,b=this.nodes[pair.b]!;
      return {...pair,x:(a.x+b.x)/2,y:(a.y+b.y)/2,radiusA:paintedNodeRadius(a.radius),radiusB:paintedNodeRadius(b.radius)};
    });
  }
}
