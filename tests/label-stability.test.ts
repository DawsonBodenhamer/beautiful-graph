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
  const motion={angularVelocity:0,radialVelocity:0},dt=16;let current={x:0,y:-60},previous=current;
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
  view.model.nodes=[owner,neighbor,node("left",-500,0),node("right",500,0)];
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
  const leader={clear(){tetherAlpha=0},moveTo(){return this},quadraticCurveTo(){return this},stroke(options:{alpha:number}){tetherAlpha=options.alpha}};
  const nodeView={node:owner,label,labelBg,leader,labelReveal:1};
  view.views.set(owner.id,nodeView);
  delete view.positionLabelsAndLeaders;
  const paint=(opacity:number,intensity=1)=>{
    view.plugin.settings.display.labelOpacity=opacity;
    view.plugin.settings.display.labelShadowIntensity=intensity;
    view.updateLabelPresentation(nodeView,true,{minX:-500,maxX:500,minY:-400,maxY:400},22,false,1,1,1,false);
    view.positionLabelsAndLeaders();
  };
  paint(1);
  const fullTetherAlpha=tetherAlpha;
  assert.ok(fullTetherAlpha>0);
  const defaultStyle=label.style;
  assert.deepEqual({...defaultStyle.dropShadow},{color:0x000000,alpha:.9,blur:3,distance:1.5});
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

test("resizing moves the pill edge while keeping the tether attached, the same length and four pixels wide",()=>{
  const {view}=graphViewHarness(),owner={...node("owner",0,0,22),color:"#44d7b6"};
  view.model.nodes=[owner,node("left",-500,0),node("right",500,0)];
  view.scale=2;
  view.visibility.set(owner.id,1);
  const position={y:0},textScale={x:1},pillScale={x:1};
  const label={visible:true,scale:{set(value:number){textScale.x=value}},position:{set(_x:number,y:number){position.y=y}}};
  const labelBg={alpha:1,scale:{set(value:number){pillScale.x=value}},position:{copyFrom(){}}};
  let start=0,end=0,width=0;
  const leader={clear(){},moveTo(_x:number,y:number){start=y;return this},
    quadraticCurveTo(_x:number,_y:number,_endX:number,y:number){end=y;return this},stroke(value:{width:number}){width=value.width}};
  view.views.set(owner.id,{node:owner,label,labelBg,leader,labelReveal:1});
  delete view.positionLabelsAndLeaders;
  for(const size of [1,2,.5,1]){
    view.plugin.settings.display.labelSize=size;
    view.layoutLabels();
    assert.equal(textScale.x,size/2);
    assert.equal(pillScale.x,textScale.x);
    assert.ok(Math.abs(end-(position.y+12*pillScale.x))<1e-9,"the tether ends on the pill edge");
    assert.equal(start,-22);
    assert.ok(Math.abs((start-end)*view.scale-12)<1e-9,"resizing preserves the edge-to-edge gap");
    assert.equal(width*view.scale,4);
  }
});

test("doubling label size makes labels that used to fit push apart through the collision layout",()=>{
  const {view}=graphViewHarness(),left=node("left",-60,0,12),right=node("right",60,0,12);
  view.model.nodes=[left,right,node("extent-left",-450,0),node("extent-right",450,0)];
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
