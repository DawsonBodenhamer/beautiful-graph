import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {graphViewHarness} from "./helpers/graph-view-harness.ts";

test("startup prepares sprites and keeps node layers hidden until contact-resolved coordinates arrive",()=>{
  const{view,frames}=graphViewHarness(),events:string[]=[];
  let spriteWidth=256;
  Object.assign(view,{startupPhase:"prepared",startupMetrics:{},preparedInitialTopology:{nodes:[{}]},scene:{visible:true},focusWorld:{visible:true},populateScene:()=>{events.push("populate");return true},renderFrameBody:()=>{spriteWidth=24;events.push("size")},pixi:{stage:{},renderer:{render:()=>events.push("paint")}},canvasHost:{removeClass:()=>{events.push("reveal");assert.ok(events.includes("paint"),"old canvas pixels became visible before the prepared frame was drawn");assert.equal(spriteWidth,24)}},startActiveWorker:()=>events.push("worker")});
  view.revealStartup();
  assert.deepEqual(events,["populate","size","paint","reveal"]);
  assert.equal(view.startupPhase,"settling");
  assert.equal(view.scene.visible,false);
  assert.equal(view.focusWorld.visible,false);
  frames.shift()!(1016);assert.ok(!events.includes("worker"));
  frames.shift()!(1032);assert.equal(events.at(-1),"worker");
  view.revealInitialCoordinates();
  assert.equal(view.scene.visible,true);
  assert.equal(view.focusWorld.visible,true);
});

test("waiting and building frames never draw partially initialized graph nodes",()=>{
  for(const phase of ["waiting","building"]){
    const{view}=graphViewHarness();let paints=0;
    Object.assign(view,{startupPhase:phase,physicsVisible:()=>true,renderIdle:{nextFrame:()=>true,changed:()=>{}},coordinateResults:{take:()=>undefined},animatingLabelReveals:new Set(),presentationInvalidation:{mark:()=>{},take:()=>0},populateScene:()=>false,renderFrameBody:()=>{},pixi:{stage:{},renderer:{render:()=>paints++}}});
    view.renderOnDemand(1000);
    assert.equal(paints,0,`${phase} should not replace the prepared canvas contents`);
  }
});

test("startup curtain covers the graph pane from black and fades over 2.5 seconds", () => {
  const css=readFileSync(new URL("../styles.css",import.meta.url),"utf8");
  const source=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");
  assert.match(css,/\.beautiful-graph-startup-curtain\s*\{[^}]*inset:\s*0;[^}]*z-index:\s*2147483647;[^}]*background:\s*#000;[^}]*animation:\s*beautiful-graph-fade-in 2\.5s/);
  assert.match(css,/@keyframes beautiful-graph-fade-in\s*\{\s*from\s*\{\s*opacity:\s*1;\s*\}\s*to\s*\{\s*opacity:\s*0;/);
  assert.match(source,/createDiv\(\{cls:"beautiful-graph-startup-curtain".*\r?\n[^]*?addEventListener\("animationend",\s*\(\)\s*=>\s*\{\s*curtain\.remove\(\)/);
  assert.doesNotMatch(source,/Building graph…/);
});
