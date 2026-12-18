import test from "node:test";
import assert from "node:assert/strict";
import {LatestCoordinateResult,SharedCoordinateWriter} from "../src/coordinate-transport.ts";
import {graphViewHarness,node} from "./helpers/graph-view-harness.ts";

test("transfer snapshots reuse the index until order, topology or generation changes",()=>{
  const {view}=graphViewHarness(),a=node("a"),b=node("b");
  view.workerGeneration=1;
  view.nodeIndex=new Map([["a",a],["b",b]]);
  const first=view.orderedCoordinateNodes(["a","b"]);
  assert.equal(view.orderedCoordinateNodes(["a","b"]),first);
  assert.equal(view.orderedCoordinateNodes(["b","a"])[0],b);
  assert.equal(view.orderedCoordinateNodes(["a"]).length,1);
  const replacement=node("a");
  view.nodeIndex=new Map([["a",replacement]]);
  const second=view.orderedCoordinateNodes(["a"]);
  assert.equal(second[0],replacement);
  view.workerGeneration++;
  assert.notEqual(view.orderedCoordinateNodes(["a"]),second);
});

test("coalesced shared coordinates keep the skipped publication's order and update replacement nodes",()=>{
  const {view}=graphViewHarness(),writer=new SharedCoordinateWriter(),a=node("a");
  view.workerGeneration=1;
  view.nodeIndex=new Map([["a",a]]);
  view.visibility.set("a",1);
  view.coordinateResults=new LatestCoordinateResult();
  view.changed=()=>{};
  view.sharedCoordinateScratch=new Float32Array();
  writer.ensureCapacity(1);
  const base={type:"coordinates",revision:1,transport:"shared",settled:false,count:1};
  view.acceptCoordinateResult({...base,...writer.publish([1,2]),ids:["a"]});
  view.acceptCoordinateResult({...base,publication:writer.publish([7,8]).publication});
  assert.equal(view.consumeCoordinateResult(),true);
  assert.deepEqual([a.x,a.y],[7,8]);
  const replacement=node("a");
  view.nodeIndex=new Map([["a",replacement]]);
  view.acceptCoordinateResult({...base,publication:writer.publish([9,10]).publication});
  assert.equal(view.consumeCoordinateResult(),true);
  assert.deepEqual([a.x,a.y,replacement.x,replacement.y],[7,8,9,10]);
});

test("an empty label solve retains the fading presentation pass without collecting obstacles",()=>{
  const {view}=graphViewHarness();
  const n=node("a");
  view.model.nodes=[n];view.visibility.set(n.id,1);
  view.views.set(n.id,{node:n,label:{visible:true},labelBg:{},labelRequestedOpacity:0});
  view.displayRadius=()=>assert.fail("unexpected obstacle collection");
  let positioned=0;
  view.positionLabelsAndLeaders=()=>positioned++;
  view.labelLayoutDirty=true;
  view.layoutLabels();
  assert.equal(view.labelLayoutDirty,false);
  assert.equal(positioned,1);
});
