import test from "node:test";
import assert from "node:assert/strict";
import { paintedNodeRadius, textureCircleContains } from "../src/node-hit-area.ts";

test("node hit area uses texture-local radius independent of rendered node size", () => {
  const edge = paintedNodeRadius(128);
  assert.equal(edge,121.5);
  assert.equal(textureCircleContains(edge, 0, 256, 256), true);
  assert.equal(textureCircleContains(edge + .1, 0, 256, 256), false);
  assert.equal(textureCircleContains(0, edge, 256, 512), true);
});

test("node hit area rejects invalid or empty textures", () => {
  assert.equal(textureCircleContains(0, 0, 0, 256), false);
  assert.equal(textureCircleContains(0, 0, Number.NaN, 256), false);
});
