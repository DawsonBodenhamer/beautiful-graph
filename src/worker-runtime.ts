import {JavaScriptSimulationEngine} from "./javascript-simulation-engine.ts";
import {contactMarginForOverview, DEFAULT_BODY_MARGIN, resolveBodyContacts} from "./body-clearance.ts";
import {SearchRespawn} from "./search-return.ts";
import { DEFAULT_DRIFT_FORCE, MAX_DRIFT_FORCE } from "./defaults.ts";
import {PersistentMotion} from "./persistent-motion.ts";
import {SharedCoordinateWriter} from "./coordinate-transport.ts";
import {PhysicsDiagnostics,type WorkerPhysicsSample} from "./physics-diagnostics.ts";
import type {ContactDiagnostics,SearchForces,SimulationEngine} from "./simulation-contract.ts";
import {ALPHA_DECAY,ALPHA_INITIAL,ALPHA_MIN,ALPHA_TARGET_REST,AUTOMATIC_WAKE_ALPHA,DRAG_ALPHA_TARGET,WORKER_PROTOCOL_VERSION,WORKER_TICK_INTERVAL_MS,alphaDecayForTicks,isGraphWorkerRequest,type GraphWorkerRequest,type GraphWorkerResponse} from "./worker-protocol.ts";

export type WorkerRuntimeDependencies={post:(message:GraphWorkerResponse,transfer?:Transferable[])=>void;setTimer:(callback:()=>void,delay:number)=>unknown;clearTimer:(timer:unknown)=>void;createEngine?:()=>SimulationEngine|Promise<SimulationEngine>;supportsSharedMemory?:()=>boolean;now?:()=>number};

export function createGraphWorkerRuntime(deps:WorkerRuntimeDependencies){
  const motion = new PersistentMotion(),diagnostics=new PhysicsDiagnostics();
  const now=deps.now??(()=>performance.now());
  let physicsSample:WorkerPhysicsSample|undefined;
  let dragTarget:{id:string;x:number;y:number}|undefined;
  let motionActive = false;
  let queryActive = false;
  let targetDriftForce = DEFAULT_DRIFT_FORCE, driftForce = targetDriftForce;
  const setDriftForce = (value = DEFAULT_DRIFT_FORCE) => {
    targetDriftForce = Number.isFinite(value) ? Math.max(0, Math.min(MAX_DRIFT_FORCE, value)) : DEFAULT_DRIFT_FORCE;
  };
  let windActive = false;
  let searchReturn: SearchRespawn | undefined;
  let returnEdges:Extract<GraphWorkerRequest,{type:"topology"}>["edges"]=[];
  let lastReturnTick: number | undefined;
  let searchForces:SearchForces|undefined;
  let searchRamp:{from:SearchForces;to:SearchForces;step:number}|undefined;
  let engine:SimulationEngine|undefined,revision=0,alpha=ALPHA_INITIAL,alphaTarget=ALPHA_TARGET_REST,alphaDecay=ALPHA_DECAY,warmupTicks=0,warmupCoolingTicks=0,timer:unknown,disposed=false,active=true,initializing=false,serial=0,pending:GraphWorkerRequest[]=[],sharedEnabled=(deps.supportsSharedMemory?.()??typeof SharedArrayBuffer!=="undefined"),sharedWriter:SharedCoordinateWriter|undefined,publishedRevision=-1,lastTickMs=0,dragging=false;
  let radiiChanged = true;
  let contactMargin = DEFAULT_BODY_MARGIN;
  const applyOverviewSpacing = (scale?: number) => {
    if (scale !== undefined && Number.isFinite(scale) && scale > 0) contactMargin = contactMarginForOverview(scale);
    engine?.setContactMargin(contactMargin);
  };
  const publish=(type:"coordinates"|"sleep")=>{if(!engine)return;const state=engine.snapshot(),orderChanged=publishedRevision!==revision,metrics={tickMs:lastTickMs,...engine.memoryUsage(),windActive,physicsSample},settled=!searchReturn&&(state.length===0||!dragging&&warmupTicks===0&&alpha<=alphaTarget+ALPHA_MIN),radii=orderChanged||radiiChanged?Float32Array.from(state,node=>node.radius):undefined;physicsSample=undefined;if(sharedEnabled){try{sharedWriter??=new SharedCoordinateWriter();const resized=sharedWriter.ensureCapacity(state.length),publication=sharedWriter.publishPoints(state);deps.post({type,version:WORKER_PROTOCOL_VERSION,revision,transport:"shared",publication:publication.publication,count:publication.count,ids:orderChanged?state.map(node=>node.id):undefined,radii,buffer:resized?publication.buffer:undefined,alpha,metrics,settled});publishedRevision=revision;radiiChanged=false;return}catch{sharedEnabled=false;sharedWriter=undefined}}const ids=state.map(node=>node.id),coords=new Float32Array(state.length*2);for(let index=0;index<state.length;index++){const node=state[index]!;coords[index*2]=node.x;coords[index*2+1]=node.y}deps.post({type,version:WORKER_PROTOCOL_VERSION,revision,transport:"transfer",ids,coords,radii,alpha,metrics,settled},radii?[coords.buffer,radii.buffer]:[coords.buffer]);publishedRevision=revision;radiiChanged=false};
  const cancel=()=>{if(timer!==undefined)deps.clearTimer(timer);timer=undefined};
  const shouldRun=()=>!disposed&&active&&!initializing&&!!engine&&(engine.snapshot().length>0||!!searchReturn?.active)&&(alpha>=ALPHA_MIN||alphaTarget>=ALPHA_MIN);
  const schedule=(delay=WORKER_TICK_INTERVAL_MS)=>{if(timer===undefined&&shouldRun())timer=deps.setTimer(run,delay)};
  const wake=(requested=AUTOMATIC_WAKE_ALPHA)=>{if(Number.isFinite(requested)&&requested>alpha)alpha=requested;schedule()};
  const useCoolingBudget=(ticks?:number)=>{alphaDecay=typeof ticks==="number"&&Number.isFinite(ticks)&&ticks>0?alphaDecayForTicks(Math.max(1,Math.round(ticks))):ALPHA_DECAY};
  const finishInit=(selected:SimulationEngine,message:Extract<GraphWorkerRequest,{type:"init"}>,token:number)=>{if(disposed||token!==serial){selected.dispose();return}engine=selected;engine.updateForces(message.forces);setDriftForce(message.forces.drift);driftForce=targetDriftForce;contactMargin=DEFAULT_BODY_MARGIN;applyOverviewSpacing(message.overviewScale);engine.reconcile(message.nodes,message.edges);resolveBodyContacts(engine.snapshot(),undefined,contactMargin);diagnostics.mark("startup",now(),message.nodes.length);motion.resetLayout(message.overviewScale);motion.observeNewDirection(true);initializing=false;deps.post({type:"ready",version:WORKER_PROTOCOL_VERSION,revision,engine:engine.kind});publish("coordinates");wake(message.heat??ALPHA_INITIAL);const queued=pending;pending=[];for(const item of queued)handle(item)};
  const fail=(error:unknown)=>{initializing=false;deps.post({type:"failure",version:WORKER_PROTOCOL_VERSION,message:error instanceof Error?error.message:"Graph simulation engine initialization failed."})};
  const initialize=(message:Extract<GraphWorkerRequest,{type:"init"}>)=>{cancel();engine?.dispose();engine=undefined;pending=[];revision=message.revision;publishedRevision=-1;dragTarget=undefined;alpha=ALPHA_INITIAL;alphaTarget=ALPHA_TARGET_REST;dragging=false;windActive=false;warmupTicks=0;warmupCoolingTicks=0;useCoolingBudget(message.coolingTicks);initializing=true;const token=++serial;try{const selected=deps.createEngine?.()??new JavaScriptSimulationEngine();if(selected instanceof Promise)void selected.then(value=>finishInit(value,message,token)).catch(fail);else finishInit(selected,message,token)}catch(error){fail(error)}};
  const useNormalCooling=()=>{warmupTicks=0;warmupCoolingTicks=0;alphaDecay=ALPHA_DECAY};
  const tick=()=>{if(!engine)return;if(warmupTicks>0){warmupTicks--;alpha+=(DRAG_ALPHA_TARGET-alpha)*ALPHA_DECAY;if(warmupTicks===0&&warmupCoolingTicks>0)alphaDecay=1-Math.pow(ALPHA_MIN/Math.max(ALPHA_MIN,alpha-alphaTarget),1/warmupCoolingTicks)}else alpha+=(alphaTarget-alpha)*alphaDecay;const started=now();
    if(searchRamp){
      const {from,to}=searchRamp,t=++searchRamp.step/14,ease=t*t*(3-2*t);
      const mix=(a:number,b:number)=>a+(b-a)*ease;
      searchForces={
        populationRatio:mix(from.populationRatio,to.populationRatio),density:mix(from.density,to.density),
        centerX:mix(from.centerX,to.centerX),centerY:mix(from.centerY,to.centerY),
        radiusX:mix(from.radiusX,to.radiusX),radiusY:mix(from.radiusY,to.radiusY),
      };
      if(t>=1)searchRamp=undefined;
    }
    if (searchReturn) {
      const delta = lastReturnTick === undefined ? WORKER_TICK_INTERVAL_MS :
        Math.max(WORKER_TICK_INTERVAL_MS, started - lastReturnTick);
      lastReturnTick = started;
      const arrivals = searchReturn.advance(delta);
      if (arrivals.length) {
        diagnostics.mark("arrival-cohort",started,arrivals.length);
        const survivors = engine.snapshot().map(node => ({ id: node.id, degree: node.degree,
          radius: node.radius, preserve: true }));
        engine.reconcile([...survivors, ...arrivals], returnEdges);
        publishedRevision = -1;
      }
      if (!searchReturn.active) {
        diagnostics.mark("arrival-ramp-complete",started);
        searchReturn = undefined;
        returnEdges = [];
      }
    }
    driftForce += (targetDriftForce - driftForce) * .035;
    if (Math.abs(targetDriftForce - driftForce) < .005) driftForce = targetDriftForce;
    const nodes=engine.snapshot(), driftReady=warmupTicks===0&&alpha<=alphaTarget+.04;
    if(!queryActive&&!dragging&&!searchReturn){
      const wasProbing=motion.testingUnforcedRotation;
      const decision=motion.observe(nodes,driftReady,motionActive,driftForce);
      if(!wasProbing&&motion.testingUnforcedRotation)diagnostics.mark("drift-unforced-check",started);
      if(decision){
        const direction=decision.direction===1?"clockwise":"counterclockwise";
        diagnostics.mark(decision.observed?`drift-direction-${direction}`:`drift-direction-kept-${direction}`,started);
      }
    }
    const wind = motion.step(nodes, motionActive&&!dragging&&driftReady, !!searchReturn||queryActive, driftForce);
    windActive = !!wind;
    const phase=dragging?"drag":searchReturn?"search-return":searchForces?"search":
      alpha>alphaTarget+.04?"settling":"continuous";
    const sample=diagnostics.due(started,phase!=="continuous");
    const contactDiagnostics:ContactDiagnostics|undefined=sample?
      {passes:0,corrections:0,limitedPairs:0,deepestPaintedOverlap:0,largestCorrection:0}:undefined;
    engine.tick(alpha,searchForces,{wind,centerWeights:searchReturn?.centerWeights,contactDiagnostics});
    lastTickMs=now()-started;
    diagnostics.recordTick(lastTickMs,engine.snapshot());
    if(sample){
      const nodes=engine.snapshot(),dragged=dragTarget?nodes.find(node=>node.id===dragTarget?.id):undefined;
      const dragError=dragTarget&&dragged?Math.hypot(dragTarget.x-dragged.x,dragTarget.y-dragged.y):undefined;
      physicsSample=diagnostics.take(started,nodes,{phase,warmupTicks,pendingArrivals:searchReturn?.pending.size??0,
        centerRamps:searchReturn?.centerWeights.size??0,alphaTarget,wind:windActive,dragError,driftForce,windImpulse:wind?.impulse,...motion.motionState()},contactDiagnostics);
    }
  };
  function run(){
    timer=undefined;
    if(!shouldRun())return;
    const start=now();
    try{tick();publish("coordinates")}catch(error){cancel();disposed=true;deps.post({type:"failure",version:WORKER_PROTOCOL_VERSION,message:error instanceof Error?error.message:"Graph simulation failed."});return}
    if(shouldRun())schedule(Math.max(4,WORKER_TICK_INTERVAL_MS-(now()-start)));
    else{publish("sleep");useNormalCooling()}
  }
  const handle=(message:GraphWorkerRequest)=>{
    if(disposed)return;if(message.type==="dispose"){disposed=true;serial++;pending=[];cancel();engine?.dispose();engine=undefined;searchForces=searchRamp=undefined;return}if(message.type==="activity"){if(active!==message.active)diagnostics.mark(message.active?"visible":"hidden",now());active=message.active;if(active)schedule();else{cancel();lastReturnTick=undefined;}return}if(message.type==="init"){queryActive=false;searchReturn=undefined;searchForces=searchRamp=undefined;initialize(message);return}if(initializing){pending.push(message);return}if(!engine)return;
    if(message.type==="persistent-motion"){motionActive=message.active;if(message.force!==undefined)setDriftForce(message.force);if(message.queryActive!==undefined)queryActive=message.queryActive;return}
    if(message.type==="search-forces"){
      const to=message.search;
      queryActive=message.queryActive??!!to;
      if(message.reassessMotion&&!queryActive)motion.observeNewDirection();
      diagnostics.mark(to?"search-forces-start":"search-forces-clear",now());
      if(to)searchRamp={from:searchForces??{...to,populationRatio:1,density:0},to,step:0};
      else searchForces=searchRamp=undefined;
      wake();return;
    }
    if(message.type==="topology"){
      useCoolingBudget(message.coolingTicks);
      warmupTicks=Math.max(0,Math.round(message.warmupTicks??0));
      warmupCoolingTicks=message.coolingTicks??0;
      revision=message.revision;
      diagnostics.mark(message.arrivals?.length?"search-return-start":"topology",now(),message.arrivals?.length??message.nodes.length);
      const existing = new Set(engine.snapshot().map(node => node.id));
      const incoming = message.nodes.map(node => {
        const pending = node.preserve && !existing.has(node.id) ? searchReturn?.pending.get(node.id) : undefined;
        return pending ? { ...node, preserve:false, x:pending.x, y:pending.y } : node;
      });
      searchReturn = message.arrivals?.length ? new SearchRespawn(incoming, message.arrivals) : undefined;
      lastReturnTick = undefined;
      if (searchReturn) {
        motion.observeNewDirection();
        returnEdges = message.edges;
      } else {
        returnEdges = [];
      }
      applyOverviewSpacing(message.overviewScale);
      engine.reconcile(searchReturn?.initial ?? incoming, message.edges);
      motion.resetLayout(message.overviewScale);
      wake(message.heat);
      return;
    }
    if(message.type==="forces"){useNormalCooling();engine.updateForces(message.forces);setDriftForce(message.forces.drift);wake(message.heat);return}if(message.type==="weights"){useNormalCooling();engine.updateWeights(message.weights);radiiChanged=true;
      if (searchReturn) {
        for (const weight of message.weights) {
          const pending = searchReturn.pending.get(weight.id);
          if(pending){pending.degree=weight.degree;pending.radius=weight.radius;}
        }
      }
      wake(message.heat);return}
    if (message.type === "dragEnd") {
      dragging = false;
      dragTarget=undefined;
      diagnostics.mark("drag-end",now());
      engine.setPin(message.id,null,null);
      alphaTarget = ALPHA_TARGET_REST;
      wake(AUTOMATIC_WAKE_ALPHA);
      return;
    }
    if (message.type === "dragStart") {useNormalCooling();diagnostics.mark("drag-start",now());}
    dragging = true;
    dragTarget={id:message.id,x:message.x,y:message.y};
    engine.setPin(message.id,message.x,message.y);
    alphaTarget = DRAG_ALPHA_TARGET;
    wake(DRAG_ALPHA_TARGET);
    if (message.type === "dragStart") {
      resolveBodyContacts(engine.snapshot(),undefined,contactMargin);
      publish("coordinates");
    }
  };
  return{onMessage:(value:unknown)=>{if(!isGraphWorkerRequest(value)){deps.post({type:"failure",version:WORKER_PROTOCOL_VERSION,message:"Unsupported graph worker protocol message."});return}try{handle(value)}catch(error){cancel();deps.post({type:"failure",version:WORKER_PROTOCOL_VERSION,message:error instanceof Error?error.message:"Graph simulation message failed."})}},dispose:()=>handle({type:"dispose",version:WORKER_PROTOCOL_VERSION}),inspect:()=>({alpha,alphaTarget,scheduled:timer!==undefined,revision,nodeIds:engine?.snapshot().map(node=>node.id)??[],engine:engine?.kind})};
}
