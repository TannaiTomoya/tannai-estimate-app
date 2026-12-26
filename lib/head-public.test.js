import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { publicDefaults, publicModule, withPrice } from "./head-public.js";

const source = readFileSync(new URL("../public/estimate/head.js", import.meta.url), "utf8");
const template = readFileSync(new URL("../public/estimate/head.html", import.meta.url), "utf8");
const dimensions = {diameter:1790, length:2125, shaftThickness:45};
const load = text => import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));

it("公開単価の変更・初期化は個別の明細を読み込まず、図形と素材長を維持する", async () => {
  const model = await load(publicModule(source).code);
  const base = publicDefaults(template);
  const other = base.price === 420 ? 380 : 420;
  const alt = publicDefaults(withPrice(template, other));
  assert.deepEqual(alt, {...base, price:other});
  assert.equal(withPrice(template,null),template);
  const first = model.calculate(base, dimensions), next = model.calculate(alt, dimensions);
  assert.notEqual(first.quote.totalWithTax, next.quote.totalWithTax);
  assert.deepEqual(first.model, next.model);
  assert.equal(first.key, next.key);
  for (const bad of [0, -1, 310.5, 10001, "400", NaN]) assert.throws(() => withPrice(template,bad));
  assert.throws(() => publicDefaults(template.replace('id="price"', 'id="missing"')));
});

it("計算と図形の更新時には版が切り替わり、同じ入力の公開作例と一致する", async () => {
  const original = publicModule(source);
  const end = "/* SVG preview in model units.";
  const changed = source.replace(end, `
    { const price = globalThis.priceHeadEstimate, draw = globalThis.drawHeadEstimate;
      globalThis.priceHeadEstimate = i => {
        const q = price(i); q.totalWithTax += 77; return q;
      };
      globalThis.drawHeadEstimate = i => {
        const m = draw(i); m.entities.push({type:'line',x1:1,y1:2,x2:3,y2:4,layer:'PART'}); return m;
      };
    }
  ` + end);
  const next = publicModule(changed);
  assert.notEqual(next.version, original.version);
  const sample = {};
  runInNewContext(changed.split(end)[0], sample);
  const engine = await load(next.code);
  assert.equal(engine.version, next.version);
  const defaults = publicDefaults(template);
  const input = sample.HeadBOM.normalized({...defaults,...dimensions});
  const result = engine.calculate(defaults,dimensions);
  assert.equal(result.quote.totalWithTax, sample.priceHeadEstimate(input).totalWithTax);
  assert.equal(JSON.stringify(result.model), JSON.stringify(sample.drawHeadEstimate(input)));
  assert.equal(result.key, sample.HeadBOM.cadKey(input));
  assert.throws(() => publicModule(source.replace(end, "/* moved.")));
  assert.throws(() => publicModule("localStorage.getItem('draft');" + source));
});
