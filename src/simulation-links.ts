import { bodyContactRadius, DEFAULT_BODY_MARGIN } from "./body-clearance.ts";
import type { ContactDiagnostics, SimulationNode } from "./simulation-contract.ts";
import type { GraphEdge } from "./types.ts";

export type IndexedSimulationEdge={source:number;target:number;sibling:boolean;clearance:number};

export function indexSimulationEdges(nodes:readonly SimulationNode[],edges:readonly GraphEdge[],margin=DEFAULT_BODY_MARGIN):IndexedSimulationEdge[] {
  const indexes=new Map(nodes.map((node,index)=>[node.id,index]));
  const indexed=edges.flatMap(edge=>{
    const source=indexes.get(edge.source),target=indexes.get(edge.target);
    return source===undefined||target===undefined||source===target?[]:[{
      source,target,sibling:edge.relationship==="sibling",clearance:0,
    }];
  });
  refreshSiblingClearances(nodes,indexed,margin);
  return indexed;
}

export function refreshSiblingClearances(nodes:readonly SimulationNode[],edges:readonly IndexedSimulationEdge[],margin=DEFAULT_BODY_MARGIN):boolean {
  let changed=false;
  for(const edge of edges)if(edge.sibling){
    const next=Math.fround(bodyContactRadius(nodes[edge.source]!.radius,margin)+bodyContactRadius(nodes[edge.target]!.radius,margin));
    if(edge.clearance!==next){edge.clearance=next;changed=true}
  }
  return changed;
}

/** Give sibling links slack between their configured length and node contact. */
export function siblingSpringExtension(length:number,rest:number,clearance:number):number {
  const extension=length-rest;
  if(extension<=0||clearance<=rest)return extension;
  return Math.max(0,length-clearance);
}

export function recordSiblingContactPressure(nodes:readonly SimulationNode[],edges:readonly IndexedSimulationEdge[],
  distance:number,diagnostics:ContactDiagnostics):void {
  let siblingLinks=0,siblingLinksInCushion=0;
  for(const edge of edges){
    if(!edge.sibling)continue;
    siblingLinks++;
    if(edge.clearance<=distance)continue;
    const a=nodes[edge.source]!,b=nodes[edge.target]!;
    const dx=b.x-a.x,dy=b.y-a.y;
    if(dx*dx+dy*dy<edge.clearance*edge.clearance)siblingLinksInCushion++;
  }
  diagnostics.siblingLinks=siblingLinks;
  diagnostics.siblingLinksInCushion=siblingLinksInCushion;
}
