import { contactMarginForOverview } from "../src/body-clearance.ts";
import { paintedNodeRadius } from "../src/node-hit-area.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {JavaScriptSimulationEngine} from "../src/javascript-simulation-engine.ts";
import {WASM_ABI_VERSION,toSimulationForces} from "../src/simulation-contract.ts";
import {createPreferredSimulationEngine,createWasmSimulationEngine} from "../src/wasm-simulation-engine.ts";
import {DEFAULT_FORCES} from "../src/defaults.ts";
import type {GraphEdge} from "../src/types.ts";
import type {WorkerNode} from "../src/worker-protocol.ts";

type Fixture={tolerance:number;nodes:Array<{id:string;x:number;y:number;vx:number;vy:number;fx:number|null;fy:number|null;weight:number;collisionRadius:number}>;links:Array<{source:string;target:string}>};
const fixturePath=new URL("fixtures/conformance/scenarios.json",import.meta.url);
const fixtures=(JSON.parse(readFileSync(fixturePath,"utf8")) as {scenarios:Fixture[]}).scenarios;
const wasmBytes=readFileSync(new URL("../graph-sim.wasm",import.meta.url));
const nodes=(fixture:Fixture):WorkerNode[]=>fixture.nodes.map(node=>({...node,preserve:false,degree:node.weight,radius:node.collisionRadius}));
const edges=(fixture:Fixture):GraphEdge[]=>fixture.links.map(edge=>({...edge,forward:true,reverse:false,relationship:"cross"}));

test("audited slider defaults convert to exact worker force values",()=>{
  const converted=toSimulationForces(DEFAULT_FORCES);assert.ok(Math.abs(converted.center-.1)<Number.EPSILON);assert.deepEqual({...converted,center:.1},{center:.1,charge:-1000,link:1,distance:250,aspect:Math.sqrt(1.7)});
  assert.equal(toSimulationForces({...DEFAULT_FORCES,repel:0}).charge,-1);
});

test("production Wasm artifact exposes the current ABI and reusable linear memory",async()=>{
  const {instance}=await WebAssembly.instantiate(wasmBytes,{}),exports=instance.exports as unknown as {memory:WebAssembly.Memory;bg_abi_version:()=>number;bg_reserve_nodes:(count:number)=>number;bg_reserve_links:(count:number)=>number};
  assert.equal(exports.bg_abi_version(),WASM_ABI_VERSION);
  const nodePointer=exports.bg_reserve_nodes(4),linkPointer=exports.bg_reserve_links(3),bytesBefore=exports.memory.buffer.byteLength;
  assert.equal(exports.bg_reserve_nodes(4),nodePointer);assert.equal(exports.bg_reserve_links(3),linkPointer);assert.equal(exports.memory.buffer.byteLength,bytesBefore);
});

test("forced Wasm and JavaScript engines satisfy shared conformance fixtures",async()=>{
  for(const fixture of fixtures){
    const javascript=new JavaScriptSimulationEngine(),wasm=await createWasmSimulationEngine(wasmBytes);
    javascript.updateForces(DEFAULT_FORCES);wasm.updateForces(DEFAULT_FORCES);javascript.reconcile(nodes(fixture),edges(fixture));wasm.reconcile(nodes(fixture),edges(fixture));
    for(let tick=0;tick<3;tick++){const alpha=Math.pow(.9772372209558107,tick+1);javascript.tick(alpha);wasm.tick(alpha)}
    const left=javascript.snapshot(),right=wasm.snapshot();assert.equal(left.length,right.length);
    for(let index=0;index<left.length;index++){assert.equal(left[index]!.id,right[index]!.id);for(const key of ["x","y","vx","vy"] as const)assert.ok(Math.abs(left[index]![key]-right[index]![key])<=fixture.tolerance,`${left[index]!.id}.${key} exceeded ${fixture.tolerance}`);assert.ok(Number.isFinite(right[index]!.x)&&Number.isFinite(right[index]!.y))}
  }
});

test("Wasm initialization rejection selects the JavaScript fallback",async()=>{
  const engine=await createPreferredSimulationEngine(new Uint8Array([0]));
  assert.equal(engine.kind,"javascript");
});

test("force changes apply without reconstructing the fallback engine",()=>{
  const fixture=fixtures[0]!,engine=new JavaScriptSimulationEngine();engine.reconcile(nodes(fixture),edges(fixture));engine.updateForces(DEFAULT_FORCES);engine.tick(1);const first=engine.snapshot()[0]!.x;engine.updateForces({...DEFAULT_FORCES,center:0});engine.tick(1);assert.notEqual(engine.snapshot()[0]!.x,first);assert.equal(engine.kind,"javascript");
});

test("topology reconciliation preserves surviving engine records, coordinates, and velocities",async()=>{
  const fixture=fixtures[0]!,engines=[new JavaScriptSimulationEngine(),await createWasmSimulationEngine(wasmBytes)];
  for(const engine of engines){engine.reconcile(nodes(fixture),edges(fixture));engine.updateForces(DEFAULT_FORCES);engine.tick(.8);const survivor=engine.snapshot()[0]!,before={x:survivor.x,y:survivor.y,vx:survivor.vx,vy:survivor.vy};engine.reconcile([{id:survivor.id,preserve:true,degree:9,radius:70},{id:"added",preserve:false,x:12,y:34,degree:0,radius:4}],[]);assert.equal(engine.snapshot()[0],survivor);assert.deepEqual({x:survivor.x,y:survivor.y,vx:survivor.vx,vy:survivor.vy},before);assert.equal(survivor.degree,9);assert.deepEqual({x:engine.snapshot()[1]?.x,y:engine.snapshot()[1]?.y},{x:12,y:34});engine.dispose()}
});

test("Wasm refreshes detached memory views after representative quadtree growth",async()=>{
  const engine=await createWasmSimulationEngine(wasmBytes),large=Array.from({length:1200},(_,index)=>({id:`node-${index}`,preserve:false,x:(index%40)*250,y:Math.floor(index/40)*250,degree:1,radius:4}));
  engine.reconcile(large,[]);engine.updateForces(DEFAULT_FORCES);engine.tick(1);engine.tick(.98);
  assert.ok(engine.snapshot().every(node=>[node.x,node.y,node.vx,node.vy].every(Number.isFinite)));engine.dispose();
});

test("dense sibling families settle smoothly in both engines without spreading apart",async()=>{
  const width=8,count=56;
  const family=Array.from({length:count},(_,i)=>({
    id:String(i),preserve:false,x:(i%width-4)*126+Math.sin(i)*32,
    y:(Math.floor(i/width)-3)*116+Math.cos(i)*30,radius:65+i%6*5,degree:1,
  }));
  const links:GraphEdge[]=[];
  for(let i=0;i<count;i++)for(let j=i+1;j<count;j++){
    if(Math.hypot(i%width-j%width,Math.floor(i/width)-Math.floor(j/width))>2.35)continue;
    links.push({source:String(i),target:String(j),relationship:"sibling",forward:true,reverse:true});
    family[i]!.degree++;
    family[j]!.degree++;
  }
  const drive={center:.45,repel:8.37,link:.75,distance:87,aspect:1.7,drift:0};
  for(const create of [async()=>new JavaScriptSimulationEngine(),()=>createWasmSimulationEngine(wasmBytes)]){
    const measure=async(relationship:GraphEdge["relationship"])=>{
      const engine=await create();
      engine.updateForces(drive);
      engine.reconcile(family,links.map(edge=>({...edge,relationship})));
      let jitter=0,previous=engine.snapshot().map(node=>({x:node.x,y:node.y})),priorVelocity=previous.map(()=>({x:0,y:0}));
      for(let frame=0;frame<850;frame++){
        engine.tick(.3+.7*Math.exp(-frame/95));
        const current=engine.snapshot().map(node=>({x:node.x,y:node.y}));
        const velocity=current.map((node,i)=>({x:node.x-previous[i]!.x,y:node.y-previous[i]!.y}));
        if(frame>=600)for(const [i,v] of velocity.entries())jitter+=Math.hypot(v.x-priorVelocity[i]!.x,v.y-priorVelocity[i]!.y);
        previous=current;
        priorVelocity=velocity;
      }
      const cx=previous.reduce((sum,node)=>sum+node.x,0)/count,cy=previous.reduce((sum,node)=>sum+node.y,0)/count;
      return{jitter,radius:previous.reduce((sum,node)=>sum+Math.hypot(node.x-cx,node.y-cy),0)/count};
    };
    const baseline=await measure("cross"),siblings=await measure("sibling");
    assert.ok(siblings.jitter<baseline.jitter*.5,JSON.stringify({baseline,siblings}));
    assert.ok(Math.abs(siblings.radius/baseline.radius-1)<.08,JSON.stringify({baseline,siblings}));
  }
});

test("sibling slack tracks body size and keeps the ordinary spring outside contact",async()=>{
  const {siblingSpringExtension,indexSimulationEdges,refreshSiblingClearances}=await import("../src/simulation-links.ts");
  const body=(id:string,radius:number)=>({id,radius,x:0,y:0,vx:0,vy:0,fx:null,fy:null,degree:1});
  const pair=[body("a",18),body("b",18)];
  const [edge]=indexSimulationEdges(pair,[{source:"a",target:"b",relationship:"sibling",forward:true,reverse:false}]);
  assert.equal(siblingSpringExtension(95,87,edge!.clearance),8);
  pair[0]!.radius=62;pair[1]!.radius=70;
  assert.equal(refreshSiblingClearances(pair,[edge!]),true);
  assert.equal(siblingSpringExtension(95,87,edge!.clearance),0);
  assert.equal(siblingSpringExtension(85,87,edge!.clearance),-2);
  assert.equal(siblingSpringExtension(edge!.clearance+22,87,edge!.clearance),22);
});

test("crowded mixed-link families keep a visible gap and limit frame-to-frame velocity changes",async()=>{
  const engine=await createWasmSimulationEngine(wasmBytes);
  const n=72,width=9;
  const nodes=Array.from({length:n},(_,i)=>({id:String(i),preserve:false,
    x:(i%width-4)*115+Math.sin(i)*31,y:(Math.floor(i/width)-3)*113+Math.cos(i)*21,
    radius:70+i%6*6,degree:1,
  }));
  const edges:GraphEdge[]=[];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    const distance=Math.hypot(i%width-j%width,Math.floor(i/width)-Math.floor(j/width));
    if(distance>3.03)continue;
    edges.push({source:String(i),target:String(j),relationship:(i+j)%3===0?"sibling":"cross",forward:true,reverse:false});
    nodes[i]!.degree++;nodes[j]!.degree++;
  }
  const scale = .13;
  engine.setContactMargin(contactMarginForOverview(scale));
  engine.reconcile(nodes,edges);
  engine.updateForces({center:.495,repel:8.37,link:.75,distance:87,aspect:1.7,drift:0});
  let prior=engine.snapshot().map(node=>({x:node.x,y:node.y}));
  let velocity=prior.map(()=>({x:0,y:0})),jitter=0,closestGap=Infinity;
  for(let tick=0;tick<700;tick++){
    engine.tick(.3+.7*Math.exp(-tick/85));
    const current=engine.snapshot().map(node=>({x:node.x,y:node.y}));
    const next=current.map((node,i)=>({x:node.x-prior[i]!.x,y:node.y-prior[i]!.y}));
    if(tick>=460){
      for(const [i,step] of next.entries())jitter+=Math.hypot(step.x-velocity[i]!.x,step.y-velocity[i]!.y);
      for (let i=0;i<n;i++) for (let j=i+1;j<n;j++) {
        const a=current[i]!,b=current[j]!;
        const gap=Math.hypot(a.x-b.x,a.y-b.y)-paintedNodeRadius(nodes[i]!.radius+nodes[j]!.radius);
        closestGap=Math.min(closestGap,gap*scale);
      }
    }
    prior=current;
    velocity=next;
  }
  assert.ok(jitter/(240*n)<.65,`mean change in node displacement was ${jitter/(240*n)}`);
  assert.ok(closestGap>=1.2,`closest settled gap was ${closestGap} px`);
});
