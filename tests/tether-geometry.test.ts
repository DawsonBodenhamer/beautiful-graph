import test from "node:test";
import assert from "node:assert/strict";
import { labelTetherWidth, maskedTether, roundedRectRayDistance, tetherEndpoints } from "../src/tether-geometry.ts";

const close=(actual:number,expected:number,epsilon=1e-8)=>assert.ok(Math.abs(actual-expected)<=epsilon,`${actual} != ${expected}`);

test("tether terminates exactly at horizontal and vertical opaque boundaries",()=>{
  const horizontal=tetherEndpoints({node:{x:0,y:0},label:{x:100,y:0},nodeRadius:10,pillHalfWidth:20,pillHalfHeight:10,pillRadius:5});
  assert.deepEqual(horizontal,{start:{x:10,y:0},end:{x:80,y:0}});
  const vertical=tetherEndpoints({node:{x:0,y:0},label:{x:0,y:-100},nodeRadius:10,pillHalfWidth:20,pillHalfHeight:10,pillRadius:5});
  assert.deepEqual(vertical,{start:{x:0,y:-10},end:{x:0,y:-90}});
});

test("corner ray intersects the rounded arc, not transparent rectangle space",()=>{
  const direction={x:3,y:1},distance=roundedRectRayDistance(direction,50,20,8),length=Math.hypot(direction.x,direction.y),x=direction.x/length*distance,y=direction.y/length*distance;
  close(Math.hypot(x-(50-8),y-(20-8)),8);
  assert.ok(x<50&&y<20);
});

test("zoomed and displaced tether geometry scales exactly",()=>{
  const base=tetherEndpoints({node:{x:10,y:20},label:{x:96,y:73},nodeRadius:11,pillHalfWidth:30,pillHalfHeight:12,pillRadius:7});
  const zoom=3,scaled=tetherEndpoints({node:{x:30,y:60},label:{x:288,y:219},nodeRadius:33,pillHalfWidth:90,pillHalfHeight:36,pillRadius:21});
  close(scaled.start.x,base.start.x*zoom);close(scaled.start.y,base.start.y*zoom);close(scaled.end.x,base.end.x*zoom);close(scaled.end.y,base.end.y*zoom);
});

test("wide tethers meet a rounded corner without covering any translucent pill interior", () => {
  const pill={x:54,y:21};
  const geometry={node:{x:0,y:0},label:pill,nodeRadius:19,pillHalfWidth:30,pillHalfHeight:12,pillRadius:8};
  const border=.35;
  for(const width of [8,14.5]){
    const fragments=maskedTether(geometry,width,4,border);
    assert.ok(fragments.length>0);
    let closest=Infinity;
    for(const fragment of fragments){
      for(let i=0;i<fragment.length;i++) {
        const a=fragment[i]!,b=fragment[(i+1)%fragment.length]!;
        for(let t=0;t<=1;t+=.025){
          const x=Math.max(0,Math.abs(a.x+(b.x-a.x)*t-pill.x)-22);
          const y=Math.max(0,Math.abs(a.y+(b.y-a.y)*t-pill.y)-4);
          const gap=Math.hypot(x,y)-8-border;
          assert.ok(gap>=-1e-7,`leaked ${gap} px inside the label`);
          closest=Math.min(closest,gap);
        }
      }
    }
    assert.ok(closest<.08,`left a ${closest} px gap at the corner`);
  }
  assert.equal(labelTetherWidth(.5),8);
  assert.equal(labelTetherWidth(1.1),8);
  assert.ok(Math.abs(labelTetherWidth(2)-16/1.1)<1e-10);
});
