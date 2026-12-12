import test from "node:test";
import assert from "node:assert/strict";
import { contactMarginForOverview, resolveBodyContacts } from "../src/body-clearance.ts";
import { PhysicsDiagnostics } from "../src/physics-diagnostics.ts";
import { paintedNodeRadius } from "../src/node-hit-area.ts";

const body=(id:string,x:number,radius:number,fx:number|null=null)=>({id,x,y:0,radius,vx:0,vy:0,fx,fy:null,degree:1});

test("contacts close a small overlap in the simulation and leave the dragged node pinned",()=>{
  const pinned=body("drag",0,40,0),neighbor=body("near",83,40);
  neighbor.vx=-2;
  for(let frame=0;frame<30;frame++){
    pinned.x=frame*.3;
    neighbor.x+=neighbor.vx+.1;
    resolveBodyContacts([pinned,neighbor]);
    assert.equal(pinned.x,frame*.3);
    assert.ok(neighbor.x-pinned.x>=2*paintedNodeRadius(40)+4.48);
    assert.ok(neighbor.vx<.001,"contact must not add outward velocity");
  }
});

test("pinned notes follow drag targets through a dense group",()=>{
  const nodes=Array.from({length:40},(_,i)=>({...body(String(i),i%8*16,16),y:Math.floor(i/8)*16}));
  const dragged=nodes[0]!;
  for(const target of [{x:64,y:32},{x:92,y:42},{x:32,y:20},{x:-20,y:32}]){
    dragged.x=dragged.fx=target.x;
    dragged.y=dragged.fy=target.y;
    resolveBodyContacts(nodes);
    assert.equal(dragged.x,target.x);
    assert.equal(dragged.y,target.y);
  }
});

test("sampled contacts report residual painted overlap even when the solver could not move the bodies",()=>{
  const a=body("a",0,40,0),b=body("b",25,40,25);
  const stats={passes:0,corrections:0,limitedPairs:0,deepestPaintedOverlap:0,largestCorrection:0};
  resolveBodyContacts([a,b],stats);
  assert.equal(stats.corrections,0);
  const contact=stats as import("../src/simulation-contract.ts").ContactDiagnostics;
  assert.equal(contact.remainingPaintedPairs,1);
  assert.ok((contact.deepestRemainingPaintedOverlap??0)>50);
  assert.deepEqual(contact.hotContacts?.map(({a,b})=>[a,b]),[[0,1]]);
});

test("contact motion sampling detects alternating steps that have zero net travel",()=>{
  const diagnostics=new PhysicsDiagnostics(),nodes=[body("private-note",0,40),body("other",25,40)];
  const status={phase:"continuous" as const,warmupTicks:0,pendingArrivals:0,centerRamps:0,alphaTarget:.3,wind:false};
  const contact={passes:0,corrections:0,limitedPairs:0,deepestPaintedOverlap:0,largestCorrection:0};
  resolveBodyContacts([{...nodes[0]!,fx:0},{...nodes[1]!,fx:25}],contact);
  diagnostics.take(0,nodes,status,contact);
  for(const x of [1,0,1,0]){
    nodes[0]!.x=x;
    diagnostics.recordTick(4,nodes);
  }
  const sample=diagnostics.take(1000,nodes,status);
  assert.equal(sample.averageTravel,0);
  assert.deepEqual(sample.trackedMotion?.find(track=>track.index===0),{index:0,steps:4,reversals:3,peakStep:1});
  assert.doesNotMatch(JSON.stringify(sample),/private-note/);
});

test("node sizes share a visible fitted cushion and contact adds no rebound", () => {
  for (const scale of [.07, .13, .5]) {
    const margin = contactMarginForOverview(scale);
    for (const [radiusA, radiusB] of [[6, 12], [40, 50], [54, 100]]) {
      const painted = paintedNodeRadius(radiusA! + radiusB!);
      const a = body("a", 0, radiusA!, 0), b = body("b", painted - 2, radiusB!);
      b.vx = -2;
      resolveBodyContacts([a, b], undefined, margin);
      assert.ok((b.x - a.x - painted) * scale >= 2.49);
      assert.equal(b.vx, 0);
    }
  }
});
