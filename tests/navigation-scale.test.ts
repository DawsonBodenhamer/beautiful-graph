import test from "node:test";
import assert from "node:assert/strict";
import { graphViewHarness,node } from "./helpers/graph-view-harness.ts";

test("two pointer releases queued over a long frame open the exact file once",()=>{
  for(const path of ["folder/a.md","photos/a.jpg"]){
    const {view,advance}=graphViewHarness(),opened:string[]=[];
    view.app.workspace={getLeaf:()=>({openFile:(file:{path:string})=>opened.push(file.path)})};
    view.focusSearchSoon=view.pinFocus=view.clearHoverImmediate=()=>{};
    const release=(at:number,cancelled=false)=>{
      view.dragged=node(path);
      view.dragState={pointerId:1,moved:false};
      view.releaseNode(1,cancelled,at);
    };
    release(100);advance(520);release(250);
    assert.deepEqual(opened,[path]);
    release(800);release(900,true);release(950);release(1450);
    assert.deepEqual(opened,[path]);
  }
});

test("focus transitions move only changed members including their icons and labels",()=>{
  const {view}=graphViewHarness();
  let moves=0;
  const layer={addChild:()=>moves++};
  for(const key of ["glowLayer","focusGlowLayer","leaderLayer","focusLeaderLayer","nodeLayer","focusNodeLayer","labelLayer","focusLabelLayer"])view[key]=layer;
  for(let i=0;i<9968;i++)view.views.set(String(i),{surface:{},glow:{},glowCore:{},label:{},labelBg:{},icon:{},leader:{}});
  view.focusMembers=new Set();
  view.hovered=node("10");view.setFocusLayers();
  assert.equal(moves,7);
  view.setFocusLayers();assert.equal(moves,7);
  view.hovered=node("20");view.setFocusLayers();assert.equal(moves,21);
});

test("startup rechecks coverage after a clean flag and respects cancellation",()=>{
  const {view}=graphViewHarness();
  view.app.vault.getMarkdownFiles=()=>[{path:"test.md"}];
  let clean=false;
  view.app.metadataCache={initialized:true,isCacheClean:()=>clean,resolvedLinks:{},unresolvedLinks:{}};
  assert.equal(view.metadataAvailable(),false);
  clean=true;
  assert.equal(view.metadataAvailable(),false);
  view.app.metadataCache.resolvedLinks["test.md"]={};
  let starts=0;
  view.beginStartup=()=>starts++;
  view.startupPhase="waiting";
  view.closed=true;view.waitForGraphMetadata();assert.equal(starts,0);
  view.closed=false;view.waitForGraphMetadata();assert.equal(starts,1);
});

test("isolated nodes avoid the default full edge scan during admission",()=>{
  const {view}=graphViewHarness();
  const isolated=node("orphan.jpg");
  view.model.nodes=[isolated];
  view.admissionOrder=[isolated];
  view.admissionCursor=0;
  view.startupMetrics={};
  view.incidentEdgeKeys=new Map();
  view.edgeViews=new Map();
  view.pendingEdgeViews=new Set();
  view.createNodeView=(entry:typeof isolated)=>view.views.set(entry.id,{node:entry});
  view.admitEdgeViews=()=>assert.fail("unexpected scan");
  assert.equal(view.populateScene(),false);
});

test("retained links keep pan, focus, zoom and moving endpoints independent",()=>{
  const {view}=graphViewHarness();
  let rotations=0;
  const sprite={position:{set(x:number,y:number){Object.assign(this,{x,y})}},set rotation(value:number){rotations++;assert.ok(Number.isFinite(value))},width:0,height:0,tint:0,alpha:0};
  view.placeLinkSprite(sprite,node("a",0,0),node("b",3,4),1,0x888888,1);
  assert.equal(sprite.width,5);
  view.placeLinkSprite(sprite,node("a",2,1),node("b",5,5),2,0xffffff,.5);
  assert.equal(rotations,1);
  assert.equal(sprite.tint,0xffffff);
  assert.equal(sprite.alpha,.5);
  assert.equal(sprite.height,2);
  view.placeLinkSprite(sprite,node("a",2,1),node("b",2,4),2,0xffffff,.5);
  assert.equal(sprite.width,3);
  assert.equal(rotations,2);
});

test("retained edges use fresh relationships, endpoint alpha and context without traversing indexes",()=>{
  const {view}=graphViewHarness();
  const layer={scale:{set(){}},position:{set(){}}};
  Object.assign(view,{world:layer,focusWorld:layer,tetherWorld:layer,labelWorld:layer,focusBlur:{},focusProgress:0,scene:{},iconTextures:new Map(),labelLayoutDirty:false,applyFocusFrame:()=>{},updateSearchFallbackLabel:()=>{}});
  const display=view.plugin.settings.display;
  Object.assign(display,{linkThickness:1,arrows:false,showSiblingLinks:false});
  const source={node:node("a"),linkAlpha:.5,linkContext:false};
  const target={node:node("b",10),linkAlpha:.75,linkContext:false};
  const line={visible:false,alpha:0,position:{set(){}}};
  const edge={source:"a",target:"b",relationship:"cross"};
  view.edgeViews.set("ab",{source,target,line,focus:{},arrow:{},edge});
  const renderLinks=()=>view.renderFrameBody(2);
  renderLinks();assert.equal(line.visible,true);assert.equal(line.alpha,.16);
  view.indexRenderedEdge("ab",{...edge,relationship:"sibling"});
  renderLinks();assert.equal(line.visible,false);
  display.showSiblingLinks=true;
  target.linkAlpha=.25;renderLinks();assert.equal(line.alpha,.08);
  target.linkContext=source.linkContext=true;
  renderLinks();assert.equal(line.visible,false);
  target.linkContext=false;
  delete (source as {linkAlpha?:number}).linkAlpha;
  renderLinks();assert.equal(line.visible,false);
});

test("equal overview radii share a requested size but retain individual contact bounds and index sizing",()=>{
  const {view}=graphViewHarness();
  let calls=0;
  view.nodeWorldRadius=(n:{alwaysLabel?:boolean})=>{calls++;return n.alwaysLabel?30:12};
  view.contactRadii=new Map([["b",8]]);
  const radii=new Map();
  assert.equal(view.advanceNodeRadius({node:node("a")},radii),12);
  assert.equal(view.advanceNodeRadius({node:node("b")},radii),8);
  assert.equal(calls,1);
  assert.equal(view.advanceNodeRadius({node:{...node("index"),alwaysLabel:true}},radii),30);
  assert.equal(calls,2);
});

test("moving hover tolerance is limited to visible small targets at the pointer",()=>{
  const {view}=graphViewHarness();
  const target=node("folder/moving.pdf");
  target.visible=true;
  view.hovered=target;
  view.scale=1;view.offset={x:4,y:6};
  view.views.set(target.id,{surface:{visible:true,alpha:1,position:{x:6,y:4}},renderedRadius:2});
  assert.equal(view.nearbyHoveredNode(13,10),target);
  assert.equal(view.nearbyHoveredNode(15,10),undefined);
  target.visible=false;
  assert.equal(view.nearbyHoveredNode(10,10),undefined);
});

test("moving nodes retain exact halo geometry and refresh it when color or glow size changes",()=>{
  const {view}=graphViewHarness();
  Object.assign(view,{minRadius:1,maxRadius:15,scale:1,snapRadiiOnPaint:true,focusProgress:0,glowFrames:[],getNodeTexture:()=>null,labelThresholdOpacity:()=>0});
  Object.assign(view.plugin.settings.display,{glow:1,glowSize:1});
  const sprite=()=>({position:{set(x:number,y:number){Object.assign(this,{x,y})}},tint:0,width:0});
  const entry={node:{...node("a"),color:"#123456"},surface:sprite(),glow:sprite()};
  const draw=()=>view.updateNodeView(entry,true);
  view.visibility.set("a",1);
  draw();const initial=entry.glow.width;
  assert.ok(initial>0);
  assert.equal(entry.glow.tint,0x123456);
  entry.node.x=23;draw();
  assert.equal(entry.glow.width,initial);
  assert.equal((entry.glow.position as {x?:number}).x,23);
  entry.node.color="#abcdef";draw();
  assert.equal(entry.glow.tint,0xabcdef);
  view.plugin.settings.display.glowSize=3;draw();assert.ok(entry.glow.width>initial);
  view.searchRoles.set("a","context");draw();
  assert.equal((entry.glow as {visible?:boolean}).visible,false);
  view.searchRoles.clear();draw();
  assert.equal((entry.glow as {visible?:boolean}).visible,true);
});

test("Pixi keeps interactive surfaces in their active render group across focus and release",async()=>{
  const {Container}=await import("pixi.js");
  const {view}=graphViewHarness();
  const stage=new Container(),world=new Container(),focus=new Container();
  const nodes=new Container(),glows=new Container(),focusedNodes=new Container(),focusedGlows=new Container();
  for(const layer of [nodes,glows,focus])layer.enableRenderGroup();
  world.addChild(glows,nodes);focus.addChild(focusedGlows,focusedNodes);stage.addChild(world,focus);
  Object.assign(view,{nodeLayer:nodes,focusNodeLayer:focusedNodes,glowLayer:glows,focusGlowLayer:focusedGlows,focusMembers:new Set()});
  const surface=new Container(),glow=new Container();
  surface.eventMode="static";nodes.addChild(surface);glows.addChild(glow);
  const target=node("a");view.views.set(target.id,{node:target,surface,glow});
  view.hovered=target;view.setFocusLayers();
  assert.equal(surface.parentRenderGroup,focus.renderGroup);
  assert.equal(glow.parentRenderGroup,focus.renderGroup);
  view.hovered=undefined;view.setFocusLayers();
  assert.equal(surface.parentRenderGroup,nodes.renderGroup);
  assert.equal(glow.parentRenderGroup,glows.renderGroup);
  assert.equal(surface.eventMode,"static");
  stage.destroy({children:true});
});
