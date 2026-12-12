import assert from "node:assert/strict";
import test from "node:test";
import {advanceBubbleProgress, bubbleEase, bubbleRadiusEase, buildLensContours, LensFieldCache, traceLensField} from "../src/lens-contour.ts";

test("nearby lens nodes merge into one rounded component",()=>{const result=buildLensContours([{x:0,y:0,radius:5},{x:24,y:0,radius:5}],{padding:18});assert.equal(result.contours.length,1);assert.ok(result.contours[0]!.length>20)});
test("distant lens groups remain separate bubbles",()=>{const result=buildLensContours([{x:0,y:0,radius:5},{x:160,y:0,radius:5}],{padding:18});assert.equal(result.contours.length,2)});
test("contour grid remains bounded for large layouts",()=>{const result=buildLensContours([{x:-5000,y:-2000,radius:5},{x:5000,y:2000,radius:5}],{padding:20,maxGridCells:120});assert.ok(result.columns<=121);assert.ok(result.rows<=121)});
test("a ring of nodes produces one union contour without a layered hole",()=>{const points=Array.from({length:16},(_,index)=>{const angle=index/16*Math.PI*2;return{x:Math.cos(angle)*38,y:Math.sin(angle)*38,radius:3}});const result=buildLensContours(points,{padding:12,maxGridCells:220,smoothingPasses:4});assert.equal(result.contours.length,1)});

test("cached outlines ignore subpixel motion and resample after real movement",()=>{
  const cache=new LensFieldCache();
  const points=[{id:"a",x:0,y:0,radius:12},{id:"b",x:35,y:0,radius:8}];
  const scale=.13;
  assert.equal(cache.update(points,40,scale),true);
  const original=cache.field!;
  const outline=traceLensField(original,28);
  assert.equal(cache.update([{...points[0]!,x:2},points[1]!],40,scale),false);
  assert.deepEqual(traceLensField(cache.field!,28),outline);
  assert.equal(cache.update([{...points[0]!,x:5},points[1]!],40,scale),true);
  assert.notEqual(cache.field,original);
  const enclosing=traceLensField(original,40),tight=traceLensField(original,4);
  const extent=(result:typeof enclosing)=>Math.max(...result.contours.flat().map(point=>point.x));
  assert.ok(extent(enclosing)>extent(tight)+30);
});

test("folder bubbles ease in and reverse smoothly over a quarter second",()=>{
  let progress=advanceBubbleProgress(0,true,62.5);
  assert.ok(bubbleEase(progress)<progress);
  progress=advanceBubbleProgress(progress,true,187.5);
  assert.equal(bubbleEase(progress),1);
  progress=advanceBubbleProgress(progress,false,125);
  assert.equal(bubbleEase(progress),.5);
  assert.equal(advanceBubbleProgress(progress,false,125),0);
});

test("bubble radius overshoots and the signed field blends across real layout changes",()=>{
  assert.equal(bubbleRadiusEase(0),0);
  assert.ok(bubbleRadiusEase(.65)>1.05);
  assert.equal(bubbleRadiusEase(1),1);
  const cache=new LensFieldCache();
  const points=[{id:"one",x:0,y:0,radius:10},{id:"two",x:110,y:40,radius:8}];
  cache.update(points,50,.13,0);
  assert.equal(cache.sample(100),cache.field);
  cache.update([{...points[0]!,x:45},points[1]!],50,.13,100);
  const final=cache.field!;
  const start=cache.sample(100)!.values.slice();
  const midway=cache.sample(215)!.values.slice();
  assert.ok(start.some((value,index)=>Math.abs(value-final.values[index]!)>1));
  assert.ok(midway.every((value,index)=>Math.abs(value-(start[index]!+final.values[index]!)/2)<.0001));
  assert.equal(cache.sample(330),final);
});
