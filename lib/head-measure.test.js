import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";

// Run the geometry used in the public sample without a browser.
const source = readFileSync(new URL("../public/estimate/head.js", import.meta.url), "utf8");
const ctx = { atob, btoa, TextEncoder, TextDecoder };
runInNewContext(source.split("/* SVG preview")[0], ctx);
const snap = runInNewContext("const rad=Math.PI/180; (" +
  source.slice(source.indexOf("function snapIndex("), source.indexOf("function createRuler(")) + ")", ctx);
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

it("改良ヘッドの共回り羽根の中点と円弧先端から、外径に応じた実寸を測る", () => {
  for (const [diameter, expected] of [[1600, 673], [1400, 573]]) {
    const model = ctx.drawHeadEstimate({
      diameter, length: 2000, wingThickness: 36, cutterThickness: 45,
      shaftThickness: 20, shaftLength: 1855, shaftIncluded: true,
    });
    const find = snap(model.entities);
    for (const scale of [0.08, 0.21, 1, 9]) {
      const start = find({ x: 127 + 0.4 / scale, y: 1281 }, scale, 11);
      const end = find({ x: diameter / 2 + 2 / scale, y: 1281 }, scale, 11);
      assert.equal(start.kind, "中点");
      assert.equal(end.kind, "円弧");
      assert.equal(distance(start, end), expected);
      const left = find({ x: -diameter / 2 - 4 / scale, y: 1673 }, scale, 11);
      const right = find({ x: diameter / 2 + 4 / scale, y: 1673 }, scale, 11);
      assert.equal(distance(left, right), diameter);
    }
  }
});

it("吸着範囲は画面のピクセルで一定。範囲外や注記、円弧の延長上には吸着しない", () => {
  const find = snap([
    { type: "line", layer: "L4", x1: 0, y1: 0, x2: 150, y2: 0 },
    { type: "text", x: 20, y: 60, text: "100" },
    { type: "line", layer: "NOTE", x1: 0, y1: 60, x2: 40, y2: 60 },
    { type: "arc", x: 800, y: 60, r: 90, start: 350, end: 380 },
  ]);
  for (const k of [0.1, 1, 10]) {
    assert.equal(find({ x: -10 / k, y: 0 }, k, 11).x, 0);
    assert.equal(find({ x: -12 / k, y: 0 }, k, 11), null);
    assert.equal(find({ x: -12 / k, y: 0 }, k, 18).kind, "端点");
  }
  assert.equal(find({ x: 20, y: 60 }, 1, 11), null);
  assert.equal(find({ x: 710, y: 60 }, 1, 11), null);
  assert.equal(find({ x: 890, y: 60 }, 1, 11).kind, "円弧");
});

it("主軸断面の内周と外周に吸着して肉厚を測る", () => {
  for (const wall of [20, 45]) {
    const find = snap([95.35, 95.35 - wall].map(r => ({ type: "circle", x: 0, y: 0, r })));
    const outer = find({ x: 96, y: 1 }, 2, 11);
    const bore = find({ x: 95 - wall, y: -1 }, 2, 11);
    assert.equal(distance(outer, bore), wall);
  }
});
