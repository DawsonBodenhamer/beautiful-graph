import test from "node:test";
import assert from "node:assert/strict";
import { analyzeAutoGroups, applyPaletteColors, defaultGroupIcon, displayDirectory, effectiveGroup, fallbackColorMode, GROUP_PALETTES, inferGroups, nodeAllowed, normalizeIcon, paletteFallbackColor, paletteGroupColor } from "../src/groups.ts";
import type { GraphGroup } from "../src/types.ts";
const groups:GraphGroup[]=[{id:"raw",root:"raw",color:"#f00",icon:"🧺",visible:true,origin:"auto",order:0},{id:"clients",root:"raw/business/clients",color:"#0f0",icon:"📁",visible:true,origin:"manual",order:1}];
test("deepest folder group wins",()=>assert.equal(effectiveGroup("raw/business/clients/a.md",groups)?.id,"clients"));
test("hidden parent suppresses visible child",()=>assert.equal(nodeAllowed("raw/business/clients/a.md",[{...groups[0]!,visible:false},groups[1]!],true),false));
test("other fallback visibility is respected",()=>assert.equal(nodeAllowed("misc/a.md",groups,false),false));
test("directory formatting toggles are independent",()=>{assert.equal(displayDirectory("freelance_business",true,true),"Freelance Business");assert.equal(displayDirectory("freelance_business",false,true),"Freelance_Business");assert.equal(displayDirectory("freelance_business",false,false),"freelance_business")});
test("group icon accepts only one grapheme",()=>{assert.equal(normalizeIcon("🧠🔥"),"🧠");assert.equal(normalizeIcon("👩‍💻🔥"),"👩‍💻")});
test("automatic inference creates only root directory groups",()=>{const nodes=["raw/a.md","raw/deep/b.md","wiki/c.md","index.md"].map((path,i)=>({id:path,path,folder:path.includes("/")?path.slice(0,path.lastIndexOf("/")):"",label:"n",category:"Raw",color:"#fff",icon:"",degree:i,baseRadius:1,radius:1,description:"",visible:true,hub:false,alwaysLabel:false,rootIndexStyled:false,x:0,y:0}));assert.deepEqual(inferGroups(nodes).map(g=>g.root),["raw","wiki"])});
test("named palettes keep distinct root-group swatches",()=>{for(const [name,colors] of Object.entries(GROUP_PALETTES)){assert.ok(colors.length>=4,name);assert.equal(new Set(colors.slice(0,4)).size,4,name)}});
test("revision 8 palettes preserve their intended first four slots",()=>{assert.deepEqual(GROUP_PALETTES["High Discrimination"]?.slice(0,4),["#E31A1C","#33A02C","#1F78B4","#FF7F00"]);assert.deepEqual(GROUP_PALETTES["Gruvbox Dark"]?.slice(0,4),["#FB4934","#B8BB26","#83A598","#FE8019"])});
test("Beautiful Default follows order regardless of root names",()=>{
  for(const names of [["archive","videos","books","notes"],["wiki","raw","outputs","dev"]]){
    const items=names.map((root,order)=>({...groups[0]!,root,id:root,order}));
    applyPaletteColors(items,"Beautiful Default");
    assert.deepEqual(items.map(g=>g.color),["#FB4934","#3AB738","#62CBC4","#FE8019"]);
    assert.equal(paletteFallbackColor(items,"Beautiful Default"),"#E0E0E0");
    assert.equal(paletteGroupColor(items,items[1]!,"Beautiful Default"),"#3AB738");
  }
});
test("automatic groups retain custom assignments and honor exclusions until reset",()=>{
  const nodes=["root.md","raw/a.pdf","a/b/c.md","hidden/only.wav"].map(path=>({path}));
  const prior={...groups[0]!,color:"#000111",icon:"X"};
  const manual={...groups[1]!,root:"a"};
  const first=analyzeAutoGroups(nodes,[],[prior,manual],"Beautiful Default",["hidden"]);
  assert.deepEqual(first.groups.map(g=>g.root),["raw","a"]);
  assert.equal(first.groups[0]?.color,prior.color);
  const next=analyzeAutoGroups(nodes,[],first.groups,"Beautiful Default",[],true);
  assert.deepEqual(next.groups.map(g=>g.root),["hidden","raw","a"]);
  assert.equal(next.groups[1]?.color,"#3AB738");
  assert.equal(next.groups[1]?.icon,"X");
  assert.equal(next.groups[2]?.color,manual.color);
  assert.equal(analyzeAutoGroups([{path:"a.md"}],[],[]).groups.length,0);
});
test("other palettes remain positional and reset custom colors explicitly",()=>{const items=groups.map(group=>({...group}));items[0]!.color="#123456";assert.equal(paletteGroupColor(items,items[0]!,"Gruvbox Dark"),"#FB4934");assert.equal(paletteFallbackColor(items,"Gruvbox Dark"),"#83A598");applyPaletteColors(items,"Gruvbox Dark");assert.deepEqual(items.map(group=>group.color),["#FB4934","#B8BB26"])});
test("legacy gray fallback colors migrate to palette provenance",()=>{assert.equal(fallbackColorMode("#454a53"),"palette");assert.equal(fallbackColorMode("#65635d"),"palette");assert.equal(fallbackColorMode("#ffbb00"),"custom")});
test("known root icons use locked defaults",()=>{assert.equal(defaultGroupIcon("raw"),"🪨");assert.equal(defaultGroupIcon("wiki"),"🔗")});
test("automatic analysis creates root folders and preserves existing custom colors",()=>{const paths=["dev/beautiful_graph/node_modules/a.md","outputs/a.md","raw/deep/a.md","wiki/a.md","index.md"],nodes=paths.map(path=>({id:path,path,folder:path.includes("/")?path.slice(0,path.lastIndexOf("/")):"",label:path,category:"Other",color:"#fff",icon:"",degree:0,baseRadius:1,radius:1,description:"",visible:true,hub:false,alwaysLabel:false,rootIndexStyled:false,x:0,y:0})),manual:GraphGroup={id:"manual-deep",root:"raw/deep",color:"#123456",icon:"📁",visible:true,origin:"manual",order:0},stale:GraphGroup={id:"auto:node_modules",root:"dev/beautiful_graph/node_modules",color:"#abcdef",icon:"📁",visible:true,origin:"auto",order:0},first=analyzeAutoGroups(nodes,[],[stale,manual]),second=analyzeAutoGroups(nodes,[],first.groups);assert.deepEqual(first.groups.filter(g=>g.origin==="auto").map(g=>[g.root,g.color]),[["dev","#FB4934"],["outputs","#3AB738"],["raw","#62CBC4"],["wiki","#FE8019"]]);assert.equal(first.groups.find(g=>g.id==="manual-deep")?.color,"#123456");assert.equal(first.removed,1);assert.deepEqual(second.groups,first.groups)});
