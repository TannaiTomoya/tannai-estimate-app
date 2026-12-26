import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { publicDefaults, publicModule, withRates } from "./head-public.js";

const source = readFileSync(new URL("../public/estimate/head.js", import.meta.url), "utf8");
const template = readFileSync(new URL("../public/estimate/head.html", import.meta.url), "utf8");
const inherited = {price:null,markup:null,workers:null,days:null,labor:null,misc:null};
const dimensions = {diameter:1790, length:2125, shaftThickness:45};
const load = text => import("data:text/javascript;base64," + Buffer.from(text).toString("base64"));

it("公開単価の変更・初期化は個別の明細を読み込まず、図形と素材長を維持する", async () => {
  const model = await load(publicModule(source).code);
  const base = publicDefaults(template);
  const other = base.price === 420 ? 380 : 420;
  const alt = publicDefaults(withRates(template, {...inherited,price:other}));
  assert.deepEqual(alt, {...base, price:other});
  assert.equal(withRates(template,null),template);
  const first = model.calculate(base, dimensions), next = model.calculate(alt, dimensions);
  assert.notEqual(first.quote.totalWithTax, next.quote.totalWithTax);
  assert.deepEqual(first.model, next.model);
  assert.equal(first.key, next.key);
  for (const bad of [0, -1, 310.5, 10001, "400", NaN]) assert.throws(() => withRates(template,{...inherited,price:bad}));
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

it("全6項目の値を公開HTMLと試算に反映し、形状・図面リンク・個別設定を保持する", async () => {
  const { calculate } = await load(publicModule(source).code);
  const initial = publicDefaults(template);
  const rate = {price:420, markup:1.35, workers:3, days:2.5, labor:55000, misc:30000};
  const updated = publicDefaults(withRates(template, rate));
  assert.deepEqual(updated, {...initial,...rate});
  const q = calculate(updated,dimensions);
  assert.equal(q.quote.totalWithTax,955220);
  assert.equal(q.quote.laborCost,412500);
  assert.equal(q.quote.materialCost,425882);
  assert.equal(q.key,calculate(initial,dimensions).key);
  assert.deepEqual(q.model,calculate(initial,dimensions).model);
  assert.equal(withRates(template,inherited),template);
  for (const k of Object.keys(rate)) {
    const single = publicDefaults(withRates(template,{...inherited,[k]:rate[k]}));
    assert.deepEqual(single,{...initial,[k]:rate[k]});
    assert.notEqual(calculate(single,dimensions).quote.totalWithTax,calculate(initial,dimensions).quote.totalWithTax);
    assert.throws(() => withRates(template,{...rate,[k]:-1}));
  }
  const zero = publicDefaults(withRates(template,{...inherited,labor:0,misc:0}));
  assert.equal(zero.labor,0);
  assert.equal(zero.misc,0);
});

it("端数50銭の材料費・工賃を切り上げ、複数台の工賃は1台分の整数額を台数倍する", async () => {
  const {calculate} = await load(publicModule(source).code);
  const values = {...publicDefaults(template),price:381,markup:1.38,workers:1,days:2.3,labor:50005};
  const {quote} = calculate(values,dimensions);
  assert.equal(quote.purchase,286175);
  assert.equal(quote.materialCost,394922);
  assert.equal(quote.laborCost,115012);
  assert.equal(calculate({...values,quantity:3},dimensions).quote.laborCost,345036);
});
