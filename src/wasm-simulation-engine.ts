import { indexSimulationEdges, recordSiblingContactPressure, refreshSiblingClearances, type IndexedSimulationEdge } from "./simulation-links.ts";
import { DEFAULT_BODY_MARGIN, resolveBodyContacts } from "./body-clearance.ts";
import type {GraphEdge,GraphForces} from "./types.ts";
import type {WorkerNode} from "./worker-protocol.ts";
import {WASM_ABI_VERSION,applySearchBoundary,searchAdjustedForces,toSimulationForces,type SearchForces,type SimulationControls,type SimulationEngine,type SimulationForces,type SimulationNode} from "./simulation-contract.ts";

const NODE_WIDTH=10,LINK_WIDTH=3;
type WasmExports={memory:WebAssembly.Memory;bg_abi_version:()=>number;bg_reserve_nodes:(count:number)=>number;bg_reserve_links:(count:number)=>number;bg_tick:(nodes:number,links:number,alpha:number,center:number,charge:number,link:number,distance:number,aspect:number,x:number,y:number,inverseX:number,inverseY:number,impulse:number,phaseX:number,phaseY:number)=>number;bg_validate_finite:(nodes:number)=>number};
export type WasmSource=ArrayBuffer|Uint8Array|WebAssembly.Module;

export class WasmSimulationEngine implements SimulationEngine{
  readonly kind="wasm" as const;
  private nodes:SimulationNode[]=[];
  private edges:IndexedSimulationEdge[]=[];
  private contactMargin = DEFAULT_BODY_MARGIN;
  private forces:SimulationForces={center:.1,charge:-1000,link:1,distance:250,aspect:1};
  private readonly wasm:WasmExports;
  private linksDirty = true;
  constructor(wasm:WasmExports){this.wasm=wasm}

  reconcile(incoming:WorkerNode[],edges:GraphEdge[]):void{const prior=new Map(this.nodes.map(node=>[node.id,node]));this.nodes=incoming.map(node=>{const old=prior.get(node.id),degree=Math.max(1,requiredFinite(node.degree)),radius=Math.max(0,requiredFinite(node.radius));if(node.preserve){if(!old)throw new Error(`Cannot preserve missing simulation node ${node.id}.`);old.degree=degree;old.radius=radius;return old}return{id:node.id,x:requiredFinite(node.x),y:requiredFinite(node.y),vx:optionalFinite(node.vx),vy:optionalFinite(node.vy),fx:finiteOrNull(node.fx),fy:finiteOrNull(node.fy),degree,radius}});this.linksDirty=true;this.edges=indexSimulationEdges(this.nodes,edges,this.contactMargin)}
  updateForces(forces:GraphForces):void{this.forces=toSimulationForces(forces)}
  updateWeights(weights:Array<{id:string;degree:number;radius:number}>):void{const byId=new Map(this.nodes.map(node=>[node.id,node]));for(const weight of weights){const node=byId.get(weight.id);if(node){node.degree=Math.max(1,requiredFinite(weight.degree));node.radius=Math.max(0,requiredFinite(weight.radius))}}if(refreshSiblingClearances(this.nodes,this.edges,this.contactMargin))this.linksDirty=true}
  setContactMargin(margin: number): void {
    if (this.contactMargin === margin) return;
    this.contactMargin = margin;
    if (refreshSiblingClearances(this.nodes,this.edges,margin)) this.linksDirty = true;
  }
  setPin(id:string,x:number|null,y:number|null):void{const node=this.nodes.find(candidate=>candidate.id===id);if(!node)return;node.fx=finiteOrNull(x);node.fy=finiteOrNull(y);if(node.fx!==null){node.x=node.fx;node.vx=0}if(node.fy!==null){node.y=node.fy;node.vy=0}}
  snapshot():readonly SimulationNode[]{return this.nodes}
  memoryUsage(){return{nodes:this.nodes.length,links:this.edges.length,heapBytes:this.wasm.memory.buffer.byteLength}}
  dispose():void{this.nodes=[];this.edges=[];this.linksDirty=true}

  tick(alpha:number,search?:SearchForces,controls?:SimulationControls):void{
    const forces=search?searchAdjustedForces(this.forces,search):this.forces;
    if(search)applySearchBoundary(this.nodes,search,forces,alpha);
    const nodePointer=this.wasm.bg_reserve_nodes(this.nodes.length);
    if(this.linksDirty){
      const linkPointer=this.wasm.bg_reserve_links(this.edges.length);
      const links=new Uint32Array(this.wasm.memory.buffer,linkPointer,this.edges.length*LINK_WIDTH);
      const clearances=new Float32Array(links.buffer,links.byteOffset,links.length);
      for(let index=0;index<this.edges.length;index++){const edge=this.edges[index]!,offset=index*LINK_WIDTH;links[offset]=edge.source;links[offset+1]=edge.target;clearances[offset+2]=edge.clearance}
      this.linksDirty=false;
    }
    let values=new Float64Array(this.wasm.memory.buffer,nodePointer,this.nodes.length*NODE_WIDTH);
    for(let index=0;index<this.nodes.length;index++){const node=this.nodes[index]!,offset=index*NODE_WIDTH;values[offset]=node.x;values[offset+1]=node.y;values[offset+2]=node.vx;values[offset+3]=node.vy;
      values[offset+4]=node.fx??0;values[offset+5]=node.fy??0;values[offset+6]=node.degree;
      values[offset+7]=node.fx===null?0:1;values[offset+8]=node.fy===null?0:1;
      values[offset+9]=controls?.centerWeights?.get(node.id)??1;}
    const wind=controls?.wind;
    const status=this.wasm.bg_tick(this.nodes.length,this.edges.length,alpha,forces.center,forces.charge,forces.link,forces.distance,forces.aspect,
      wind?.centerX??0,wind?.centerY??0,wind?.inverseRadiusX??0,wind?.inverseRadiusY??0,wind?.impulse??0,wind?.phaseX??0,wind?.phaseY??0);
    if(status!==0)throw new Error(`Wasm simulation rejected tick with status ${status}.`);
    values=new Float64Array(this.wasm.memory.buffer,nodePointer,this.nodes.length*NODE_WIDTH);
    for(let index=0;index<this.nodes.length;index++){const node=this.nodes[index]!,offset=index*NODE_WIDTH;node.x=values[offset]!;node.y=values[offset+1]!;node.vx=values[offset+2]!;node.vy=values[offset+3]!}
    if(controls?.contactDiagnostics)recordSiblingContactPressure(this.nodes,this.edges,forces.distance,controls.contactDiagnostics);
    resolveBodyContacts(this.nodes,controls?.contactDiagnostics,this.contactMargin);
  }
}

export async function createWasmSimulationEngine(source:WasmSource):Promise<WasmSimulationEngine>{
  const input:BufferSource|WebAssembly.Module=source;
  const instance=input instanceof WebAssembly.Module?await WebAssembly.instantiate(input,{}):(await WebAssembly.instantiate(input,{})).instance,wasm=instance.exports as unknown as WasmExports;
  if(typeof wasm.bg_abi_version!=="function"||wasm.bg_abi_version()!==WASM_ABI_VERSION||!(wasm.memory instanceof WebAssembly.Memory))throw new Error("Unsupported graph simulation Wasm ABI.");
  return new WasmSimulationEngine(wasm);
}

export async function createPreferredSimulationEngine(source:WasmSource):Promise<SimulationEngine>{try{return await createWasmSimulationEngine(source)}catch{return new (await import("./javascript-simulation-engine.ts")).JavaScriptSimulationEngine()}}
function requiredFinite(value:unknown):number{if(typeof value!=="number"||!Number.isFinite(value))throw new Error("Simulation node values must be finite.");return value}
function optionalFinite(value:unknown):number{return value===undefined?0:requiredFinite(value)}
function finiteOrNull(value:unknown):number|null{return typeof value==="number"&&Number.isFinite(value)?value:null}
