import test from "node:test";
import assert from "node:assert/strict";
import {graphViewHarness} from "./helpers/graph-view-harness.ts";

test("startup paints prepared node sizes before revealing the canvas",()=>{
  const{view,frames}=graphViewHarness(),events:string[]=[];
  let spriteWidth=256;
  Object.assign(view,{startupPhase:"prepared",startupMetrics:{},populateScene:()=>{events.push("populate");return true},renderFrameBody:()=>{spriteWidth=24;events.push("size")},pixi:{stage:{},renderer:{render:()=>events.push("paint")}},canvasHost:{removeClass:()=>{events.push("reveal");assert.ok(events.includes("paint"),"old canvas pixels became visible before the prepared frame was drawn");assert.equal(spriteWidth,24)}},startActiveWorker:()=>events.push("worker")});
  view.revealStartup();
  assert.deepEqual(events,["populate","size","paint","reveal"]);
  assert.equal(view.startupPhase,"settling");
  frames.shift()!(1016);assert.ok(!events.includes("worker"));
  frames.shift()!(1032);assert.equal(events.at(-1),"worker");
});

test("waiting and building frames never draw partially initialized graph nodes",()=>{
  for(const phase of ["waiting","building"]){
    const{view}=graphViewHarness();let paints=0;
    Object.assign(view,{startupPhase:phase,physicsVisible:()=>true,renderIdle:{nextFrame:()=>true,changed:()=>{}},coordinateResults:{take:()=>undefined},animatingLabelReveals:new Set(),presentationInvalidation:{mark:()=>{},take:()=>0},populateScene:()=>false,renderFrameBody:()=>{},pixi:{stage:{},renderer:{render:()=>paints++}}});
    view.renderOnDemand(1000);
    assert.equal(paints,0,`${phase} should not replace the prepared canvas contents`);
  }
});
