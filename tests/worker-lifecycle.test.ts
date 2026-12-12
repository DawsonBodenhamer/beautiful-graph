import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createGraphWorkerRuntime} from "../src/worker-runtime.ts";
import { JavaScriptSimulationEngine } from "../src/javascript-simulation-engine.ts";
import {createWasmSimulationEngine} from "../src/wasm-simulation-engine.ts";
import type {SimulationEngine} from "../src/simulation-contract.ts";
import {searchForceProfile} from "../src/search-layout.ts";
import { searchArrival, SearchRespawn } from "../src/search-return.ts";
import { PersistentMotion } from "../src/persistent-motion.ts";
import {DEFAULT_FORCES} from "../src/defaults.ts";
import {ALPHA_MIN,AUTOMATIC_WAKE_ALPHA,DRAG_ALPHA_TARGET,STARTUP_COOLING_TICKS,TOPOLOGY_COOLING_TICKS,TOPOLOGY_WARMUP_TICKS,WORKER_PROTOCOL_VERSION,WORKER_TICK_INTERVAL_MS,type GraphWorkerResponse} from "../src/worker-protocol.ts";

const forces={center:1,repel:1,link:.04,distance:50};
const nodes=[{id:"a",preserve:false,x:0,y:0,degree:1,radius:4},{id:"b",preserve:false,x:100,y:0,degree:1,radius:4}];
const edges=[{source:"a",target:"b",forward:true,reverse:false,relationship:"cross" as const}];

function harness(shared=false, engine?:SimulationEngine, now?:()=>number){
  const messages:GraphWorkerResponse[]=[],timers=new Map<number,{callback:()=>void;delay:number}>();let nextId=0;
  const runtime=createGraphWorkerRuntime({post:message=>messages.push(message),setTimer:(callback,delay)=>{const id=++nextId;timers.set(id,{callback,delay});return id},clearTimer:id=>timers.delete(id as number),supportsSharedMemory:()=>shared,createEngine:engine?()=>engine:undefined,now});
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

test("without coherent rotation the default drift affects the rim and leaves the hub still in both engines", async () => {
  const version=WORKER_PROTOCOL_VERSION;
  const wasm=readFileSync(new URL("../graph-sim.wasm",import.meta.url));
  for (const engineName of ["javascript","wasm"] as const) {
    const measure=async(active:boolean, searching:boolean)=>{
      const engine=engineName==="wasm"?await createWasmSimulationEngine(wasm):undefined;
      const worker=harness(false,engine);
      const nodes=[
        {id:"east",x:600,y:0},{id:"west",x:-600,y:0},{id:"north",x:0,y:-600},{id:"south",x:0,y:600},{id:"center",x:0,y:0},
      ].map(node=>({...node,preserve:false,degree:1,radius:4}));
      worker.runtime.onMessage({type:"init",version,revision:1,nodes,edges:[],forces:{center:0,repel:0,link:0,distance:250}});
      worker.runtime.onMessage({type:"persistent-motion",version,active});
      if(searching)worker.runtime.onMessage({type:"search-forces",version,
        search:{populationRatio:1,density:0,centerX:0,centerY:0,radiusX:1000,radiusY:1000}});
      for(let i=0;i<300;i++)worker.runNext();
      const packet=worker.messages.at(-1);
      assert.ok(packet?.type==="coordinates"&&packet.transport==="transfer");
      return packet.coords;
    };
    const moving=await measure(true,false),rest=await measure(false,false),search=await measure(true,true);
    assert.ok(moving[1]!>30);
    assert.ok(moving[2*2]!>30);
    assert.ok(moving[3*2]!<-30);
    const hubTravel=Math.hypot(moving[8]!,moving[9]!);
    assert.ok(hubTravel<Math.abs(moving[1]!)*.02, `hub moved ${hubTravel} against rim ${moving[1]}`);
    assert.deepEqual(search,rest);
  }
});

test("rim wind scales with the overview and eases down when the user begins selecting",()=>{
  const nodes=[
    {id:"east",x:600,y:0},{id:"west",x:-600,y:0},{id:"north",x:0,y:-300},{id:"south",x:0,y:300},
  ].map(node=>({...node,vx:0,vy:0,fx:null,fy:null,degree:1,radius:60}));
  for (const scale of [.06,.13,1.2]) {
    const motion=new PersistentMotion();
    motion.resetLayout(scale);
    for(let i=0;i<320;i++)motion.step(nodes,true,false);
    const wind=motion.step(nodes,true,false)!;
    assert.ok(Math.abs(wind.impulse*scale*90-4.55)<.01);
    assert.equal(wind.centerX,0);
    assert.equal(wind.centerY,0);
    assert.equal(wind.inverseRadiusX,1/600);
    assert.equal(wind.inverseRadiusY,1/300);
    const pause=motion.step(nodes,false,false)!;
    assert.ok(pause.impulse<wind.impulse&&pause.impulse>wind.impulse*.8);
    for(let i=0;i<90;i++)motion.step(nodes,false,false);
    assert.equal(motion.step(nodes,false,false),undefined);
    assert.equal(motion.step(nodes,true,true),undefined);
  }
});

test("search respawns across all four viewport sides with a separate half-second center ramp",()=>{
  const camera={x:90,y:30,scale:.5},viewport={width:800,height:600};
  const nodes=Array.from({length:4},(_,index)=>({id:String(index),x:0,y:0,preserve:false,degree:1,radius:4}));
  const spawns=nodes.map((node,index)=>({...searchArrival(node.id,index,camera,viewport,node.radius),delay:index*500/3}));
  assert.ok(spawns[0]!.x*camera.scale+camera.x<0);
  assert.ok(spawns[1]!.y*camera.scale+camera.y<0);
  assert.ok(spawns[2]!.x*camera.scale+camera.x>viewport.width);
  assert.ok(spawns[3]!.y*camera.scale+camera.y>viewport.height);
  const respawn=new SearchRespawn(nodes,spawns);
  assert.equal(respawn.initial.length,0);
  assert.deepEqual(respawn.advance(250).map(node=>node.id),["0"]);
  assert.equal(respawn.centerWeights.get("0"),0);
  assert.deepEqual(respawn.advance(250).map(node=>node.id),["1"]);
  assert.equal(respawn.centerWeights.get("0"),.5);
  assert.equal(respawn.centerWeights.get("1"),0);
  assert.deepEqual(respawn.advance(500).map(node=>node.id),["2","3"]);
  assert.equal(respawn.centerWeights.has("0"),false);
  assert.equal(respawn.centerWeights.get("3"),0);
  respawn.advance(10);
  assert.equal(respawn.active,false);
});

test("settlement is independent of the search spawn and center-ramp window",()=>{
  const worker=harness();
  const version=WORKER_PROTOCOL_VERSION;
  const nodes=[{id:"returning",x:0,y:0,preserve:false,degree:1,radius:4}];
  worker.runtime.onMessage({type:"init",version,revision:1,nodes:[],edges:[],forces:{center:.55,repel:0,link:0,distance:250}});
  worker.runtime.onMessage({type:"topology",version,revision:2,nodes,edges:[],arrivals:[{id:"returning",x:1900,y:0,delay:0}]});
  assert.equal(worker.runtime.inspect().nodeIds?.length,0);
  const x=()=>{
    const message=worker.messages.at(-1);
    assert.ok(message?.type==="coordinates"&&message.transport==="transfer");
    return message.coords[0]!;
  };
  assert.equal(worker.runNext(),true);
  assert.equal(x(),1900);
  for(let i=0;i<30;i++) worker.runNext();
  const during=x();
  assert.notEqual(during,1900);
  assert.ok(Math.abs(during)>10);
  for(let i=0;i<100;i++) worker.runNext();
  assert.ok(Math.abs(x())<Math.abs(during));
});

test("both engines apply either rim direction and keep the contact cushion", async()=>{
  const wasm = readFileSync(new URL("../graph-sim.wasm",import.meta.url));
  for (const engine of [new JavaScriptSimulationEngine(), await createWasmSimulationEngine(wasm)]) {
    engine.updateForces({center:0,repel:0,link:0,distance:250});
    for(const direction of [1,-1]){
      engine.reconcile([
        {id:"hub",preserve:false,x:300,y:0,radius:60,degree:25},
        {id:"neighbor",preserve:false,x:300,y:110,radius:60,degree:1},
      ],[]);
      engine.tick(.3,undefined,{wind:{centerX:0,centerY:0,inverseRadiusX:1/300,inverseRadiusY:1/900,impulse:4*direction}});
      const [hub,neighbor] = engine.snapshot();
      assert.ok(direction*(hub!.y+neighbor!.y-110)>1,`${engine.kind} rim impulse ${direction}`);
      assert.ok(neighbor!.y-hub!.y>116.8, engine.kind);
    }
  }
});

test("the rim breeze fades in slowly after a still start",()=>{
  const motion=new PersistentMotion();
  const nodes=[-600,600].map(x=>({id:String(x),x,y:0,vx:0,vy:0,fx:null,fy:null,degree:1,radius:4}));
  let early=0,full=0;
  for(let tick=0;tick<300;tick++){
    const impulse=motion.step(nodes,true,false,2)?.impulse??0;
    if(tick===11)early=impulse;
    if(tick===299)full=impulse;
  }
  assert.ok(early<full*.15,`first 200 ms applied ${early/full} of full strength`);
});

test("counterclockwise wind still reaches Wasm after one minute and responds to force nine",async()=>{
  const wasm=readFileSync(new URL("../graph-sim.wasm",import.meta.url));
  const engine=await createWasmSimulationEngine(wasm),version=WORKER_PROTOCOL_VERSION;
  const worker=harness(false,engine);
  const nodes=Array.from({length:12},(_,i)=>({id:String(i),preserve:false,
    x:900*Math.cos(i*Math.PI/6),y:900*Math.sin(i*Math.PI/6),radius:4,degree:1}));
  worker.runtime.onMessage({type:"init",version,revision:1,nodes,edges:[],forces:{center:0,repel:0,link:0,distance:250},overviewScale:.13});
  worker.runtime.onMessage({type:"persistent-motion",version,active:true,force:2,queryActive:false});
  for(let tick=0;tick<3600;tick++){
    if(tick<42)for(const node of engine.snapshot()){
      node.vx=node.y*.006;
      node.vy=-node.x*.006;
    }
    assert.ok(worker.runNext());
  }
  function turn(ticks:number){
    const start=engine.snapshot().map(({x,y})=>({x,y}));
    for(let tick=0;tick<ticks;tick++)assert.ok(worker.runNext());
    return engine.snapshot().reduce((total,node,i)=>{
      const before=start[i]!;
      return total+(before.x*node.y-before.y*node.x)/Math.hypot(before.x,before.y);
    },0)/nodes.length;
  }
  const slow=turn(120);
  assert.ok(slow<-5,`late rim travel at force two was ${slow}`);
  worker.runtime.onMessage({type:"persistent-motion",version,active:true,force:9,queryActive:false});
  const fast=turn(120);
  assert.ok(fast<slow*2,`late rim travel at force nine was ${fast} versus ${slow}`);
});

test("shared coordinate packets republish IDs when a later search cohort is admitted",()=>{
  const worker=harness(true),version=WORKER_PROTOCOL_VERSION;
  const nodes=[
    {id:"early",preserve:false,x:300,y:0,radius:4,degree:1},
    {id:"late",preserve:false,x:600,y:0,radius:4,degree:1},
  ];
  worker.runtime.onMessage({type:"init",version,revision:1,nodes:[],edges:[],forces});
  worker.runtime.onMessage({type:"topology",version,revision:2,nodes,edges:[],
    arrivals:[{id:"early",x:600,y:0,delay:0},{id:"late",x:1200,y:0,delay:400}]});
  worker.runNext();
  let packet=worker.messages.at(-1);
  assert.ok(packet?.type==="coordinates"&&packet.transport==="shared");
  assert.deepEqual(packet.ids,["early"]);
  for(let i=0;i<30;i++)worker.runNext();
  const added=worker.messages.find(message=>message.type==="coordinates"&&message.transport==="shared"&&message.ids?.includes("late"));
  assert.ok(added?.type==="coordinates"&&added.transport==="shared");
  assert.equal(added.revision,2);
  assert.deepEqual(added.ids,["early","late"]);
});

test("rapid pointer input publishes at worker cadence without losing the final drag position",()=>{
  const worker=harness(),version=WORKER_PROTOCOL_VERSION;
  init(worker);
  worker.runtime.onMessage({type:"dragStart",version,id:"a",x:0,y:0});
  const before=worker.messages.length;
  for(let i=1;i<=120;i++)worker.runtime.onMessage({type:"dragMove",version,id:"a",x:i,y:-i});
  assert.equal(worker.messages.length,before);
  worker.runNext();
  const packet=worker.messages.at(-1);
  assert.ok(packet?.type==="coordinates"&&packet.transport==="transfer");
  assert.deepEqual([...packet.coords.slice(0,2)],[120,-120]);
  worker.runtime.onMessage({type:"dragEnd",version,id:"a"});
  assert.equal(worker.runtime.inspect().scheduled,true);
});

test("drift spans zero to triple strength and its sector stays active after five minutes",()=>{
  const nodes=[-400,400].map((x,index)=>({id:String(index),x,y:0,vx:0,vy:0,fx:null,fy:null,degree:1,radius:60}));
  const motion=new PersistentMotion();
  for(let i=0;i<320;i++)motion.step(nodes,true,false);
  const regular=motion.step(nodes,true,false)!;
  let later=regular;
  for(let i=0;i<18_000;i++)later=motion.step(nodes,true,false,3)!;
  assert.ok(Math.abs(later.impulse/regular.impulse-3)<.001);
  assert.notEqual(later.phaseY,regular.phaseY);
  assert.ok(Math.hypot(later.phaseX!,later.phaseY!)<1);
  assert.equal(motion.step(nodes,true,false,0),undefined);
});

test("samples separate worker progress, drag tracking and returning cohorts",()=>{
  let now=0;
  const worker=harness(false,undefined,()=>now),version=WORKER_PROTOCOL_VERSION;
  const advance=(count:number)=>{for(let i=0;i<count;i++){now+=17;assert.ok(worker.runNext());}};
  initStartup(worker);
  advance(65);
  worker.runtime.onMessage({type:"dragStart",version,id:"a",x:170,y:20});
  advance(1);
  worker.runtime.onMessage({type:"dragMove",version,id:"a",x:-40,y:60});
  advance(1);
  const packet=worker.messages.at(-1);
  assert.ok(packet?.type==="coordinates"&&packet.transport==="transfer");
  assert.deepEqual([...packet.coords.slice(0,2)],[-40,60]);
  worker.runtime.onMessage({type:"dragEnd",version,id:"a"});
  worker.runtime.onMessage({type:"topology",version,revision:2,nodes:[
    {...nodes[0]!,preserve:true}, {...nodes[1]!,preserve:true},
  ],edges,arrivals:[{id:"b",x:1500,y:10,delay:330}],heat:1});
  advance(100);
  const samples=worker.messages.flatMap(message=>message.type==="coordinates"&&message.metrics.physicsSample?[message.metrics.physicsSample]:[]);
  const marks=samples.flatMap(sample=>sample.marks.map(mark=>mark.event));
  for(const mark of ["startup","drag-start","drag-end","search-return-start","arrival-cohort","arrival-ramp-complete"])
    assert.ok(marks.includes(mark),mark);
  assert.ok(samples.some(sample=>sample.phase==="drag"&&sample.dragError===0));
  assert.ok(samples.some(sample=>sample.phase==="search-return"&&sample.pendingArrivals===1&&sample.contact));
  assert.ok(samples.some(sample=>sample.movingNodes>0&&sample.ticks>0));
});

test("the worker matches coherent startup rotation and can choose the opposite direction after search",()=>{
  const version=WORKER_PROTOCOL_VERSION;
  class RotatingFixture extends JavaScriptSimulationEngine {
    rotation=1;
    impulses:number[]=[];
    override tick(...args:Parameters<JavaScriptSimulationEngine["tick"]>){
      const [, ,controls]=args;
      this.impulses.push(controls?.wind?.impulse??0);
      // Velocities represent motion from the solver during startup and return.
      for(const node of this.snapshot()){
        node.vx=2-this.rotation*node.y*.006;
        node.vy=-.3+this.rotation*node.x*.006;
      }
    }
  }
  const engine=new RotatingFixture();
  const worker=harness(false,engine);
  function send(message:Record<string,unknown>){
    worker.runtime.onMessage({...message,version});
  }
  const nodes=Array.from({length:12},(_,index)=>({id:String(index),x:Math.cos(index*Math.PI/6)*640,y:Math.sin(index*Math.PI/6)*450,
    preserve:false,degree:1,radius:10}));
  send({type:"init",revision:1,nodes,edges:[],forces:{center:0,repel:0,link:0,distance:250},heat:.3});
  send({type:"persistent-motion",active:true,queryActive:false});
  for(let i=0;i<300;i++)assert.ok(worker.runNext());
  const before=engine.impulses.at(-1)!;
  assert.ok(before>0);
  send({type:"persistent-motion",active:false,queryActive:true});
  engine.rotation=-1;
  const startSearch=engine.impulses.length;
  for(let i=0;i<45;i++)assert.ok(worker.runNext());
  assert.ok(engine.impulses.slice(startSearch).every(value=>value===0));
  send({type:"search-forces",queryActive:false,reassessMotion:true});
  send({type:"persistent-motion",active:true,queryActive:false});
  const startReturn=engine.impulses.length;
  for(let i=0;i<120;i++)assert.ok(worker.runNext());
  const resumed=engine.impulses.slice(startReturn);
  assert.ok(resumed.slice(0,14).every(value=>value===0));
  assert.ok(resumed.every(value=>value<=0));
  assert.ok(Math.abs(resumed.find(value=>value<0)!)<before*.1);
  assert.ok(resumed.at(-1)!<-before*.9);
});

test("radial settling and translation keep the previous drift direction",()=>{
  const motion=new PersistentMotion();
  const nodes=Array.from({length:8},(_,index)=>{
    const x=300*Math.cos(index*Math.PI/4),y=250*Math.sin(index*Math.PI/4);
    return {id:String(index),x,y,vx:-y*.01,vy:x*.01,fx:null,fy:null,radius:4,degree:1};
  });
  motion.observeNewDirection();
  let result;
  for(let i=0;i<24;i++)result=motion.observe(nodes,true)??result;
  assert.deepEqual(result,{direction:1,observed:true});
  motion.observeNewDirection();
  for(const node of nodes){node.vx=12-node.x*.08;node.vy=3-node.y*.08;}
  result=undefined;
  for(let i=0;i<65;i++)result=motion.observe(nodes,true)??result;
  assert.deepEqual(result,{direction:1,observed:false});
});

test("settled drift changes direction only after sustained opposition and eases the change",()=>{
  const motion=new PersistentMotion();
  const nodes=Array.from({length:10},(_,i)=>{
    const angle=i*Math.PI/5,x=450*Math.cos(angle),y=450*Math.sin(angle);
    return {id:String(i),x,y,vx:y*.02,vy:-x*.02,fx:null,fy:null,radius:4,degree:1};
  });
  for(let i=0;i<299;i++){
    assert.equal(motion.observe(nodes,true,true,2),undefined);
    motion.step(nodes,true,false,2);
  }
  assert.deepEqual(motion.observe(nodes,true,true,2),{direction:-1,observed:true});
  assert.ok(motion.step(nodes,true,false,2)!.impulse>0);
  let wind;
  for(let i=0;i<100;i++)wind=motion.step(nodes,true,false,2);
  assert.ok(wind!.impulse<0);
});

test("a stalled drift tests unforced motion before it tries to push harder",()=>{
  const motion=new PersistentMotion();
  const nodes=Array.from({length:12},(_,i)=>{
    const angle=i*Math.PI/6;
    return {id:String(i),x:450*Math.cos(angle),y:450*Math.sin(angle),vx:0,vy:0,fx:null,fy:null,radius:4,degree:1};
  });
  let impulse=0;
  for(let tick=0;tick<900;tick++){
    // A slow natural counterclockwise turn is visible only after the breeze eases away.
    const angularSpeed=tick>300&&impulse<.03?-.001:0;
    for(const n of nodes){n.vx=-n.y*angularSpeed;n.vy=n.x*angularSpeed;}
    motion.observe(nodes,true,true,2);
    impulse=motion.step(nodes,true,false,2)?.impulse??0;
  }
  assert.ok(impulse<0,"a previously clockwise wind now follows the revealed counterclockwise motion");
});

test("an inconclusive stall check restores a traveling rim breeze even at maximum drift",()=>{
  const nodes=Array.from({length:48},(_,index)=>{
    const angle=index*Math.PI/24;
    return {id:String(index),x:600*Math.cos(angle),y:360*Math.sin(angle),vx:0,vy:0,fx:null,fy:null,radius:4,degree:1};
  });
  for(const force of [2,9]){
    const motion=new PersistentMotion();
    let checks=0,wasChecking=false,initial,restored;
    for(let tick=0;tick<2100;tick++){
      const result=motion.observe(nodes,true,true,force);
      const checking=motion.testingUnforcedRotation;
      if(checking&&!wasChecking)checks++;
      wasChecking=checking;
      const wind=motion.step(nodes,true,false,force);
      if(tick===200)initial=wind;
      if(result)assert.deepEqual(result,{observed:false,direction:1});
      if(tick===2099)restored=wind;
    }
    assert.ok(initial&&restored&&restored.impulse>0);
    assert.ok(Math.hypot(restored.phaseX??0,restored.phaseY??0)>.65,"after a stall the force moves around different rim sectors");
    assert.ok(restored.inverseRadiusX>initial.inverseRadiusX*1.2,"a wider band lets linked neighbors carry the movement");
    assert.equal(checks,1,"an inconclusive check must leave enough time for the wind to work");
    assert.equal(motion.step(nodes,true,true,force),undefined,"search still suspends wind");
  }
});

test("both solvers show sustained rim travel after a stiff layout absorbs the steady breeze",async()=>{
  const wasm=readFileSync(new URL("../graph-sim.wasm",import.meta.url));
  const scale=.13,force=2;
  for(const engine of [new JavaScriptSimulationEngine(),await createWasmSimulationEngine(wasm)]){
    engine.updateForces({center:.85,repel:6,link:.97,distance:150,aspect:2});
    engine.reconcile([
      {id:"a",x:1616.556,y:378.570,radius:26,degree:1,preserve:false},
      {id:"b",x:1709.087,y:139.333,radius:8.044,degree:1,preserve:false},
    ],edges);
    for(let tick=0;tick<900;tick++)engine.tick(.3);
    const motion=new PersistentMotion();
    motion.resetLayout(scale);
    let travel=0;
    for(let tick=0;tick<=5400;tick++){
      const frame=engine.snapshot();
      const {x,y}=frame[0]!;
      motion.observe(frame,true,true,force);
      engine.tick(.3,undefined,{wind:motion.step(frame,true,false,force)});
      if(tick>4200)travel+=Math.abs(x*frame[0]!.y-y*frame[0]!.x)*scale/Math.hypot(x,y);
    }
    assert.ok(travel>2,`${engine.kind} rim traveled ${travel} px in the final twenty seconds`);
  }
});

test("returning members near one family region enter through the same neighborhood",()=>{
  const camera={scale:1,x:500,y:400},viewport={width:1000,height:800};
  const eastFamily={x:320,y:0};
  const arrivals=Array.from({length:20},(_,i)=>searchArrival(`family-${i}.md`,i,camera,viewport,4,eastFamily));
  assert.ok(arrivals.every(point=>point.x>500),"family on the right should not start at the far left or cross through the center");
  assert.ok(new Set(arrivals.map(point=>point.delay)).size>3,"entry times still vary independently");
});
