import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expandedFocusIds, toggledFocusRoots } from "../src/focus-selection.ts";

const viewSource=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");

test("shift selection toggles roots without discarding prior nodes",()=>{let roots=toggledFocusRoots(new Set(),"a",false);roots=toggledFocusRoots(roots,"b",true);assert.deepEqual([...roots],["a","b"]);roots=toggledFocusRoots(roots,"a",true);assert.deepEqual([...roots],["b"])});
test("focus expansion is exactly the union of roots and direct neighbors",()=>{const adjacency=new Map([["a",new Set(["x","shared"])],["b",new Set(["y","shared"])],["x",new Set(["deep"])]]);assert.deepEqual([...expandedFocusIds(new Set(["a","b"]),adjacency)].sort(),["a","b","shared","x","y"])});
test("pointer release owns persistent click and Shift-click selection",()=>{assert.match(viewSource,/this\.pendingFocusAdditive=additive/);assert.match(viewSource,/this\.pinFocus\(node,moved\?false:additive\)/);assert.doesNotMatch(viewSource,/this\.focusPinned=false;this\.selectedFocusIds\.clear\(\);this\.dragged=node/)});

test("marquee and closed lasso select enclosed centers in either drag direction", async () => {
  const { containsSelectionPoint, marqueeCorners } = await import("../src/graph-selection.ts");
  const lasso = [{x:0,y:0},{x:20,y:0},{x:0,y:20}];
  assert.ok(containsSelectionPoint(lasso,{x:2,y:2}));
  assert.ok(containsSelectionPoint(lasso,{x:0,y:7}));
  assert.equal(containsSelectionPoint(lasso,{x:15,y:15}),false);
  const marquee = marqueeCorners({x:22,y:20},{x:8,y:4});
  assert.ok(containsSelectionPoint(marquee,{x:15,y:8}));
  assert.equal(containsSelectionPoint(marquee,{x:4,y:4}),false);
});

test("copied graph paths retain their absolute Windows spelling and Markdown boundaries", async () => {
  const { markdownPaths } = await import("../src/graph-selection.ts");
  const first = String.raw`C:\Vault\notes\alpha.md`;
  const second = String.raw`C:\Vault\notes\beta space.md`;
  assert.equal(markdownPaths([first,second]), "- `"+first+"`\n- `"+second+"`");
});

test("node glow falls off steeply and keeps its peak close to the node as size changes",async()=>{
  const {glowOpacity,glowEdgeFrame,glowEdgeFraction,glowStrength,glowCloudMask,glowNoiseLevel}=await import("../src/node-glow.ts");
  assert.equal(glowOpacity(0),1);
  assert.ok(glowOpacity(.25)<.3);
  assert.ok(glowOpacity(.5)<.1);
  assert.equal(glowOpacity(1),0);
  assert.equal(glowEdgeFrame(10,24),glowEdgeFrame(100,240));
  assert.ok(glowEdgeFrame(10,20)>glowEdgeFrame(10,48));
  for (const node of [3, 10, 100]) {
    const edgeFraction = glowEdgeFraction(glowEdgeFrame(node,node*3));
    assert.ok(Math.abs(node / edgeFraction * edgeFraction - node) < 1e-9);
  }
  assert.ok(glowStrength(4,0,false) > .65);
  assert.ok(glowStrength(4,0,true) > glowStrength(4,0,false));
  assert.equal(glowStrength(0,1,false),0);
  assert.ok(glowStrength(0,1,true) > 0);
  assert.equal(glowCloudMask(0),0);
  assert.equal(glowCloudMask(.1),0);
  assert.ok(glowCloudMask(.3)>0);
  assert.ok(glowNoiseLevel(.45,.15)>glowNoiseLevel(.45,.75));
  assert.equal(glowNoiseLevel(4,.8),0);
  assert.equal(glowNoiseLevel(.45,1),0);
});
