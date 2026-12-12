import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { iconPixelOpacity, iconStyleMetrics } from "../src/icon-style.ts";

const source=readFileSync(new URL("../src/graph-view.ts",import.meta.url),"utf8");
const rasterSource=readFileSync(new URL("../src/icon-style.ts",import.meta.url),"utf8");

test("icons share an unrounded raster and scale continuously to their node",()=>{
  assert.match(source,/drawIconCanvas\(this\.contentEl\.ownerDocument,glyph,/);
  assert.match(source,/autoGenerateMipmaps:true,scaleMode:"linear",mipmapFilter:"linear"/);
  assert.match(source,/this\.iconTextures\.get\(glyph\)/);
  assert.match(source,/radius\/ICON_RASTER_RADIUS/);
  assert.match(source,/icon\.roundPixels=false/);
  assert.doesNotMatch(source,/fontSize:12,dropShadow/);
});

test("icon shadow scales proportionally without zoom-resolution jumps",()=>{
  const small=iconStyleMetrics(20),large=iconStyleMetrics(40);
  assert.equal(large.fontSize,small.fontSize*2);
  assert.equal(large.scale,small.scale*2);
  assert.deepEqual(large.shadow,small.shadow);
  assert.equal(iconStyleMetrics(20,0).shadow.dropShadow.alpha,0);
  assert.ok(iconStyleMetrics(20,2).shadow.stroke);
  assert.match(rasterSource,/labelShadowStyle\(intensity\)/);
  assert.match(source,/texture\.source\.update\(\)/);
  assert.match(rasterSource,/metrics\.padding/);
  assert.match(rasterSource,/dropShadow\.alpha/);
  assert.match(source,/text\.resolution=this\.rasterResolution\.text/);
  assert.doesNotMatch(source,/icon\.resolution\s*=[^\n]*scale|this\.scale>2\.5\?8/);
});

test("icons fade smoothly when their artwork is only a few physical pixels wide",()=>{
  for(const hub of [false,true]){
    assert.equal(iconPixelOpacity(3,1,hub),0);
    assert.ok(iconPixelOpacity(8,1,hub)>0);
    assert.ok(iconPixelOpacity(8,1,hub)<1);
    assert.equal(iconPixelOpacity(16,1,hub),1);
    assert.equal(iconPixelOpacity(4,2,hub),iconPixelOpacity(8,1,hub));
  }
});
