import assert from "node:assert/strict";
import test from "node:test";
import { cameraTransitionProgress, panGlide, RECENTER_DURATION_MS, captureResponsiveCamera, fitCamera, fitOverviewCamera, radiusAwareBounds, restoreResponsiveCamera, stepCamera, viewportCenter } from "../src/camera.ts";
import { graphRasterResolution, responsiveLogicalScale, worldNodeRadius } from "../src/graph-metrics.ts";
import { graphViewHarness, node } from "./helpers/graph-view-harness.ts";

const bounds={minX:-500,maxX:500,minY:-350,maxY:350};
test("fit camera uses proportional leaf padding",()=>{const camera=fitCamera(bounds,{width:1400,height:900});assert.equal(camera.x,700);assert.equal(camera.y,450);assert.ok(camera.scale>.9&&camera.scale<1.3)});
test("fit multiplier scales the same centered camera from one half through double",()=>{const viewport={width:1400,height:900},base=fitCamera(bounds,viewport),small=fitCamera(bounds,viewport,.06,.5),large=fitCamera(bounds,viewport,.06,2);assert.equal(small.scale,base.scale*.5);assert.equal(large.scale,base.scale*2);assert.deepEqual({x:small.x,y:small.y},{x:base.x,y:base.y});assert.deepEqual({x:large.x,y:large.y},{x:base.x,y:base.y})});
test("responsive camera preserves world center and relative zoom",()=>{const oldViewport={width:1200,height:800},base=fitCamera(bounds,oldViewport),camera={scale:base.scale*1.4,x:600-80*base.scale*1.4,y:400+25*base.scale*1.4},state=captureResponsiveCamera(camera,oldViewport,bounds),next=restoreResponsiveCamera(state,{width:1900,height:1200},bounds),roundTrip=captureResponsiveCamera(next,{width:1900,height:1200},bounds);assert.ok(Math.abs(roundTrip.centerX-80)<1e-9);assert.ok(Math.abs(roundTrip.centerY+25)<1e-9);assert.ok(Math.abs(roundTrip.zoomRatio-1.4)<1e-9)});
test("bottom overlay inset centers the graph in the unobscured viewport",()=>{const viewport={width:1000,height:800,insetBottom:80},center=viewportCenter(viewport),camera=fitCamera({minX:-100,maxX:100,minY:-100,maxY:100},viewport);assert.deepEqual(center,{x:500,y:360,width:1000,height:720});assert.equal(camera.x,500);assert.equal(camera.y,360)});
test("radius-aware startup fit occupies eighty-eight percent at both target viewports",()=>{const graph=radiusAwareBounds([{x:-1000,y:-600,radius:40},{x:1000,y:600,radius:40}])!;for(const viewport of [{width:1920,height:1080},{width:2560,height:1440}]){const camera=fitCamera(graph,viewport),width=(graph.maxX-graph.minX)*camera.scale,height=(graph.maxY-graph.minY)*camera.scale,occupancy=Math.max(width/viewport.width,height/viewport.height);assert.ok(occupancy>=.84&&occupancy<=.9,`${viewport.width}x${viewport.height} occupancy ${occupancy}`)}});

test("logical node measurements retain HD hierarchy and custom size independent of raster density", () => {
  const hd = { width: 1600, height: 940, insetBottom: 60 };
  const logical = responsiveLogicalScale(hd);
  assert.equal(logical, 1);
  assert.equal(worldNodeRadius(20, 3.5, 4, false) * logical, 70);
  assert.equal(worldNodeRadius(5, 3.5, 4, false) * logical, 17.5);
  assert.ok(responsiveLogicalScale({ width: 800, height: 600 }) > logical);
  assert.ok(responsiveLogicalScale({ width: 2560, height: 1440 }) < logical);
  assert.deepEqual(graphRasterResolution(1), { canvas: 1, text: 2 });
  assert.deepEqual(graphRasterResolution(2), { canvas: 2, text: 4 });
  assert.deepEqual(graphRasterResolution(3), { canvas: 2.5, text: 4 });
});

test("automatic camera moves at bounded speed without overshoot when retargeted", () => {
  const original = { scale: 1, x: 0, y: 0 };
  const first = stepCamera(original, { scale: 4, x: 800, y: 600 }, 16);
  assert.ok(Math.hypot(first.x, first.y) <= 28 + 1e-8);
  assert.ok(Math.log(first.scale) <= .04 + 1e-8);
  const next = stepCamera(first, { scale: .9, x: 2, y: 3 }, 16);
  assert.ok(next.x >= 2 && next.x < first.x);
  assert.ok(next.y >= 3 && next.y < first.y);
  assert.ok(next.scale >= .9 && next.scale < first.scale);
});

test("density notifications coalesce at the next frame without search, physics or camera changes", () => {
  const { view } = graphViewHarness();
  const frames: Array<(now: number) => void> = [];
  const owner = { devicePixelRatio: 1.75, requestAnimationFrame: (callback: (now: number) => void) => frames.push(callback) };
  view.graphWindow = () => owner;
  view.lastViewport = view.cameraViewport();
  view.rasterResolution = { canvas: 1, text: 2 };
  const label = { resolution: 2 }, icon = { resolution: 2 };
  view.views.set("note", { label, icon });
  let canvasResolution = 0;
  view.syncRendererViewport = () => { canvasResolution = view.rasterResolution.canvas; };
  view.search = "kingmaker";
  view.cameraManual = true;
  view.handleViewportResize = () => assert.fail("density alone must not move or reheat the graph");
  view.changed = () => {
    if(frames.length===0)owner.requestAnimationFrame(now=>view.renderOnDemand(now));
  };
  view.startupPhase = "complete";
  view.physicsVisible = () => true;
  view.renderIdle = { nextFrame:()=>true, changed(){} };
  view.consumeCoordinateResult = () => false;
  view.advanceLabelOffsets = () => false;
  view.advanceLabelReveals = () => false;
  view.presentationInvalidation = { take:() => 0, mark(){} };
  view.populateScene = () => false;
  view.queueViewportUpdate();
  view.queueViewportUpdate();
  assert.equal(frames.length, 1);
  assert.equal(canvasResolution,0);
  assert.equal(label.resolution,2);
  frames.shift()!(16);
  assert.equal(canvasResolution, 1.75);
  assert.deepEqual({ label, icon }, { label: { resolution: 3.5 }, icon: { resolution: 2 } });
  assert.equal(view.search, "kingmaker");
  assert.deepEqual(view.offset, { x:500, y:400 });
});

test("fitted overview leaves room above and below even at a high recenter setting", () => {
  const viewport={width:1868,height:998,insetBottom:78};
  const bounds={minX:-1000,maxX:1000,minY:-800,maxY:800};
  const fitted=fitOverviewCamera(bounds,viewport,1.25);
  assert.ok(Math.abs(fitted.y+bounds.minY*fitted.scale-30.36)<.01);
  assert.ok(Math.abs(fitted.y+bounds.maxY*fitted.scale-889.64)<.01);
  assert.deepEqual(fitOverviewCamera(bounds,viewport,.75),fitCamera(bounds,viewport,.06,.75));
  assert.ok(graphRasterResolution(1,viewport).canvas===1);
  assert.ok(graphRasterResolution(2,{width:3840,height:2160}).canvas<=1.125);
});

test("automatic framing starts on the first frame and retargets from the displayed camera", () => {
  const {view}=graphViewHarness();
  delete view.scheduleFraming;
  view.cameraMode="automatic";
  view.changedFor=()=>{};
  view.renderIdle={changed(){}};
  view.applyCameraTransform=()=>{};
  view.visibleBounds=()=>bounds;
  let target={scale:1,x:300,y:450};
  view.fittedCamera=()=>target;
  view.scheduleFraming(false);
  view.advanceCamera(1016,16);
  assert.ok(view.offset.x<500&&view.offset.x>300);
  const first=view.offset.x;
  target={scale:1,x:240,y:450};
  view.advanceCamera(1056,16);
  assert.ok(view.offset.x<first&&view.offset.x>240);
  view.takeManualCamera();
  const manual=view.offset.x;
  view.advanceCamera(1100,16);
  assert.equal(view.offset.x,manual);
});

test("display moves apply one final fit immediately in either direction", () => {
  const {view}=graphViewHarness();
  const hd={width:1869,height:998,insetBottom:76};
  const twoK={width:2500,height:1380,insetBottom:76};
  view.cameraMode="automatic";
  view.visibleBounds=()=>bounds;
  view.overviewBounds=()=>bounds;
  view.fittedCamera=(b:typeof bounds,p:typeof hd)=>fitOverviewCamera(b,p,1.1);
  view.framingUntil=2000;
  const moves:Array<{camera:ReturnType<typeof fitOverviewCamera>;animate:boolean}>=[];
  view.moveCamera=(camera:ReturnType<typeof fitOverviewCamera>,_mode:string,animate=true)=>moves.push({camera,animate});
  view.handleViewportResize(hd,twoK);
  view.handleViewportResize(twoK,hd);
  assert.deepEqual(moves,[
    {camera:fitOverviewCamera(bounds,twoK,1.1),animate:false},
    {camera:fitOverviewCamera(bounds,hd,1.1),animate:false},
  ]);
  assert.equal(view.framingUntil,0);
});

test("explicit recenter keeps a world point on a straight screen path from either lower corner",()=>{
  for (const corner of [-1,1]) {
    const {view}=graphViewHarness();
    view.applyCameraTransform=()=>{};
    view.changedFor=()=>{};
    view.renderIdle={changed(){}};
    view.scale=5;
    view.offset={x:corner*2400,y:-2800};
    view.visibleBounds=()=>bounds;
    view.fittedCamera=()=>({scale:.2,x:500,y:400});
    const projected=()=>({x:view.offset.x+180*view.scale,y:view.offset.y+90*view.scale});
    const from=projected(),target={x:536,y:418};
    view.fit();
    for(let n=1;n<=70;n++){
      view.advanceCamera(n*16,16);
      const at=projected();
      const t=(at.x-from.x)/(target.x-from.x);
      assert.ok(t>=0&&t<=1);
      assert.ok(Math.abs(at.y-(from.y+(target.y-from.y)*t))<1e-7);
    }
  }
});

test("manual pan and recenter decelerate to the exact endpoint",()=>{
  const glide=panGlide({x:100,y:80,scale:2},.6,-.2);
  assert.ok(glide.duration>400);
  assert.equal(glide.target.scale,2);
  assert.ok(Math.abs((glide.target.x-100)*3/glide.duration-.6)<1e-9);
  assert.ok(RECENTER_DURATION_MS>=650);
  for(const mode of ["pan","recenter"] as const){
    assert.equal(cameraTransitionProgress(0,mode),0);
    assert.equal(cameraTransitionProgress(1,mode),1);
    const last=1-cameraTransitionProgress(.99,mode);
    const previous=cameraTransitionProgress(.99,mode)-cameraTransitionProgress(.98,mode);
    assert.ok(last>0&&last<previous*.25);
  }
});

test("startup and search return fit the latest settled coordinates and respect a new manual move", () => {
  const {view}=graphViewHarness();
  Object.assign(view,{cameraMode:"automatic",startupPhase:"settling",workerGeneration:3,changedFor:()=>{},
    plugin:{settings:{display:{}},markLayoutCurrent:()=>{}},completeStartup:()=>{},saveCooledPositions:()=>{}});
  view.visibleBounds=()=>bounds;
  view.fittedCamera=()=>({scale:.8,x:440,y:420});
  const fits:number[]=[];
  view.setOverviewTarget=()=>fits.push(view.model.nodes[0]?.x ?? 0);
  view.model.nodes=[node("a.md",110,0),node("b.md",-140,0)];
  view.finishInitialLayout(2,{});
  view.finishInitialLayout(3,{});
  assert.deepEqual(fits,[110]);

  view.startupPhase="complete";
  view.searchReturnFitRevision=4;
  view.workerGeneration=4;
  view.nodeIndex=new Map(view.model.nodes.map((n:{id:string})=>[n.id,n]));
  view.visibility.set("a.md",1);
  view.visibility.set("b.md",1);
  const settle=(revision:number,settled:boolean,x:number)=>{
    view.coordinateResults={take:()=>({type:"coordinates",revision,settled,transport:"transfer",ids:["a.md","b.md"],coords:new Float32Array([x,0,-140,0])})};
    view.consumeCoordinateResult();
  };
  settle(3,true,301);
  settle(4,false,302);
  assert.deepEqual(fits,[110]);
  settle(4,true,303);
  assert.deepEqual(fits,[110,303]);
  view.searchReturnFitRevision=5;
  view.workerGeneration=5;
  view.takeManualCamera();
  settle(5,true,304);
  assert.deepEqual(fits,[110,303]);
});

test("the automatic overview continuously follows settling positions and keeps one easing path", () => {
  const {view}=graphViewHarness();
  let goal=320;
  Object.assign(view,{cameraMode:"automatic",startupPhase:"settling",startupMetrics:{},nextFrameSample:0,awaitingInitialCoordinates:false,
    applyCameraTransform:()=>{},changedFor:()=>{},fittedCamera:()=>({scale:.90,x:goal,y:420}),visibleBounds:()=>bounds});
  view.advanceCamera(1000,16);
  const first=view.offset.x;
  assert.ok(first<500&&first>490);
  goal=420;
  view.advanceCamera(1080,16);
  assert.ok(view.offset.x<first&&view.offset.x>420);
  assert.equal(view.cameraTransition,undefined);
  view.startupPhase="complete";
  view.workerGeneration=view.searchReturnFitRevision=4;
  goal=385;
  view.advanceCamera(1160,16);
  assert.equal(view.zoomTarget.x,385);
  view.searchReturnFitRevision=undefined;
  goal=345;
  view.followLiveOverview(1176);
  assert.equal(view.zoomTarget.x,345);
  assert.equal(view.cameraTransition,undefined);
  for(let i=0;i<320;i++)view.advanceCamera(1192+i*16,16);
  assert.equal(view.offset.x,345);
});

test("the settled automatic overview follows drift and leaves a manually positioned camera alone",()=>{
  const {view}=graphViewHarness();
  let goal={scale:1,x:500,y:400};
  Object.assign(view,{startupPhase:"complete",startupMetrics:{cameraStableAt:1},cameraMode:"automatic",nextFrameSample:0,
    visibleBounds:()=>bounds,fittedCamera:()=>goal,changedFor:()=>{},applyCameraTransform:()=>{}});
  view.advanceCamera(1000,16);
  goal={scale:1.018,x:515,y:408};
  for(let t=1016;t<5500;t+=16)view.advanceCamera(t,16);
  assert.deepEqual({...view.offset},{x:515,y:408});
  assert.equal(view.scale,1.018);
  view.takeManualCamera();
  goal={scale:.92,x:470,y:405};
  for(let t=5516;t<8500;t+=16)view.advanceCamera(t,16);
  assert.deepEqual({...view.offset},{x:515,y:408});
});

test("a settled overview ignores alternating subpixel fit noise and never snaps small steps",()=>{
  const {view}=graphViewHarness();
  let goal={scale:1,x:500,y:400};
  Object.assign(view,{startupPhase:"complete",startupMetrics:{cameraStableAt:1},cameraMode:"automatic",nextFrameSample:0,
    visibleBounds:()=>bounds,fittedCamera:()=>goal,changedFor:()=>{},applyCameraTransform:()=>{}});
  for(let i=0;i<16;i++){
    const sign=i%2?1:-1;
    goal={scale:1+sign*.00055,x:500+sign*.3,y:400-sign*.2};
    view.followLiveOverview(1000+i*350);
    assert.equal(view.zoomTarget,undefined);
  }
  goal={scale:1.01,x:505,y:398};
  view.followLiveOverview(6600);
  assert.equal(view.zoomTarget,undefined,"one noisy fit sample must not move the entire view");
  const current={scale:1,x:0,y:0},target={scale:1.0005,x:.1,y:.09};
  const next=stepCamera(current,target,16,540);
  assert.ok(next.scale>1&&next.scale<target.scale);
  assert.ok(next.x>0&&next.x<target.x);
});

test("automatic filtered framing follows confirmed results without restarting at every preview",()=>{
  const {view}=graphViewHarness();
  let goal={scale:.8,x:440,y:420};
  Object.assign(view,{search:"wiki",startupPhase:"complete",startupMetrics:{cameraStableAt:1},cameraMode:"automatic",nextFrameSample:0,
    visibleBounds:()=>bounds,fittedCamera:()=>goal,changedFor:()=>{},applyCameraTransform:()=>{}});
  view.searchMatches.add("a.md");
  view.advanceCamera(1000,16);
  assert.ok(view.offset.x<500&&view.offset.x>440);
  assert.equal(view.zoomTarget.x,440);
  view.searchPreview=true;
  goal={scale:.77,x:420,y:410};
  view.advanceCamera(1250,16);
  assert.equal(view.zoomTarget.x,440);
  view.searchPreview=false;
  view.advanceCamera(1450,16);
  assert.equal(view.zoomTarget.x,420);
  assert.equal(view.cameraTransition,undefined);
});

test("large overview fits outer nodes and survives resize below the old zoom floor",()=>{
  const large={minX:-12000,minY:-8500,maxX:12000,maxY:8500};
  const view={width:920,height:700};
  const fit=fitOverviewCamera(large,view,1.25);
  assert.ok(fit.scale*24000<view.width&&fit.scale*17000<view.height);
  const state=captureResponsiveCamera(fit,view,large);
  assert.equal(restoreResponsiveCamera(state,view,large).scale,fit.scale);
});
