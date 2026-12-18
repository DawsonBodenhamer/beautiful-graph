import { graphViewHarness } from "./helpers/graph-view-harness.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import type {App} from "obsidian";
import type {BeautifulGraphSettings} from "../src/types.ts";
import {buildGraphModel} from "../src/graph-model.ts";
import {metadataGraphReady} from "../src/startup-admission.ts";
import {chooseLabelDirection,constrainLabelPosition,graphLabelEnvelope,labelFitScale} from "../src/label-layout.ts";
import {JavaScriptSimulationEngine} from "../src/javascript-simulation-engine.ts";
import {createWasmSimulationEngine} from "../src/wasm-simulation-engine.ts";
import {DEFAULT_FORCES} from "../src/defaults.ts";
import {toSimulationForces} from "../src/simulation-contract.ts";
import {migrateV2Settings,V2_SETTINGS_VERSION} from "../src/settings-migration.ts";

test("cached link coverage is not readiness while metadata parsing or resolution is active",()=>{
  const paths=["a.md"],links={"a.md":{}};
  assert.equal(metadataGraphReady(paths,links,{}, {initialized:false,clean:true}),false);
  assert.equal(metadataGraphReady(paths,links,{}, {initialized:true,clean:false}),false);
  assert.equal(metadataGraphReady(paths,links,{}, {initialized:true,clean:true}),true);
});

test("entire long labels remain in circular and oval envelopes at every edge angle",()=>{
  for(const aspect of [1,2])for(const scale of [.04,.5,2]){
    const envelope=graphLabelEnvelope([{x:100,y:0,radius:12},{x:-100,y:0,radius:12},{x:0,y:100,radius:12}],4,scale,{x:500,y:300},aspect);
    for(const width of [40,250,1000])for(let angle=0;angle<Math.PI*2;angle+=Math.PI/16){
      const height=28,fit=labelFitScale(width,height,envelope),w=width*fit,h=height*fit,position=constrainLabelPosition({x:envelope.x+Math.cos(angle)*envelope.rx*1.2,y:envelope.y+Math.sin(angle)*envelope.ry*1.2},w,h,envelope);
      for(const dx of [-w/2,w/2])for(const dy of [-h/2,h/2])assert.ok(Math.hypot((position.x+dx-envelope.x)/envelope.rx,(position.y+dy-envelope.y)/envelope.ry)<=1+1e-10);
    }
  }
});

test("oval centering agrees across engines and circle behavior is unchanged",async()=>{
  const bytes=readFileSync(new URL("../graph-sim.wasm",import.meta.url));
  for(const aspect of [1,2]){
    const engines=[new JavaScriptSimulationEngine(),await createWasmSimulationEngine(bytes)];
    for(const engine of engines){engine.updateForces({...DEFAULT_FORCES,aspect});engine.reconcile([{id:"a",preserve:false,x:100,y:100,degree:0,radius:4}],[]);engine.tick(.3)}
    const [js,wasm]=engines.map(engine=>engine.snapshot()[0]!);
    assert.ok(Math.abs(js!.x-wasm!.x)<1e-9);assert.ok(Math.abs(js!.y-wasm!.y)<1e-9);
    assert.ok(Math.abs(js!.vy/js!.vx-aspect)<1e-9);
    if(aspect>1)assert.ok(js!.x>js!.y);else assert.equal(js!.x,js!.y);
  }
});

test("old and malformed oval settings default safely and compatible presets persist",()=>{
  const settings={forces:{...DEFAULT_FORCES,aspect:NaN},forcePresets:{wide:{...DEFAULT_FORCES,aspect:2},old:{center:.2,repel:4,link:.3,distance:120}},storedNodeCount:4} as unknown as BeautifulGraphSettings;
  migrateV2Settings(settings,V2_SETTINGS_VERSION,DEFAULT_FORCES);
  assert.equal(settings.forces.aspect,1);assert.equal(settings.forcePresets.wide!.aspect,2);assert.equal(settings.forcePresets.old!.aspect,1);assert.equal(settings.storedNodeCount,4);
  assert.equal(toSimulationForces({...DEFAULT_FORCES,aspect:-5}).aspect,1);
});

test("twenty incoming child links outweigh fifty sibling links without changing physical degrees",()=>{
  const parent="wiki/parent/index.md",sibling="wiki/siblings/a.md",paths=[parent,"wiki/siblings/index.md",sibling,...Array.from({length:20},(_,i)=>`wiki/parent/child${i}.md`),...Array.from({length:50},(_,i)=>`wiki/siblings/sibling${i}.md`)];
  const links:Record<string,Record<string,number>>=Object.fromEntries(paths.map(path=>[path,{}]));
  for(const path of paths.filter(path=>path.includes("/child"))){links[parent]![path]=1;links[path]![parent]=1}
  for(const path of paths.filter(path=>path.startsWith("wiki/siblings/")&&!path.endsWith("index.md"))){links["wiki/siblings/index.md"]![path]=1;if(path!==sibling)links[path]![sibling]=1}
  const files=paths.map(path=>({path,basename:path.split("/").at(-1)!.slice(0,-3),parent:{path:path.slice(0,path.lastIndexOf("/")),name:"folder"}})),app={vault:{getMarkdownFiles:()=>files},metadataCache:{resolvedLinks:links,getFileCache:()=>({})}} as unknown as App;
  const settings={replaceUnderscores:true,capitalizeDirectories:true,groups:[{id:"parent",root:"wiki/parent",color:"#ffffff",icon:"",visible:true,origin:"manual",order:0}],other:{visible:true,color:"#ffffff",icon:""},rootIndex:{enabled:false,includeLinked:false},display:{showOrphans:true}} as unknown as BeautifulGraphSettings;
  const model=buildGraphModel(app,settings),p=model.nodes.find(node=>node.id===parent)!,s=model.nodes.find(node=>node.id===sibling)!;
  assert.equal(p.degree,20);assert.equal(s.degree,51);assert.ok(p.baseRadius>s.baseRadius);assert.equal(p.radius,Math.max(...model.nodes.filter(n=>!n.alwaysLabel).map(n=>n.baseRadius)));assert.equal(s.radius,s.baseRadius);
});

test("direction fast path matches the exhaustive pressure search and its hysteresis",()=>{
  const prior={x:0,y:-1},directions=[{x:1,y:0},{x:0,y:1},{x:-1,y:0}];
  for(let trial=0;trial<200;trial++){
    const scores=new Map([prior,...directions].map((point,index)=>[point,(trial*(index+3)+index*7)%53])),pressure=(point:typeof prior)=>scores.get(point)!;
    const best=directions.reduce((chosen,candidate)=>pressure(candidate)<pressure(chosen)?candidate:chosen,prior),expected=pressure(prior)<=pressure(best)*1.15+8?prior:best;
    assert.equal(chooseLabelDirection(prior,directions,pressure),expected);
  }
  let calls=0;assert.equal(chooseLabelDirection(prior,directions,point=>{calls++;return point===prior?0:12}),prior);assert.equal(calls,1);
});

test("a drift-only history or preset change sends only motion and keeps the camera",()=>{
  const {view}=graphViewHarness();
  const previous={...DEFAULT_FORCES,drift:3};
  view.plugin.settings.forces={...previous,drift:9};
  view.plugin.settings.persistentMotion=true;
  view.cameraMode="manual";
  view.zoomTarget={scale:.5,x:62,y:50};
  const target=view.zoomTarget,offset={...view.offset};
  const messages:unknown[]=[];
  view.worker={postMessage:(message:unknown)=>messages.push(message)};
  view.scheduleFraming=()=>assert.fail("a drift-only adjustment must not reframe");
  view.updateForces(previous);
  assert.equal(view.cameraMode,"manual");
  assert.equal(view.zoomTarget,target);
  assert.deepEqual(view.offset,offset);
  assert.equal(messages.length,1);
  assert.equal((messages[0] as {type:string}).type,"persistent-motion");
  assert.equal((messages[0] as {force:number}).force,9);
});
