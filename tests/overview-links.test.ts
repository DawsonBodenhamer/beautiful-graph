import test from "node:test";
import assert from "node:assert/strict";
import {OverviewLinks} from "../src/overview-links.ts";

test("batched links preserve world thickness and remove leftover geometry on shrink",()=>{
  const links=new OverviewLinks();
  links.begin(false,0);
  for(let i=0;i<4100;i++)links.line(i,0,i+4,0,2,false,true,false);
  links.finish();
  const normal=links.layer.children[2]!;
  assert.equal(normal.children.length,2);
  links.begin(false,0);
  links.line(1,3,5,3,2,false,true,false);
  links.finish();
  assert.equal(normal.children[1]!.visible,false);
  const mesh=normal.children[0] as import("pixi.js").MeshSimple;
  assert.deepEqual(Array.from(mesh.vertices.slice(0,8)),[1,2,5,2,5,4,1,4]);
  assert.ok(mesh.vertices.slice(8).every(value=>value===0));
  links.destroy();
});

test("focus preserves the sharp overlay and disabling batches hides both layers",()=>{
  const links=new OverviewLinks();
  links.begin(true,.75);
  links.line(0,0,0,2,1,true,true,false);
  links.line(2,0,2,2,1,true,false,true);
  links.finish();
  assert.equal(links.focused.visible,true);
  assert.equal(links.focused.alpha,.75);
  assert.equal(links.focused.children.length,1);
  links.hide();
  assert.equal(links.focused.visible,false);
  assert.equal(links.layer.visible,false);
  links.destroy();
});
