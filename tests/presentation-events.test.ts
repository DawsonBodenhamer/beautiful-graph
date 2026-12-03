import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {changedCollisionWeights,graphEventContract,PresentationDirty,PresentationInvalidation,type RetainedGraphEvent} from "../src/presentation-events.ts";
import {interpolateLabelOffset} from "../src/label-layout.ts";
import {RenderIdleWindow,RENDER_IDLE_FRAME_LIMIT} from "../src/renderer-lifecycle.ts";
import {graphViewHarness} from "./helpers/graph-view-harness.ts";

const worker=(event:RetainedGraphEvent,topologyChanged=false,collisionRadiusChanged=false)=>graphEventContract(event,{topologyChanged,collisionRadiusChanged}).worker;

test("retained event matrix sends worker messages only for physics, topology, and effective collision changes",()=>{
  const matrix:[string,RetainedGraphEvent,boolean,boolean,string|null][]=[
    ["force control","force-control",false,false,"forces"],
    ["Group visibility","active-topology",true,false,"topology"],
    ["category visibility","active-topology",true,false,"topology"],
    ["orphan visibility","active-topology",true,false,"topology"],
    ["Folder Scope","active-topology",true,false,"topology"],
    ["search membership","active-topology",true,false,"topology"],
    ["Analyze & Auto Group visibility","auto-group",true,false,"topology"],
    ["Analyze & Auto Group styling","auto-group",false,false,null],
    ["Group/root collision enlargement","node-presentation",false,true,"weights"],
    ["color, icon, or text","node-presentation",false,false,null],
    ["Node Size under collision floor","node-size",false,false,null],
    ["Node Size collision change","node-size",false,true,"weights"],
    ["Show Sibling Links","link-presentation",false,false,null],
    ["label collision","label-presentation",false,false,null],
    ["Folder Lens","folder-lens",false,false,null],
    ["hover or pinned focus","focus",false,false,null],
    ["folder scope restore","camera",false,false,null],
    ["pan or zoom","camera",false,false,null],
    ["panel layout","panel",false,false,null],
  ];
  for(const [name,event,topology,collision,expected] of matrix)assert.equal(worker(event,topology,collision),expected,name);
});

test("presentation dirty flags coalesce and are consumed exactly once",()=>{const dirty=new PresentationInvalidation();dirty.mark(PresentationDirty.Labels);dirty.mark(PresentationDirty.Lens);assert.equal(dirty.take(),PresentationDirty.Labels|PresentationDirty.Lens);assert.equal(dirty.take(),PresentationDirty.None)});

test("panel changes repaint the retained graph once without updating its layout",()=>{
  const {view,frames}=graphViewHarness(),dirty=new PresentationInvalidation();
  let paints=0;
  Object.assign(view,{
    startupPhase:"complete",
    physicsVisible:()=>true,
    graphWindow:()=>({requestAnimationFrame:(frame:(now:number)=>void)=>frames.push(frame)}),
    renderIdle:new RenderIdleWindow(),
    presentationInvalidation:dirty,
    consumeCoordinateResult:()=>false,
    applyPendingViewport:()=>{},
    advanceCamera:()=>{},
    advanceNodeVisibility:()=>false,
    populateScene:()=>false,
    renderFrameBody:()=>assert.fail("a panel-only frame should keep the graph's existing scene"),
    pixi:{stage:{},renderer:{render:()=>paints++}},
  });
  view.changedFor("panel");
  assert.equal(frames.length,1);
  frames.shift()!(1000);
  frames.shift()!(1016);
  assert.equal(paints,1);
});

test("collision weights change only when the effective floor or expanded radius changes",()=>{
  const nodes=[{id:"floor",degree:1,radius:1,visible:true},{id:"large",degree:3,radius:10,visible:true}],previous=new Map([["floor",4],["large",10]]);
  const changed=changedCollisionWeights(nodes,1.1,previous);assert.ok(changed);assert.deepEqual(changed.weights,[{id:"floor",degree:1,radius:4},{id:"large",degree:3,radius:11}]);
  assert.equal(changedCollisionWeights([{id:"floor",degree:1,radius:1,visible:true}],2,new Map([["floor",4]])),undefined);
  assert.equal(changedCollisionWeights([{id:"root",degree:1,radius:8,visible:true}],1,new Map([["root",4]]))?.weights[0]?.radius,8);
});

test("presentation systems do not write coordinates or add family and satellite worker fields",()=>{
  const view=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8"),lens=view.slice(view.indexOf("private updateFolderLens"),view.indexOf("private pointInLensContour")),protocol=readFileSync(new URL("../src/worker-protocol.ts",import.meta.url),"utf8");
  assert.doesNotMatch(lens,/\.x\s*=|\.y\s*=|postMessage/);assert.doesNotMatch(protocol,/family|satellite/i);
});

test("label interpolation settles and releases the render idle window",()=>{const idle=new RenderIdleWindow();let current={x:0,y:-40},target={x:32,y:4},moving=true,frames=0;while(moving&&frames++<600){const next=interpolateLabelOffset(current,target,16),settled=Math.hypot(next.x-target.x,next.y-target.y)<.02;current=settled?target:next;moving=!settled;idle.changed()}assert.equal(moving,false);for(let frame=0;frame<=RENDER_IDLE_FRAME_LIMIT;frame++)assert.equal(idle.nextFrame(),true);assert.equal(idle.nextFrame(),false)});

test("lens work skips inactive layers and receives an explicit final sleep pass",()=>{const view=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");assert.match(view,/lensGeometryDirty\)\{if\(!this\.activeLenses\.size&&!this\.lensShapes\.size\)\{this\.lensGeometryDirty=false\}/);assert.match(view,/else if\(!this\.zoomAnimating&&now-this\.lastTerritoryUpdate>80\)/);assert.match(view,/message\.type==="sleep"[\s\S]*this\.lensGeometryDirty=true;this\.presentationInvalidation\.mark\(PresentationDirty\.Lens\)/)});

test("retained visual systems remain attached to the isolated renderer",()=>{const view=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");for(const signature of [/getNodeTexture/,/ensureIcon/,/drawLabelBackground/,/applyFocusFrame/,/applySearch/,/updateFolderLens/,/createGroupsPanel/,/createForcesPanel/,/createDisplayPanel/,/placeLinkSprite/])assert.match(view,signature)});
test("active pointer drag retains focus layers without full-scene blur",()=>{const view=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");assert.match(view,/scene\.filters=this\.focusProgress>\.01&&!this\.dragged\?\[this\.focusBlur\]:\[\]/)});
