import test from "node:test";
import assert from "node:assert/strict";
import {NODE_RADIUS_UNIT,normalizeDisplay} from "../src/defaults.ts";
import {buildGraphModel} from "../src/graph-model.ts";
import {scopeTypes} from "../src/file-types.ts";

test("legacy, preset, absent extensions and all-off survive normalization",()=>{
  const fresh=normalizeDisplay(undefined);
  assert.ok(["md","jpeg","mp4","base","canvas"].every(type=>fresh.fileTypes.includes(type)));
  assert.equal(fresh.nodeSize,1);
  const migrated=normalizeDisplay({nodeSize:7.6,fileTypes:["md"]});
  assert.ok(Math.abs(migrated.nodeSize*NODE_RADIUS_UNIT-7.6)<1e-12);
  const reference=normalizeDisplay({nodeSize:1.24,sizeUnit:"multiplier"});
  assert.equal(reference.nodeSize,1);
  assert.deepEqual(normalizeDisplay(reference),reference);
  assert.equal(normalizeDisplay({nodeSize:0,sizeUnit:"multiplier"}).nodeSize,0);
  assert.deepEqual(normalizeDisplay(migrated),migrated);
  assert.deepEqual(normalizeDisplay({fileTypes:["PDF","pdf","wav","exe"]}).fileTypes,["pdf","wav"]);
  assert.deepEqual(normalizeDisplay({fileTypes:[]}).fileTypes,[]);
});

test("inventory outlives filters, missing metadata and extension changes",()=>{
  const paths=["A.md","B/A.JPG","B/C/A.jpeg","B/C/no.xyz","B/A.JPG","BB/A.pdf"];
  const app={vault:{getFiles:()=>paths.map(path=>({path,basename:"A"}))},
    metadataCache:{getFileCache:()=>undefined,resolvedLinks:{"A.md":{"B/A.JPG":3}}}};
  const build=(fileTypes=["md"])=>buildGraphModel(app as never,{groups:[],rootIndex:{},other:{visible:true},display:{fileTypes,showOrphans:false}} as never);
  assert.deepEqual(build().nodes.map(n=>[n.path,n.visible]),[["A.md",false]]);
  assert.deepEqual(scopeTypes(build([]).inventory!,"B"),["jpeg","jpg"]);
  assert.deepEqual(scopeTypes(build([]).inventory!,"empty"),[]);
  const enabled=build(["md","jpg"]);
  assert.equal(enabled.edges.length,1);
  assert.equal(enabled.nodes.length,2);
  assert.ok(enabled.nodes.every(n=>n.visible));
  paths[2]="B/C/A.wav";
  assert.deepEqual(scopeTypes(build().inventory!,"B"),["jpg","wav"]);
  Object.assign(app,{viewRegistry:{typeByExtension:{jpg:"image",xyz:"custom"}}});
  assert.deepEqual(scopeTypes(build().inventory!,""),["jpg","md"]);
});

test("automatic grouping follows the unfiltered inventory and leaves deliberate clears alone",()=>{
  const paths=["Studio/clip.mp4","Notes/day.md","Notes/draft.wav","Other/unknown.nope"];
  const settings={automaticGroups:true,groups:[],groupPalette:"Beautiful Default",rootIndex:{},other:{visible:true},display:{fileTypes:["md"],showOrphans:true}};
  const app={vault:{getFiles:()=>paths.map(path=>({path,basename:"day"}))},metadataCache:{resolvedLinks:{},getFileCache:()=>undefined}};
  let writes=0;
  const build=()=>buildGraphModel(app as never,settings as never,()=>writes++);
  assert.equal(build().nodes.length,1);
  assert.deepEqual(settings.groups.map(g=>g.root),["Notes","Studio"]);
  settings.groups[1].color="#ffffff";
  settings.display.fileTypes=[];
  build();
  assert.equal(writes,1);
  paths[1]="New/day.md";
  build();
  assert.equal(settings.groups.find(g=>g.root==="Studio").color,"#ffffff");
  settings.automaticGroups=false;settings.groups=[];
  build();
  assert.equal(settings.groups.length,0);
});
