import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createGraphWorkerRuntime} from "../src/worker-runtime.ts";
import {createWasmSimulationEngine} from "../src/wasm-simulation-engine.ts";
import type {SimulationEngine} from "../src/simulation-contract.ts";
import {searchForceProfile} from "../src/search-layout.ts";
import {DEFAULT_FORCES} from "../src/defaults.ts";
import {ALPHA_MIN,AUTOMATIC_WAKE_ALPHA,DRAG_ALPHA_TARGET,STARTUP_COOLING_TICKS,TOPOLOGY_COOLING_TICKS,TOPOLOGY_WARMUP_TICKS,WORKER_PROTOCOL_VERSION,WORKER_TICK_INTERVAL_MS,type GraphWorkerResponse} from "../src/worker-protocol.ts";

const forces={center:1,repel:1,link:.04,distance:50};
const nodes=[{id:"a",preserve:false,x:0,y:0,degree:1,radius:4},{id:"b",preserve:false,x:100,y:0,degree:1,radius:4}];
const edges=[{source:"a",target:"b",forward:true,reverse:false,relationship:"cross" as const}];

function harness(shared=false, engine?:SimulationEngine){
  const messages:GraphWorkerResponse[]=[],timers=new Map<number,{callback:()=>void;delay:number}>();let nextId=0;
  const runtime=createGraphWorkerRuntime({post:message=>messages.push(message),setTimer:(callback,delay)=>{const id=++nextId;timers.set(id,{callback,delay});return id},clearTimer:id=>timers.delete(id as number),supportsSharedMemory:()=>shared,createEngine:engine?()=>engine:undefined});
  const runNext=()=>{const entry=timers.entries().next().value as [number,{callback:()=>void;delay:number}]|undefined;if(!entry)return false;timers.delete(entry[0]);entry[1].callback();return true};
  return{runtime,messages,timers,runNext};
}

function init(worker:ReturnType<typeof harness>,revision=1){worker.runtime.onMessage({type:"init",version:WORKER_PROTOCOL_VERSION,revision,nodes,edges,forces,heat:1})}
function initStartup(worker:ReturnType<typeof harness>,revision=1){worker.runtime.onMessage({type:"init",version:WORKER_PROTOCOL_VERSION,revision,nodes,edges,forces,heat:1,coolingTicks:STARTUP_COOLING_TICKS})}

test("named worker factory encodes the embedded bundle without creating a Blob worker",()=>{
  const source=readFileSync(new URL("../src/physics-worker.ts",import.meta.url),"utf8");
  assert.match(source,/new WorkerClass\(createWorkerDataUrl\(assets\.workerSource\),\{name:"beautiful-graph-physics"\}\)/);
  assert.match(source,/EMBEDDED_WORKER_SOURCE/);
  assert.match(source,/EMBEDDED_WASM_BASE64/);
  assert.match(source,/GRAPH_WORKER_BOOTSTRAP/);
  assert.doesNotMatch(source,/Blob|createObjectURL|createPhysicsWorkerSource|worker_threads/);
});

test("initialization queues exactly one audited-cadence timer",()=>{
  const worker=harness();init(worker);
  const ready=worker.messages.find(message=>message.type==="ready");assert.equal(ready?.type,"ready");if(ready?.type==="ready")assert.equal(ready.engine,"javascript");
  assert.equal(worker.timers.size,1);assert.equal([...worker.timers.values()][0]!.delay,WORKER_TICK_INTERVAL_MS);
  worker.runNext();assert.equal(worker.timers.size,1);assert.equal(worker.messages.filter(message=>message.type==="coordinates").length,2);
  const coordinate=worker.messages.find(message=>message.type==="coordinates");assert.equal(coordinate?.type,"coordinates");if(coordinate?.type==="coordinates"){assert.ok(coordinate.metrics.tickMs>=0);assert.deepEqual({nodes:coordinate.metrics.nodes,links:coordinate.metrics.links},{nodes:2,links:1})}
});

test("runtime telemetry remains bounded across equal-size reconciliation",()=>{
  const worker=harness();init(worker);worker.runNext();const before=worker.messages.at(-1);assert.equal(before?.type,"coordinates");
  worker.runtime.onMessage({type:"topology",version:WORKER_PROTOCOL_VERSION,revision:2,nodes:[{id:"a",preserve:true,degree:1,radius:4},{id:"c",preserve:false,x:20,y:30,degree:1,radius:4}],edges:[{source:"a",target:"c",forward:true,reverse:false,relationship:"cross"}],heat:AUTOMATIC_WAKE_ALPHA});worker.runNext();const after=worker.messages.at(-1);assert.equal(after?.type,"coordinates");
  if(before?.type==="coordinates"&&after?.type==="coordinates")assert.deepEqual({nodes:after.metrics.nodes,links:after.metrics.links,heapBytes:after.metrics.heapBytes},{nodes:before.metrics.nodes,links:before.metrics.links,heapBytes:before.metrics.heapBytes});
});

test("836 search matches retain motion and resolve collisions on the existing worker", async () => {
  const wasm=await createWasmSimulationEngine(readFileSync(new URL("../graph-sim.wasm",import.meta.url)));
  const worker=harness(false,wasm),version=WORKER_PROTOCOL_VERSION;
  const overview={minX:-5400,maxX:5400,minY:-3200,maxY:3200};
  const viewport={width:1869,height:998,insetBottom:76};
  const search=searchForceProfile(836,2197,overview,viewport,1.1)!;
  const cluster=Array.from({length:836},(_,i)=>({
    id:String(i),preserve:false,
    x:i<2?0:((i%34)-17)*210,y:i<2?0:(Math.floor(i/34)-12)*210,degree:1,radius:50,
  }));
  worker.runtime.onMessage({type:"init",version,revision:1,nodes:cluster,edges:[],forces:DEFAULT_FORCES,heat:.55});
  worker.runtime.onMessage({type:"search-forces",version,search});
  for(let i=0;i<50;i++)worker.runNext();
  const a=wasm.snapshot()[0]!,b=wasm.snapshot()[1]!;
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y)>100);
  assert.ok(wasm.snapshot().some(n=>Math.hypot(n.vx,n.vy)>1));
  assert.equal(worker.runtime.inspect().revision,1);
  assert.equal(worker.timers.size,1);
  worker.runtime.dispose();
});

test("a sharp search change ramps the new forces across normal simulation ticks", async () => {
  const wasm=await createWasmSimulationEngine(readFileSync(new URL("../graph-sim.wasm",import.meta.url)));
  const ratios:number[]=[];
  const integrate=wasm.tick.bind(wasm);
  wasm.tick=(alpha,search)=>{
    ratios.push(search?.populationRatio??1);
    integrate(alpha,search);
  };
  const worker=harness(false,wasm);
  init(worker);
  const search={populationRatio:23,density:1,centerX:0,centerY:0,radiusX:2500,radiusY:1700};
  worker.runtime.onMessage({type:"search-forces",version:WORKER_PROTOCOL_VERSION,search});
  for(let i=0;i<14;i++)worker.runNext();
  assert.ok(ratios[0]!>1&&ratios[0]!<2);
  assert.ok(ratios[6]!>ratios[0]!&&ratios[6]!<23);
  assert.equal(ratios.at(-1),23);
  assert.equal(worker.runtime.inspect().revision,1);
  worker.runtime.dispose();
});

test("search centering and drag ownership work in both engines", async () => {
  const wasm=await createWasmSimulationEngine(readFileSync(new URL("../graph-sim.wasm",import.meta.url)));
  for(const engine of [undefined,wasm]){
    const worker=harness(false,engine),version=WORKER_PROTOCOL_VERSION;
    worker.runtime.onMessage({type:"init",version,revision:1,nodes:[{...nodes[0],x:1600,y:-600}],edges:[],forces});
    worker.runtime.onMessage({type:"search-forces",version,search:{populationRatio:1,density:1,centerX:1900,centerY:-800,radiusX:2200,radiusY:1600}});
    worker.runNext();
    const first=worker.messages.at(-1);
    assert.ok(first?.type==="coordinates"&&first.transport==="transfer");
    assert.ok(first.coords[0]!>1600&&first.coords[0]!<1900);
    for(let i=0;i<100;i++)worker.runNext();
    const centered=worker.messages.at(-1);
    assert.ok(centered?.type==="coordinates"&&centered.transport==="transfer");
    assert.ok(Math.hypot(centered.coords[0]!-1900,centered.coords[1]!+800)<.01);
    worker.runtime.onMessage({type:"dragStart",version,id:"a",x:1450,y:770});
    worker.runNext();
    const dragged=worker.messages.at(-1);
    assert.ok(dragged?.type==="coordinates"&&dragged.transport==="transfer");
    assert.deepEqual([...dragged.coords],[1450,770]);
    worker.runtime.dispose();
  }
});

test("wake requests raise alpha and never cool a hotter simulation",()=>{
  const worker=harness();init(worker);const before=worker.runtime.inspect().alpha;
  worker.runtime.onMessage({type:"forces",version:WORKER_PROTOCOL_VERSION,forces,heat:AUTOMATIC_WAKE_ALPHA});
  assert.equal(worker.runtime.inspect().alpha,before);assert.equal(worker.timers.size,1);
});

test("steady warmth remains active and hidden views suspend without reheating",()=>{
  const worker=harness();init(worker);
  for(let turn=0;turn<1000;turn++)assert.equal(worker.runNext(),true);
  assert.ok(worker.runtime.inspect().alpha>=DRAG_ALPHA_TARGET);assert.ok(worker.runtime.inspect().alpha<=DRAG_ALPHA_TARGET+ALPHA_MIN);
  assert.equal(worker.messages.at(-1)?.type,"coordinates");assert.equal(worker.timers.size,1);
  const alpha=worker.runtime.inspect().alpha;worker.runtime.onMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active:false});
  assert.equal(worker.timers.size,0);assert.equal(worker.runNext(),false);
  worker.runtime.onMessage({type:"activity",version:WORKER_PROTOCOL_VERSION,active:true});
  assert.equal(worker.timers.size,1);assert.equal(worker.runtime.inspect().alpha,alpha);
});

test("startup settles to continuous warmth and subsequent force wakes retain normal cooling",()=>{
  const worker=harness();initStartup(worker);
  let startupTurns=0;while(startupTurns++<900){worker.runNext();const message=worker.messages.at(-1);if(message?.type==="coordinates"&&message.settled)break}
  assert.ok(startupTurns>700&&startupTurns<=STARTUP_COOLING_TICKS);assert.equal(worker.timers.size,1);
  worker.runtime.onMessage({type:"forces",version:WORKER_PROTOCOL_VERSION,forces,heat:1});
  let laterTurns=0;while(laterTurns++<400){worker.runNext();const message=worker.messages.at(-1);if(message?.type==="coordinates"&&message.settled)break}
  assert.ok(laterTurns>250&&laterTurns<310);assert.equal(worker.timers.size,1);
});

test("topology warmup settles once while retaining gentle continuous motion",()=>{
  const worker=harness();init(worker);for(let turn=0;turn<400;turn++)worker.runNext();
  worker.runtime.onMessage({type:"topology",version:WORKER_PROTOCOL_VERSION,revision:2,nodes:[{id:"a",preserve:true,degree:1,radius:4},{id:"c",preserve:false,x:20,y:30,degree:0,radius:4}],edges:[],heat:1,coolingTicks:TOPOLOGY_COOLING_TICKS,warmupTicks:TOPOLOGY_WARMUP_TICKS});
  for(let turn=0;turn<TOPOLOGY_WARMUP_TICKS;turn++)assert.equal(worker.runNext(),true);
  let coolingTurns=0;while(coolingTurns++<700){worker.runNext();const message=worker.messages.at(-1);if(message?.type==="coordinates"&&message.settled)break}
  assert.ok(coolingTurns>=TOPOLOGY_COOLING_TICKS-2&&coolingTurns<TOPOLOGY_COOLING_TICKS+10);assert.equal(worker.timers.size,1);
});

test("topology reconciliation preserves surviving state and uses one persistent runtime",()=>{
  const worker=harness();init(worker);worker.runNext();const before=worker.messages.at(-1);assert.equal(before?.type,"coordinates");
  worker.runtime.onMessage({type:"topology",version:WORKER_PROTOCOL_VERSION,revision:2,nodes:[{id:"a",preserve:true,degree:1,radius:4},{id:"c",preserve:false,x:20,y:30,degree:0,radius:4}],edges:[],heat:AUTOMATIC_WAKE_ALPHA});
  assert.deepEqual(worker.runtime.inspect().nodeIds,["a","c"]);assert.equal(worker.runtime.inspect().revision,2);assert.equal(worker.timers.size,1);
  worker.runNext();const after=worker.messages.at(-1);assert.equal(after?.type,"coordinates");if(after?.type==="coordinates"&&after.transport==="transfer")assert.notEqual(after.coords[0],999);
});

test("drag owns the audited alpha target until release",()=>{
  const worker=harness();init(worker);worker.runtime.onMessage({type:"dragStart",version:WORKER_PROTOCOL_VERSION,id:"a",x:25,y:30});
  assert.equal(worker.runtime.inspect().alphaTarget,DRAG_ALPHA_TARGET);worker.runtime.onMessage({type:"dragEnd",version:WORKER_PROTOCOL_VERSION,id:"a"});assert.equal(worker.runtime.inspect().alphaTarget,DRAG_ALPHA_TARGET);
});

test("invalid messages fail explicitly and dispose cancels all work",()=>{
  const worker=harness();worker.runtime.onMessage({type:"init",version:999});assert.equal(worker.messages.at(-1)?.type,"failure");
  init(worker);worker.runtime.dispose();assert.equal(worker.timers.size,0);assert.equal(worker.runtime.inspect().scheduled,false);
});

test("separate graph views have independent worker ownership",()=>{
  const first=harness(),second=harness();init(first,1);init(second,1);first.runtime.dispose();
  assert.equal(first.timers.size,0);assert.equal(second.timers.size,1);assert.deepEqual(second.runtime.inspect().nodeIds,["a","b"]);
});

test("drag release publishes a new settled transition for position snapshots",()=>{
  const worker=harness();init(worker);for(let turn=0;turn<1000;turn++)worker.runNext();
  worker.runtime.onMessage({type:"dragStart",version:WORKER_PROTOCOL_VERSION,id:"a",x:25,y:30});
  const held=worker.messages.at(-1);assert.equal(held?.type,"coordinates");if(held?.type==="coordinates")assert.equal(held.settled,false);
  worker.runtime.onMessage({type:"dragEnd",version:WORKER_PROTOCOL_VERSION,id:"a"});worker.runNext();
  const released=worker.messages.at(-1);assert.equal(released?.type,"coordinates");if(released?.type==="coordinates")assert.equal(released.settled,true);
  assert.equal(worker.timers.size,1);
});
