import test from "node:test";import assert from "node:assert/strict";
import {graphViewHarness} from "./helpers/graph-view-harness.ts";import {isPathInFolder,lensRadius,unionLensMembership} from "../src/folder-lens.ts";
test("folder membership respects path boundaries",()=>{assert.equal(isPathInFolder("raw/a.md","raw"),true);assert.equal(isPathInFolder("rawish/a.md","raw"),false)});
test("lens radius is bounded and configurable",()=>{assert.equal(lensRadius(1,1,1),18);assert.equal(lensRadius(100,100,1),70);assert.equal(lensRadius(4,20,2),36)});
test("lens membership unions recursive folders",()=>{assert.deepEqual([...unionLensMembership(["raw/a.md","raw/x/b.md","wiki/a.md"],["raw"])],["raw/a.md","raw/x/b.md"])});

test("group pills preview on hover and keep clicked bubbles pinned independently",()=>{
  const {view}=graphViewHarness();
  type Button = {
    onpointerenter:(event:{pointerType:string})=>void;onpointerleave:()=>void;onclick:()=>void;
    attrs:Map<string,string>;style:{setProperty:()=>void};setAttribute:(name:string,value:string)=>void;
  };
  const buttons:Button[]=[];
  view.groupShortcutButtons=new Map();
  view.groupShortcuts={
    children:{item:(index:number)=>buttons[index]??null},
    createEl:()=>{
      const attrs=new Map<string,string>();
      const button={attrs,style:{setProperty(){}},setAttribute:(name:string,value:string)=>attrs.set(name,value)} as Button;
      buttons.push(button);
      return button;
    },
  };
  view.plugin.settings.groups=[
    {root:"raw/images",order:0,visible:true,color:"#af4488"},
    {root:"wiki",order:1,visible:true,color:"#10a9ee"},
    {root:"private",order:2,visible:false,color:"#808080"},
  ];
  view.plugin.settings.capitalizeDirectories=true;
  view.changedFor=()=>{};
  view.createPanels=()=>view.syncGroupShortcuts();
  view.syncGroupShortcuts();
  assert.equal(buttons.length,2);
  const [images,wiki]=buttons as [Button,Button];
  images.onpointerenter({pointerType:"mouse"});
  assert.equal(view.previewLens,"raw/images");
  assert.equal(view.hasDisplayedLenses(),true);
  assert.equal(view.activeLenses.size,0);
  images.onclick();
  assert.equal(images.attrs.get("aria-pressed"),"true");
  images.onpointerleave();
  assert.equal(view.previewLens,undefined);
  wiki.onpointerenter({pointerType:"mouse"});
  assert.equal(view.previewLens,"wiki");
  assert.deepEqual([...view.activeLenses],["raw/images"]);
  wiki.onclick();
  wiki.onpointerleave();
  assert.deepEqual([...view.activeLenses],["raw/images","wiki"]);
  images.onclick();
  assert.deepEqual([...view.activeLenses],["wiki"]);
  assert.equal(images.attrs.get("aria-pressed"),"false");
  assert.equal(buttons.length,2,"the hovered pill stays mounted while pinned");
});

test("a Raw bubble keeps its own folder color even when its member has root index styling",()=>{
  const {view}=graphViewHarness();
  view.lensShapes=new Map();
  view.lensMembers=new Set();
  view.territoryLayer={addChild(){}};
  view.lastTerritoryUpdate=0;
  view.plugin.settings.groups=[{root:"raw",visible:true,color:"#00aaaa"}];
  Object.assign(view.plugin.settings.display,{lensOpacity:.3,lensRadius:1});
  const member={id:"raw/a.md",path:"raw/a.md",x:20,y:10,radius:7,visible:true,color:"#ffffff",rootIndexStyled:true};
  const outsiders=[{...member,id:"index.md",path:"index.md",x:100},{...member,id:"dev/b.md",path:"dev/b.md",x:70}];
  view.model.nodes=[member,...outsiders];
  view.displayRadius=(item:typeof member)=>item.radius;
  view.activeLenses.add("raw");
  view.updateFolderLens(1000);
  view.updateFolderLens(1500);
  assert.deepEqual([...view.lensMembers],["raw/a.md"]);
  assert.equal(view.lensShapes.size,1);
  assert.equal(view.lensShapes.get("raw").shape.color,0x00aaaa);
  assert.equal(view.lensAlpha(member.id),1);
  assert.ok(Math.abs(view.lensAlpha("index.md")-.175)<1e-10);
  view.activeLenses.clear();
  view.updateFolderLens(1625);
  assert.equal(view.lensShapes.get("raw").shape.alpha,.5);
  view.updateFolderLens(1750);
  assert.equal(view.lensShapes.size,0);
  assert.equal(view.lensAlpha("index.md"),1);
});
