import { indexSimulationEdges, recordSiblingContactPressure, refreshSiblingClearances, siblingSpringExtension, type IndexedSimulationEdge } from "./simulation-links.ts";
import { DEFAULT_BODY_MARGIN, resolveBodyContacts } from "./body-clearance.ts";
import type {GraphEdge,GraphForces} from "./types.ts";
import type {WorkerNode} from "./worker-protocol.ts";
import {BARNES_HUT_THETA,REPULSION_MIN_DISTANCE,applySearchBoundary,searchAdjustedForces,toSimulationForces,type SearchForces,type SimulationControls,type SimulationEngine,type SimulationForces,type SimulationNode} from "./simulation-contract.ts";

type Quad={cx:number;cy:number;half:number;mass:number;mx:number;my:number;point:number;children:[number,number,number,number]};
const NODE_EPSILON=1e-6;

export class JavaScriptSimulationEngine implements SimulationEngine{
  readonly kind="javascript" as const;
  private nodes:SimulationNode[]=[];
  private edges:IndexedSimulationEdge[]=[];
  private contactMargin = DEFAULT_BODY_MARGIN;
  private forces:SimulationForces={center:.1,charge:-1000,link:1,distance:250,aspect:1};
  private quads:Quad[]=[];
  private randomState=1;

  reconcile(incoming:WorkerNode[],edges:GraphEdge[]):void{
    const prior=new Map(this.nodes.map(node=>[node.id,node]));
    this.nodes=incoming.map(node=>{
      const old=prior.get(node.id),degree=Math.max(1,requiredFinite(node.degree)),radius=Math.max(0,requiredFinite(node.radius));
      if(node.preserve){if(!old)throw new Error(`Cannot preserve missing simulation node ${node.id}.`);old.degree=degree;old.radius=radius;return old}
      return{id:node.id,x:requiredFinite(node.x),y:requiredFinite(node.y),vx:optionalFinite(node.vx),vy:optionalFinite(node.vy),fx:finiteOrNull(node.fx),fy:finiteOrNull(node.fy),degree,radius};
    });
    this.edges=indexSimulationEdges(this.nodes,edges,this.contactMargin);
  }

  updateForces(forces:GraphForces):void{this.forces=toSimulationForces(forces)}
  updateWeights(weights:Array<{id:string;degree:number;radius:number}>):void{const byId=new Map(this.nodes.map(node=>[node.id,node]));for(const weight of weights){const node=byId.get(weight.id);if(node){node.degree=Math.max(1,requiredFinite(weight.degree));node.radius=Math.max(0,requiredFinite(weight.radius))}}refreshSiblingClearances(this.nodes,this.edges,this.contactMargin)}
  setContactMargin(margin: number): void {
    if (this.contactMargin === margin) return;
    this.contactMargin = margin;
    refreshSiblingClearances(this.nodes,this.edges,margin);
  }
  setPin(id:string,x:number|null,y:number|null):void{const node=this.nodes.find(candidate=>candidate.id===id);if(!node)return;node.fx=finiteOrNull(x);node.fy=finiteOrNull(y);if(node.fx!==null){node.x=node.fx;node.vx=0}if(node.fy!==null){node.y=node.fy;node.vy=0}}
  snapshot():readonly SimulationNode[]{return this.nodes}
  memoryUsage(){return{nodes:this.nodes.length,links:this.edges.length,heapBytes:0}}
  dispose():void{this.nodes=[];this.edges=[];this.quads=[]}

  tick(alpha:number,search?:SearchForces,controls?:SimulationControls):void{
    if(!Number.isFinite(alpha))throw new Error("Simulation alpha must be finite.");
    const forces=search?searchAdjustedForces(this.forces,search):this.forces;
    if(search)applySearchBoundary(this.nodes,search,forces,alpha);
    this.link(alpha,forces);
    this.center(alpha,forces,controls?.centerWeights);
    this.charge(alpha,forces);
    this.applyWind(controls?.wind);
    for(const node of this.nodes){
      if(node.fx===null){node.vx*=.6;node.x+=node.vx}else{node.x=node.fx;node.vx=0}
      if(node.fy===null){node.vy*=.6;node.y+=node.vy}else{node.y=node.fy;node.vy=0}
      if(!finiteNode(node)){node.x=0;node.y=0;node.vx=0;node.vy=0}
    }
    if(controls?.contactDiagnostics)recordSiblingContactPressure(this.nodes,this.edges,forces.distance,controls.contactDiagnostics);
    resolveBodyContacts(this.nodes,controls?.contactDiagnostics,this.contactMargin);
  }

  private link(alpha:number,forces:SimulationForces):void{
    for(const edge of this.edges){const source=this.nodes[edge.source]!,target=this.nodes[edge.target]!;let dx=target.x+target.vx-source.x-source.vx,dy=target.y+target.vy-source.y-source.vy;if(dx===0)dx=this.jiggle();if(dy===0)dy=this.jiggle();const length=Math.hypot(dx,dy),factor=siblingSpringExtension(length,forces.distance,edge.clearance)/length*alpha*forces.link/Math.max(1,Math.min(source.degree,target.degree)),bias=source.degree/(source.degree+target.degree);dx*=factor;dy*=factor;target.vx-=dx*bias;target.vy-=dy*bias;source.vx+=dx*(1-bias);source.vy+=dy*(1-bias)}
  }
  private center(alpha:number, forces:SimulationForces, weights?:SimulationControls["centerWeights"]):void {
    for (const node of this.nodes) {
      const strength = forces.center * alpha * (weights?.get(node.id) ?? 1);
      node.vx -= node.x * strength / forces.aspect;
      node.vy -= node.y * strength * forces.aspect;
    }
  }

  private applyWind(wind?: SimulationControls["wind"]): void {
    if (!wind) return;
    for (const node of this.nodes) {
      if (node.fx !== null || node.fy !== null) continue;
      const dx = node.x - wind.centerX, dy = node.y - wind.centerY;
      const ellipseX = dx * wind.inverseRadiusX, ellipseY = dy * wind.inverseRadiusY;
      const radiusSquared = ellipseX * ellipseX + ellipseY * ellipseY;
      if (radiusSquared <= .49) continue;
      const t = Math.min(1, (Math.sqrt(radiusSquared) - .7) / .33);
      const distance = Math.hypot(dx, dy);
      const sector = 1 + (dx * (wind.phaseX ?? 0) + dy * (wind.phaseY ?? 0)) / distance;
      const push = wind.impulse * sector * t * t * (3 - 2 * t) / distance;
      node.vx -= dy * push;
      node.vy += dx * push;
    }
  }

  private charge(alpha:number,forces:SimulationForces):void{
    this.buildQuadtree();const theta2=BARNES_HUT_THETA*BARNES_HUT_THETA,min2=REPULSION_MIN_DISTANCE*REPULSION_MIN_DISTANCE;
    for(let index=0;index<this.nodes.length;index++){const node=this.nodes[index]!,stack=this.quads.length?[0]:[];while(stack.length){const quad=this.quads[stack.pop()!]!;if(quad.mass===0)continue;let dx=quad.mx/quad.mass-node.x,dy=quad.my/quad.mass-node.y;if(dx===0)dx=this.jiggle();if(dy===0)dy=this.jiggle();let distance2=dx*dx+dy*dy;const internal=quad.children[0]>=0;if(internal&&(quad.half*2)*(quad.half*2)>=theta2*distance2){for(const child of quad.children)if(child>=0)stack.push(child);continue}const mass=internal?quad.mass:quad.point===index?quad.mass-1:quad.mass;if(mass<=0)continue;if(distance2<min2)distance2=Math.sqrt(min2*distance2);const scale=forces.charge*mass*alpha/distance2;node.vx+=dx*scale;node.vy+=dy*scale}}
  }

  private buildQuadtree():void{
    this.quads.length=0;if(!this.nodes.length)return;let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;for(const node of this.nodes){minX=Math.min(minX,node.x);minY=Math.min(minY,node.y);maxX=Math.max(maxX,node.x);maxY=Math.max(maxY,node.y)}const size=Math.max(1,maxX-minX,maxY-minY),half=size/2+NODE_EPSILON;this.quads.push(makeQuad((minX+maxX)/2,(minY+maxY)/2,half));for(let point=0;point<this.nodes.length;point++)this.insert(0,point,0);this.accumulate(0);
  }
  private insert(quadIndex:number,point:number,depth:number):void{
    const quad=this.quads[quadIndex]!,node=this.nodes[point]!;
    if(quad.point<0&&quad.children[0]<0){quad.point=point;return}
    if(depth>=40){return}
    if(quad.children[0]<0){const existing=quad.point;quad.point=-1;this.split(quadIndex);if(existing>=0)this.insert(this.childFor(quadIndex,this.nodes[existing]!.x,this.nodes[existing]!.y),existing,depth+1)}
    this.insert(this.childFor(quadIndex,node.x,node.y),point,depth+1);
  }
  private split(index:number):void{const quad=this.quads[index]!,half=quad.half/2;for(let child=0;child<4;child++){const x=quad.cx+(child&1?half:-half),y=quad.cy+(child&2?half:-half);quad.children[child]=this.quads.length;this.quads.push(makeQuad(x,y,half))}}
  private childFor(index:number,x:number,y:number):number{const quad=this.quads[index]!,slot=(x>=quad.cx?1:0)|(y>=quad.cy?2:0);return quad.children[slot]!}
  private accumulate(index:number):void{const quad=this.quads[index]!;if(quad.children[0]<0){if(quad.point>=0){const node=this.nodes[quad.point]!;quad.mass=1;quad.mx=node.x;quad.my=node.y}return}for(const childIndex of quad.children){this.accumulate(childIndex);const child=this.quads[childIndex]!;quad.mass+=child.mass;quad.mx+=child.mx;quad.my+=child.my}}
  private jiggle():number{this.randomState=(Math.imul(1664525,this.randomState)+1013904223)>>>0;return(this.randomState/4294967296-.5)*NODE_EPSILON}
}

function makeQuad(cx:number,cy:number,half:number):Quad{return{cx,cy,half,mass:0,mx:0,my:0,point:-1,children:[-1,-1,-1,-1]}}
function requiredFinite(value:unknown):number{if(typeof value!=="number"||!Number.isFinite(value))throw new Error("Simulation node values must be finite.");return value}
function optionalFinite(value:unknown):number{return value===undefined?0:requiredFinite(value)}
function finiteOrNull(value:unknown):number|null{return typeof value==="number"&&Number.isFinite(value)?value:null}
function finiteNode(node:SimulationNode):boolean{return Number.isFinite(node.x)&&Number.isFinite(node.y)&&Number.isFinite(node.vx)&&Number.isFinite(node.vy)}
