import test from "node:test";
import assert from "node:assert/strict";
import { AmbientDustController } from "../src/ambient-dust.ts";
import { backdropRasterScale } from "../src/backdrop.ts";
import { readFileSync } from "node:fs";
import { DEFAULT_AMBIENCE } from "../src/defaults.ts";
import { MAX_DUST_COUNT, migrateAmbience, normalizeAmbience, transformedDustColor } from "../src/ambience.ts";
import { DUST_LAYERS, DUST_PROFILES, advanceDustProjection, visitDustField, type DustLayer } from "../src/dust-field.ts";
import { BLUE_NOISE_SIZE, backdropColorAt, createBlueNoiseThresholds, quantizeBackdropColor } from "../src/backdrop.ts";

test("ambience defaults and corrupted partial values normalize additively",()=>{
  assert.deepEqual([DEFAULT_AMBIENCE.hue,DEFAULT_AMBIENCE.saturation,DEFAULT_AMBIENCE.brightness],[-10,35,20]);
  assert.deepEqual(normalizeAmbience(undefined),DEFAULT_AMBIENCE);
  assert.deepEqual([DEFAULT_AMBIENCE.vignette,DEFAULT_AMBIENCE.speed,DEFAULT_AMBIENCE.count,DEFAULT_AMBIENCE.irregularity,DEFAULT_AMBIENCE.particleSize,DEFAULT_AMBIENCE.dustFade,DEFAULT_AMBIENCE.dustBoost],[.4,1,800,1.2,3,.85,.25]);
  assert.deepEqual(normalizeAmbience({vignette:Number.NaN,brightness:9,hue:-999,saturation:9,speed:Infinity,count:MAX_DUST_COUNT+100,irregularity:4,particleSize:8,dustFade:.35,dustBoost:.65}),{...DEFAULT_AMBIENCE,brightness:9,hue:-180,saturation:9,count:MAX_DUST_COUNT,irregularity:3,particleSize:5,dustFade:.35,dustBoost:.65});
});

const sample=(layer:DustLayer, scale:number, width=1920, height=1080, x=0, y=0, time=0, count=120)=>{
  const points:{x:number;y:number;size:number;alpha:number}[]=[];
  const base={scale:1,x:0,y:0};
  const projection=advanceDustProjection(layer,base,base,{scale,x,y},{x:width/2,y:height/2});
  visitDustField(layer,projection,count,width,height,time,1,1,(x,y,size,alpha)=>points.push({x,y,size,alpha}));
  return points;
};

test("particle density preserves all three layers and scales with pane area",()=>{
  assert.deepEqual(DUST_LAYERS.map(layer=>DUST_PROFILES[layer].share),[.67,.18,.15]);
  assert.ok(DUST_PROFILES.background.size<DUST_PROFILES.middle.size&&DUST_PROFILES.middle.size<DUST_PROFILES.foreground.size);
  for(const layer of DUST_LAYERS){
    assert.equal(sample(layer,1,1920,1080,0,0,0,0).length,0);
    const ordinary=sample(layer,1);
    assert.ok(ordinary.length>0);
    assert.ok(sample(layer,1,1920,1080,0,0,0,500).length>ordinary.length);
    assert.ok(sample(layer,1,3840,2160).length>ordinary.length);
  }
});

test("the field is deterministic and time changes each particle smoothly",()=>{
  for(const layer of DUST_LAYERS){
    const start=sample(layer,1);
    assert.deepEqual(start,sample(layer,1));
    const later=sample(layer,1,1920,1080,0,0,1);
    assert.notDeepEqual(start,later);
    for(const point of [...start,...later]){
      assert.ok(Object.values(point).every(Number.isFinite));
      assert.ok(point.x>=-point.size&&point.x<=1920+point.size);
      assert.ok(point.y>=-point.size&&point.y<=1080+point.size);
      assert.ok(point.alpha>=0);
    }
  }
});

test("Dust Boost is applied after hue, saturation, and brightness transformation",()=>{const transformed=transformedDustColor({...DEFAULT_AMBIENCE,hue:90,saturation:.3,brightness:.5,dustBoost:0}),boosted=transformedDustColor({...DEFAULT_AMBIENCE,hue:90,saturation:.3,brightness:.5,dustBoost:1});assert.notEqual(transformed,boosted);assert.equal(boosted,"rgb(255, 255, 255)")});

test("Canvas2D lifecycle is independent, static-aware, and fully disposable",()=>{const source=readFileSync(new URL("../src/ambient-dust.ts",import.meta.url),"utf8");assert.match(source,/requestAnimationFrame\(this\.draw\)/);assert.match(source,/value\.count>0&&value\.dustFade>0&&value\.speed>0/);assert.match(source,/prefers-reduced-motion: reduce/);assert.match(source,/getClientRects\(\)\.length>0/);assert.match(source,/IntersectionObserver/);assert.match(source,/document\.visibilityState==="visible"/);assert.match(source,/renderDitheredBackdrop/);assert.match(source,/if\(this\.backdropDirty\)/);assert.match(source,/cancelAnimationFrame\(this\.frame\)/);assert.match(source,/this\.background\.remove\(\);this\.foreground\.remove\(\)/);assert.doesNotMatch(source,/pixi|worker|changedFor|renderGraph/)});

test("foreground uses refined size and opacity with the full blur",()=>{
  assert.equal(DUST_PROFILES.foreground.size,4.32);
  assert.equal(DUST_PROFILES.foreground.opacity,.0765);
  assert.equal(DUST_PROFILES.foreground.reach,1);
});

test("three depth layers move at different speeds during pan and wheel zoom",()=>{
  const origin={scale:1,x:500,y:400},pan={scale:1,x:600,y:450},zoom={scale:2,x:500,y:400};
  const base={scale:1,x:0,y:0},pivot={x:390,y:280};
  assert.equal(advanceDustProjection("background",base,origin,pan,pivot).x,18);
  assert.equal(advanceDustProjection("middle",base,origin,pan,pivot).x,132);
  assert.equal(advanceDustProjection("foreground",base,origin,pan,pivot).x,190);
  assert.ok(advanceDustProjection("background",base,origin,zoom,pivot,pivot).scale<2);
  assert.ok(advanceDustProjection("foreground",base,origin,zoom,pivot,pivot).scale>2);
  for(const layer of DUST_LAYERS){
    const enlarged=advanceDustProjection(layer,base,origin,zoom,pivot,pivot);
    assert.ok(Math.abs(enlarged.x+enlarged.scale*pivot.x-pivot.x)<1e-9);
    assert.ok(Math.abs(enlarged.y+enlarged.scale*pivot.y-pivot.y)<1e-9);
    const restored=advanceDustProjection(layer,enlarged,zoom,origin,pivot,pivot);
    assert.ok(Math.abs(restored.x)<1e-9&&Math.abs(restored.y)<1e-9);
    assert.ok(Math.abs(restored.scale-1)<1e-9);
  }
});

test("dust covers all four quadrants throughout rapid zoom reversals and long pans",()=>{
  for(const [width,height] of [[1868,998],[3840,2160],[900,700]]){
    for(const [index,scale] of [1,.08,5,.24,3,1.19,.14,1].entries()){
      const sections=new Set<number>();
      let draws=0;
      for(const layer of DUST_LAYERS){
        const points=sample(layer,scale,width,height,index*1988,-index*783,0,240);
        draws+=points.length;
        for(const {x,y,alpha} of points)if(alpha>.008&&x>=0&&y>=0&&x<width&&y<height){
          sections.add((x>=width/2?1:0)+(y>=height/2?2:0));
        }
      }
      assert.equal(sections.size,4,`missing quadrant at ${width} by ${height}, zoom ${scale}`);
      assert.ok(draws<=240*6.5);
    }
  }
});

test("crossing a zoom level keeps the outgoing and incoming projections continuous",()=>{
  const threshold=Math.SQRT2**(1/DUST_PROFILES.foreground.depth);
  const snapshot=(scale:number)=>sample("foreground",scale).filter(point=>point.alpha>.0001);
  const before=snapshot(threshold-1e-6),after=snapshot(threshold+1e-6);
  assert.equal(after.length,before.length);
  for(const [index,left] of before.entries()){
    const right=after[index]!;
    assert.ok(Math.hypot(left.x-right.x,left.y-right.y)<.01);
    assert.ok(Math.abs(left.alpha-right.alpha)<1e-5);
  }
});

test("blue-noise thresholds are deterministic, uniform, and tile-sized",()=>{const first=createBlueNoiseThresholds(),second=createBlueNoiseThresholds(),histogram=new Uint16Array(256);assert.deepEqual(first,second);assert.equal(first.length,BLUE_NOISE_SIZE**2);for(const value of first)histogram[value]++;for(const count of histogram)assert.equal(count,16)});

test("backdrop uses unbiased adjacent-code stochastic quantization",()=>{const center=backdropColorAt(0,DEFAULT_AMBIENCE),edge=backdropColorAt(1,DEFAULT_AMBIENCE);assert.ok(center.reduce((sum,value)=>sum+value,0)>edge.reduce((sum,value)=>sum+value,0));const low=quantizeBackdropColor([3.4,10.4,20.4],.1),high=quantizeBackdropColor([3.4,10.4,20.4],.9);assert.deepEqual(low,[3,10,20]);assert.deepEqual(high,[4,11,21]);for(let channel=0;channel<3;channel++)assert.ok((high[channel]??0)-(low[channel]??0)<=1);const thresholds=createBlueNoiseThresholds(),mean=thresholds.reduce((sum,threshold)=>sum+quantizeBackdropColor([3.4,3.4,3.4],(threshold+.5)/256)[0],0)/thresholds.length;assert.ok(Math.abs(mean-3.4)<.01)});

test("backdrop renderer uses the exact viewport center",()=>{const source=readFileSync(new URL("../src/backdrop.ts",import.meta.url),"utf8");assert.match(source,/cx=width\*\.5,cy=height\*\.5/);assert.doesNotMatch(source,/width\*\.55|height\*\.45/)});

test("automatic graph movement preserves particle position and the following pan stays relative", () => {
  const dust=Object.create(AmbientDustController.prototype);
  Object.assign(dust,{ensureFrame(){},host:{clientWidth:1000,clientHeight:800},projections:{}});
  dust.cameraChanged({scale:1,x:500,y:420},false);
  dust.cameraChanged({scale:.8,x:240,y:380},false);
  assert.deepEqual(dust.projections,{});
  dust.cameraChanged({scale:.8,x:250,y:370},true);
  assert.deepEqual(dust.projections.foreground,{scale:1,x:19,y:-19});
});

test("backdrop redraw pixel work stays bounded on both HD and 4K", () => {
  for(const [width,height] of [[1868,998],[3840,2160]]){
    const scale=backdropRasterScale(width,height);
    assert.ok(Math.round(width*scale)*Math.round(height*scale)<=181000);
  }
});

test("CSS quantized gradients and overlay noise are removed",()=>{const styles=readFileSync(new URL("../styles.css",import.meta.url),"utf8"),source=readFileSync(new URL("../src/ambient-dust.ts",import.meta.url),"utf8");assert.doesNotMatch(styles,/beautiful-graph-view::before|feTurbulence|mix-blend-mode:soft-light/);assert.doesNotMatch(source,/radial-gradient|style\.filter/)});

test("brightness reaches white and saturation reaches vivid colors across the backdrop",()=>{
  for(const hue of [-180,-90,0,90,180])for(const radius of [0,.33,1]){
    assert.deepEqual(backdropColorAt(radius,{...DEFAULT_AMBIENCE,hue,brightness:100,vignette:0}),[255,255,255]);
    const rgb=backdropColorAt(radius,{...DEFAULT_AMBIENCE,hue,saturation:100,brightness:50});
    const high=Math.max(...rgb),low=Math.min(...rgb);
    assert.ok((high-low)/Math.min(high+low,510-high-low)>=.99);
  }
});

test("migration preserves the saved backdrop without manually finding the old colors",()=>{
  const migrated=migrateAmbience({hue:0,saturation:1,brightness:1.55,vignette:.43});
  assert.deepEqual(migrateAmbience(migrated),migrated);
  for(const radius of [0,.2,.48,.7,1]){
    const t=Math.min(1,radius/.48),shade=1-.43*radius;
    const expected=[16-9*t,32-16*t,42-18*t].map(ch=>ch*1.55*shade);
    assert.ok(backdropColorAt(radius,migrated).every((ch,i)=>Math.abs(ch-expected[i]!)<1e-8));
  }
  const colors=Array.from({length:12},(_,i)=>backdropColorAt(0,{...migrated,hue:-180+i*30,vignette:0,brightness:50,saturation:100}));
  assert.equal(new Set(colors.map(color=>color.map(Math.round).join(","))).size,12);
  for(const color of colors){
    assert.ok(Math.min(...color)<1e-8);
    assert.ok(Math.max(...color)>254.99);
  }
});

test("ambient drift is visible with a low nonzero speed and does not need a camera gesture",()=>{
  for(const layer of DUST_LAYERS){
    const before=sample(layer,1,1920,1080,0,0,0,600).filter(p=>p.x>40&&p.x<1880&&p.y>40&&p.y<1040);
    const after=sample(layer,1,1920,1080,0,0,.35,600);
    assert.ok(before.some(point=> {
      const match=after.find(candidate=>candidate.alpha===point.alpha&&candidate.size===point.size);
      return match&&Math.hypot(match.x-point.x,match.y-point.y)>1;
    }));
  }
});
