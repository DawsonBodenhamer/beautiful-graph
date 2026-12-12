import { LabelFootprints } from "../src/label-collision.ts";
import {paintedNodeRadius} from "../src/node-hit-area.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {graphViewHarness,node} from "./helpers/graph-view-harness.ts";
import {interpolateLabelOffset,labelAnchorOffset,labelTextOpacity} from "../src/label-layout.ts";

test("stationary crowded label targets converge under repeated worker publications",()=>{
  const{view,advance}=graphViewHarness();
  const nodes=[node("a",-249,-60,26),node("b",-210,-82,15)];
  view.model.nodes=nodes;
  for(const n of nodes){view.views.set(n.id,{node:n,label:{visible:true,scale:{x:1}},labelBg:{}});view.visibility.set(n.id,1)}
  const targets:number[][]=[];
  for(let frame=0;frame<500;frame++){
    advance();view.labelLayoutDirty=true;view.layoutLabels();
    for(let i=0;i<5;i++)view.advanceLabelOffsets(16);
    if(frame>450)targets.push(nodes.flatMap(n=>{const p=view.labelLayoutTargets.get(n.id);return[p.x,p.y]}));
  }
  const first=targets[0]!;const drift=Math.max(...targets.flatMap(points=>points.map((v,i)=>Math.abs(v-first[i]!))));
  assert.ok(drift<.05,`stationary label targets keep moving: ${drift.toFixed(3)}px`);
});

test("unchanged coordinates do not restart label layout",()=>{
  const{view}=graphViewHarness(),n=node("a",4,8);view.nodeIndex.set(n.id,n);view.visibility.set(n.id,1);view.workerGeneration=1;view.labelLayoutDirty=false;
  view.coordinateResults={take:()=>({revision:1,type:"coordinates",transport:"transfer",ids:[n.id],coords:new Float32Array([4,8]),settled:false})};
  view.consumeCoordinateResult();assert.equal(view.labelLayoutDirty,false);
  view.coordinateResults.take=()=>({revision:1,type:"coordinates",transport:"transfer",ids:[n.id],coords:new Float32Array([5,8]),settled:false});
  view.consumeCoordinateResult();assert.equal(view.labelLayoutDirty,true);
});

test("smooth node motion keeps stable directions and labels settle when motion stops",()=>{
  const{view,advance}=graphViewHarness(),nodes=[node("a",-249,-60,26),node("b",-210,-82,15)];view.model.nodes=nodes;
  for(const n of nodes){view.views.set(n.id,{node:n,label:{visible:true,scale:{x:1}},labelBg:{}});view.visibility.set(n.id,1)}
  let previous:Map<string,unknown>|undefined,switches=0;
  for(let frame=0;frame<300;frame++){
    if(frame<100)for(const n of nodes){n.x+=.02;n.y+=.01}
    advance();view.labelLayoutDirty=true;view.layoutLabels();
    if(previous)for(const n of nodes)if(previous.get(n.id)!==view.labelDirections.get(n.id))switches++;
    previous=new Map(view.labelDirections);
    for(let i=0;i<5;i++)view.advanceLabelOffsets(16);
  }
  assert.ok(switches<=2,`directions reversed ${switches} times during gentle motion`);
  assert.equal(view.advanceLabelOffsets(16),false,"stationary labels should finish interpolation");
});

test("changing a label target preserves velocity instead of reversing immediately",()=>{
  const motion={vx:0,vy:0},dt=16;let current={x:0,y:-60},previous=current;
  for(let i=0;i<20;i++){previous=current;current=interpolateLabelOffset(current,{x:80,y:0},dt,320,160,motion)}
  const next=interpolateLabelOffset(current,{x:-80,y:0},dt,320,160,motion),velocity={x:(current.x-previous.x)/.016,y:(current.y-previous.y)/.016},after={x:(next.x-current.x)/.016,y:(next.y-current.y)/.016};
  const change=Math.hypot(after.x-velocity.x,after.y-velocity.y);
  assert.ok(change<60,`label velocity changed abruptly by ${change.toFixed(1)}px/s`);
});

test("crowded labels stay within 28 pixels of their natural owner clearance",()=>{
  const{view}=graphViewHarness(),nodes=Array.from({length:9},(_,i)=>node(String(i),(i%3-1)*40,(Math.floor(i/3)-1)*40,20));
  view.model.nodes=[...nodes,node("extent-left",-500,0),node("extent-right",500,0)];
  for(const n of view.model.nodes)view.visibility.set(n.id,1);
  for(const n of nodes)view.views.set(n.id,{node:n,label:{visible:true,scale:{x:1}},labelBg:{}});
  view.layoutLabels();
  for(const n of nodes){const offset=view.labelLayoutTargets.get(n.id),anchor=labelAnchorOffset(offset,n.radius,50,12,8),extra=Math.hypot(offset.x,offset.y)-Math.hypot(anchor.x,anchor.y);assert.ok(extra<=28.01,`${n.id} strayed ${extra.toFixed(1)}px beyond its owner clearance`)}
});

test("an intermittent neighbor cannot move a label, but lasting crowding can",()=>{
  const {view,advance}=graphViewHarness();
  const owner=node("owner",0,0,22),neighbor=node("neighbor",0,115,22);
  view.model.nodes=[owner,neighbor,node("left",-500,0),node("right",500,0),node("top",0,-300),node("bottom",0,300)];
  for(const n of view.model.nodes)view.visibility.set(n.id,1);
  view.views.set(owner.id,{node:owner,label:{visible:true,scale:{x:1}},labelBg:{}});
  const layout=()=>{advance();view.labelLayoutDirty=true;view.layoutLabels()};
  layout();
  const initial=view.labelLayoutTargets.get(owner.id);
  for(let frame=0;frame<12;frame++){
    owner.x+=.15;
    neighbor.x=owner.x;
    neighbor.y=frame%2===0?-55:115;
    layout();
    assert.equal(view.labelLayoutTargets.get(owner.id),initial);
  }
  neighbor.y=-55;
  for(let frame=0;frame<15;frame++)layout();
  assert.notEqual(view.labelLayoutTargets.get(owner.id),initial,"sustained crowding should still adjust the tether");
});

test("label text fades smoothly after 50% and approaches the pill opacity near zero",()=>{
  let previous=0;
  for(let percent=0;percent<=100;percent++){
    const opacity=labelTextOpacity(percent/100);
    assert.ok(opacity>=previous);
    assert.ok(opacity>=percent/100);
    if(percent>=50)assert.equal(opacity,1);
    previous=opacity;
  }
  assert.equal(labelTextOpacity(0),0);
  assert.ok(Math.abs(labelTextOpacity(.01)-.01)<.001);
  assert.ok(1-labelTextOpacity(.499)<.0001);
});

test("opacities keep the tether with its pill and the shadow with its text",()=>{
  const {view}=graphViewHarness(),owner={...node("owner",0,0,22),color:"#44d7b6",alwaysLabel:true};
  view.model.nodes=[owner,node("left",-500,0),node("right",500,0)];
  view.visibility.set(owner.id,1);
  view.drawLabelBackground=()=>{};
  const displayObject=()=>({visible:true,alpha:1,style:{dropShadow:{alpha:0,blur:0,distance:0,color:0},stroke:undefined as {width:number;alpha:number}|undefined},scale:{x:1,set(){}},position:{set(){},copyFrom(){}}});
  const label=displayObject(),labelBg=displayObject();
  let tetherAlpha=0;
  const leader={position:{set(){}},get alpha(){return tetherAlpha},set alpha(value:number){tetherAlpha=value},clear(){return this},poly(){return this},fill(){}};
  const nodeView={node:owner,label,labelBg,leader,labelReveal:1};
  view.views.set(owner.id,nodeView);
  delete view.positionLabelsAndLeaders;
  const paint=(opacity:number,intensity=1)=>{
    view.plugin.settings.display.labelOpacity=opacity;
    view.plugin.settings.display.labelShadowIntensity=intensity;
    view.updateLabelPresentation(nodeView,true,{minX:-500,maxX:500,minY:-400,maxY:400},22,false,1,1,1,true);
    view.positionLabelsAndLeaders();
  };
  paint(1);
  const fullTetherAlpha=tetherAlpha;
  assert.ok(fullTetherAlpha>0);
  const defaultStyle=label.style;
  assert.deepEqual({...defaultStyle.dropShadow},{color:0x000000,alpha:.9,blur:3,distance:1.5,angle:Math.PI/6});
  assert.equal(defaultStyle.stroke,undefined);
  paint(.5);
  assert.equal(label.alpha,1);
  assert.equal(labelBg.alpha,.5);
  assert.equal(tetherAlpha,fullTetherAlpha*.5);
  paint(.05);
  assert.equal(label.style,defaultStyle,"fading text and its shadow should not rerasterize the label");
  assert.equal(label.alpha,labelTextOpacity(.05));
  assert.equal(labelBg.alpha,.05);
  assert.equal(tetherAlpha,fullTetherAlpha*.05);
  paint(.05,1.6);
  assert.ok(label.style.dropShadow.alpha>defaultStyle.dropShadow.alpha);
  assert.ok(label.style.dropShadow.blur>defaultStyle.dropShadow.blur);
  assert.equal(label.alpha,labelTextOpacity(.05));
  paint(.05,2);
  assert.equal(label.style.stroke?.width,2);
  assert.ok(label.style.stroke!.alpha>.7);
  assert.equal(label.style.dropShadow.blur,4.5);
  paint(.05,0);
  assert.equal(label.style.dropShadow.alpha,0);
  assert.equal(label.style.dropShadow.blur,0);
  paint(0);
  assert.deepEqual([label.alpha,labelBg.alpha,tetherAlpha],[0,0,0]);
});

test("resizing keeps the wide tether attached to the pill outline",()=>{
  const {view}=graphViewHarness(),owner={...node("owner",0,0,22),color:"#44d7b6"};
  view.model.nodes=[owner,node("left",-500,0),node("right",500,0)];
  view.scale=2;
  view.visibility.set(owner.id,1);
  const position={y:0},textScale={x:1},pillScale={x:1};
  const label={visible:true,scale:{set(value:number){textScale.x=value}},position:{set(_x:number,y:number){position.y=y}}};
  const labelBg={alpha:1,scale:{set(value:number){pillScale.x=value}},position:{copyFrom(){}}};
  const points:number[][]=[];
  const leader={position:{set(){}},clear(){points.length=0;return this},poly(vertices:number[]){points.push([...vertices]);return this},fill(){}};
  view.views.set(owner.id,{node:owner,label,labelBg,leader,labelReveal:1});
  delete view.positionLabelsAndLeaders;
  for(const size of [1,2,.5,1]){
    view.plugin.settings.display.labelSize=size;
    view.layoutLabels();
    assert.equal(textScale.x,size/2);
    assert.equal(pillScale.x,textScale.x);
    const xs=points.flatMap(fragment=>fragment.filter((_value,index)=>index%2===0));
    const ys=points.flatMap(fragment=>fragment.filter((_value,index)=>index%2===1));
    assert.ok(Math.abs(Math.min(...ys)-(position.y+12.35*pillScale.x))<.01,"the tether ends at the visible border");
    assert.equal(Math.max(...ys),-paintedNodeRadius(22));
    assert.ok(Math.abs((Math.max(...xs)-Math.min(...xs))*view.scale-8*Math.max(1,size/1.1))<.01);
  }
});

test("doubling label size makes labels that used to fit push apart through the collision layout",()=>{
  const {view}=graphViewHarness(),left=node("left",-60,0,12),right=node("right",60,0,12);
  view.plugin.settings.display.labelSize=1;
  view.model.nodes=[left,right,node("extent-left",-450,0),node("extent-right",450,0),node("top",0,-300),node("bottom",0,300)];
  for(const n of view.model.nodes)view.visibility.set(n.id,1);
  for(const n of [left,right]){
    view.visibility.set(n.id,1);
    view.views.set(n.id,{node:n,label:{visible:true},labelBg:{},labelReveal:1});
  }
  view.layoutLabels();
  const horizontal=()=>Math.abs(120+view.labelLayoutTargets.get(right.id).x-view.labelLayoutTargets.get(left.id).x);
  const vertical=()=>Math.abs(view.labelLayoutTargets.get(right.id).y-view.labelLayoutTargets.get(left.id).y);
  assert.equal(horizontal(),120);
  assert.equal(vertical(),0);
  view.plugin.settings.display.labelSize=2;
  view.layoutLabels();
  assert.ok(horizontal()>120||vertical()>0,"oversized pills are fed back into the physical collision solver");
});

test("label sizing reuses the measured pill bounds between layouts",()=>{
  const {view}=graphViewHarness(),owner=node("note");
  delete view.getLabelMetrics;
  let measurements=0;
  const item={node:owner,label:{getLocalBounds(){measurements++;return {width:88,height:18}}},labelReveal:1};
  const envelope={x:0,y:0,rx:500,ry:500};
  assert.equal(view.labelGeometry(item,envelope,.5).pill.width,50);
  assert.equal(view.labelGeometry(item,envelope,2).pill.width,200);
  assert.equal(measurements,1);
});

test("zooming back out dismisses existing ordinary and hub labels and their tethers",()=>{
  const {view}=graphViewHarness();
  view.startupPhase="complete";
  view.plugin.settings.display.labelThreshold=47;
  const owner={...node("hub",0,0,23),hub:true,alwaysLabel:false};
  const label={visible:true,alpha:1},labelBg={visible:true,alpha:1},leader={visible:true};
  const rendered={node:owner,label,labelBg,leader,labelReveal:1};
  view.views.set(owner.id,rendered);
  view.drawLabelBackground=()=>{};
  const viewport={minX:-500,minY:-400,maxX:500,maxY:400};
  view.scale=1.8;
  view.updateLabelPresentation(rendered,true,viewport,23,false,1,1,1,false);
  assert.equal(rendered.labelRevealTarget,1);
  view.scale=.35;
  view.updateLabelPresentation(rendered,true,viewport,23,false,1,1,1,false);
  assert.equal(rendered.labelRevealTarget,0);
  for(let i=0;i<60;i++)view.advanceLabelReveals(17);
  view.updateLabelPresentation(rendered,true,viewport,23,false,1,1,1,false);
  assert.deepEqual([label.visible,labelBg.visible,leader.visible],[false,false,false]);
  view.plugin.settings.display.labelThreshold=0;
  view.updateLabelPresentation(rendered,true,viewport,23,false,1,1,1,false);
  assert.equal(rendered.labelRevealTarget,1);
});

test("label admission reserves space across cell boundaries and admits a label once space opens",()=>{
  const footprints=new LabelFootprints();
  assert.equal(footprints.admit(90,40,120,24),true);
  assert.equal(footprints.admit(160,48,80,24),false);
  assert.equal(footprints.admit(160,74,80,24),true);
  assert.equal(footprints.admit(160,48,80,24,true),true);
  assert.equal(footprints.admit(225,48,60,24),false);
});

test("label threshold holds through small size swings and responds to a changed slider",()=>{
  const {view}=graphViewHarness();
  view.startupPhase="complete";
  view.plugin.settings.display.labelThreshold=55;
  const rendered={node:node("threshold")};
  const opacity=(diameter:number)=>view.labelThresholdOpacity(rendered,diameter/2/(121.5/128),false,1,false);
  assert.equal(opacity(54),0);
  for(const diameter of [56,55,53,57])assert.equal(opacity(diameter),0);
  assert.equal(opacity(60),1);
  for(const diameter of [56,55,53,57])assert.equal(opacity(diameter),1);
  assert.equal(opacity(50),0);
  view.plugin.settings.display.labelThreshold=45;
  assert.equal(opacity(50),1);
});

test("a group index and a pinned ordinary note bypass zoom and collision hiding", () => {
  const {view}=graphViewHarness();
  view.startupPhase="complete";
  view.scale=.1;
  view.plugin.settings.display.labelThreshold=180;
  view.pinnedLabelPaths.add("pinned.md");
  view.drawLabelBackground=()=>{};
  const viewport={minX:-500,minY:-400,maxX:500,maxY:400};
  for(const owner of [{...node("group/index.md"),alwaysLabel:true},node("pinned.md"),node("ordinary.md")]){
    const rendered={node:owner,label:{visible:false},labelPlaced:false,labelReveal:0};
    view.updateLabelPresentation(rendered,true,viewport,12,true,.175,1,1,false);
    assert.equal(rendered.labelRevealTarget,owner.id==="ordinary.md"?0:1);
    view.updateLabelPresentation(rendered,true,viewport,12,false,1,0,1,false);
    assert.equal(rendered.labelRevealTarget,0,"hidden nodes must keep their labels hidden");
  }
});

test("the right-click label command can toggle a saved pin and refresh its graph", () => {
  const {view,menuItems}=graphViewHarness();
  const owner=node("pinned.md"),created:string[]=[];
  view.plugin.settings.pinnedLabelPaths=[];
  view.views.set(owner.id,{node:owner});
  view.ensureLabel=(target:typeof owner)=>created.push(target.id);
  view.changed=()=>{};
  view.plugin.recordSettingsHistory=()=>{};
  view.plugin.refreshPinnedLabels=()=>view.refreshPinnedLabels();
  view.contextMenu(owner,0,0);
  menuItems.find(item=>item.title==="Always show label")!.click!();
  assert.deepEqual([...view.plugin.settings.pinnedLabelPaths],["pinned.md"]);
  assert.deepEqual(created,["pinned.md"]);
  view.contextMenu(owner,0,0);
  menuItems.find(item=>item.title==="Unpin label")!.click!();
  assert.equal(view.plugin.settings.pinnedLabelPaths.length,0);
  assert.equal(view.pinnedLabelPaths.has(owner.path),false);

  for (const path of ["index.md","group/index.md"]) {
    view.plugin.settings.groups=[{root:"group"}];
    view.contextMenu({...node(path),folder:path==="index.md"?"":"group",alwaysLabel:true},0,0);
    const labelItem=menuItems.find(item=>item.title==="Always show label");
    assert.equal(labelItem?.checked,true);
    assert.equal(labelItem?.disabled,true);
    assert.equal(labelItem?.click,undefined);
  }
});

test("a permanent label and its tether inherit folder dimming",()=>{
  const {view}=graphViewHarness();
  view.startupPhase="complete";
  view.lensStrength=1;
  view.lensMembers=new Set(["dev/index.md"]);
  view.drawLabelBackground=()=>{};
  const viewport={minX:-500,minY:-400,maxX:500,maxY:400};
  const alphaFor=(id:string)=>{
    view.visibility.set(id,1);
    const item={node:{...node(id),alwaysLabel:true},label:{visible:true,alpha:1},labelBg:{visible:true,alpha:1},labelReveal:1};
    view.updateLabelPresentation(item,true,viewport,8);
    return [item.label.alpha,item.labelBg.alpha];
  };
  const inside=alphaFor("dev/index.md"),outside=alphaFor("index.md");
  assert.ok(inside[0]!>0&&inside[1]!>0);
  for(let i=0;i<inside.length;i++)assert.ok(Math.abs(outside[i]!/inside[i]!-.175)<1e-9);
});

test("two permanent labels competing for the same position get separate stable placements",()=>{
  const {view}=graphViewHarness();
  const locations=new Map<string,{x:number;y:number}>();
  view.labelEnvelope=()=>({x:500,y:400,rx:450,ry:340});
  for(const id of ["index.md","raw/index.md"]){
    const owner={...node(id,0,0,12),alwaysLabel:true};
    const label={visible:true,scale:{set(){}},position:{set(x:number,y:number){locations.set(id,{x,y})}}};
    const labelBg={scale:{set(){}},position:{copyFrom(){}}};
    view.views.set(id,{node:owner,label,labelBg,labelReveal:1});
    view.model.nodes.push(owner);
  }
  delete view.positionLabelsAndLeaders;
  view.layoutLabels();
  const a=locations.get("index.md")!,b=locations.get("raw/index.md")!;
  assert.ok(Math.abs(a.y-b.y)>24||Math.abs(a.x-b.x)>100);
  const previous=[...locations];
  view.positionLabelsAndLeaders();
  assert.deepEqual([...locations],previous);
});

test("rendering keeps an in-flight label at its actual offset through the node center",()=>{
  const {view}=graphViewHarness(),owner={...node("owner",0,0,20),alwaysLabel:true,color:"#abcdef"};
  const rendered={x:100,y:100};
  const label={visible:true,scale:{set(){}},position:{set(x:number,y:number){Object.assign(rendered,{x,y})}}};
  const labelBg={alpha:1,scale:{set(){}},position:{copyFrom(){}}};
  const leader={alpha:1,visible:true,position:{set(){}}};
  view.views.set(owner.id,{node:owner,label,labelBg,leader,labelReveal:1});
  view.model.nodes=[owner];
  view.labelOffsets.set(owner.id,{x:0,y:0});
  view.labelLayoutTargets.set(owner.id,{x:0,y:50});
  delete view.positionLabelsAndLeaders;
  view.positionLabelsAndLeaders();
  assert.deepEqual(rendered,{x:0,y:0});
  assert.equal(leader.visible,false);
});

test("wide labels on the graph edge get inward targets without clamping their motion",()=>{
  const {view}=graphViewHarness(),edge=node("wide",365,0,12);
  view.model.nodes=[edge,node("left",-365,0,12),node("top",0,-240,12),node("bottom",0,240,12)];
  for(const n of view.model.nodes)view.visibility.set(n.id,1);
  view.views.set(edge.id,{node:edge,label:{visible:true},labelBg:{},labelReveal:1});
  view.getLabelMetrics=()=>({width:220,height:24,radius:8});
  view.layoutLabels();
  const target=view.labelLayoutTargets.get(edge.id);
  assert.ok(target.x+110*view.labelSize()<=12);
  assert.ok(target.x<0);
});
