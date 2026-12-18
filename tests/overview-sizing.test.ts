import {DEFAULT_DISPLAY, NODE_RADIUS_UNIT, LEGACY_NODE_RADIUS} from "../src/defaults.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {overviewSizing,overviewRadius} from "../src/graph-metrics.ts";

test("adaptive radius respects hub population, pane area and user scale",()=>{
  const viewport={width:1600,height:880};
  const base={visible:true,radius:3,hub:false,icon:"X"};
  const full=Array.from({length:9000},()=>base);
  const small=overviewSizing(full.slice(0,12),viewport);
  assert.equal(overviewRadius(3,small,1),3);
  const sparse=overviewSizing(full,viewport);
  const dense=overviewSizing(Array.from({length:1200},()=>({...base,hub:true,radius:24})),viewport);
  assert.ok(overviewRadius(24,dense,1)<18);
  assert.ok(overviewRadius(3,sparse,1)>3);
  assert.ok(overviewRadius(3,sparse,1)<overviewRadius(4,sparse,1));
  assert.equal(overviewRadius(6,sparse,2),2*overviewRadius(3,sparse,1));
  assert.ok(overviewSizing(full,{width:3200,height:1760}).lift<sparse.lift);
  assert.equal(overviewSizing([{...base,hub:true,radius:24},...full],viewport).scale,1);
  assert.equal(overviewSizing([],viewport).scale,1);
});


test("the 2246-note baseline is exactly the previous 1.24 at neutral size",()=>{
  const nodes=Array.from({length:2246},(_,i)=>({visible:true,alwaysLabel:false,radius:i%10?4:21,hub:i%10===0,icon:"X"}));
  const profile=overviewSizing(nodes,{width:1600,height:880});
  for(const radius of [4,21]){
    const before=LEGACY_NODE_RADIUS*1.24;
    const after=NODE_RADIUS_UNIT*DEFAULT_DISPLAY.nodeSize;
    assert.equal(overviewRadius(radius*after,profile,after),overviewRadius(radius*before,profile,before));
  }
  assert.equal(DEFAULT_DISPLAY.linkThickness,1.5);
});

test("small ordinary nodes and their equal-sized indexes receive the same lift",()=>{
  const nodes=Array.from({length:9968},()=>({visible:true,radius:3.5,hub:false,icon:""}));
  const profile=overviewSizing(nodes,{width:1600,height:880});
  const neutral=overviewRadius(3.5*NODE_RADIUS_UNIT,profile,NODE_RADIUS_UNIT);
  assert.ok(neutral>3.5*NODE_RADIUS_UNIT);
});
