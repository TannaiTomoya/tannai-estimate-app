import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";

// 公開作例の計算・作図部分をそのまま使う。ブラウザの操作や通信は不要。
const source = readFileSync(new URL("../public/estimate/head.js", import.meta.url), "utf8");
const context = { atob, btoa, TextEncoder, TextDecoder };
runInNewContext(source.split("/* SVG preview")[0], context);
const { HeadBOM: bom, priceHeadEstimate: price, drawHeadEstimate: draw } = context;
const standard = {
  diameter: 1600, length: 2000, wingThickness: 36, cutterThickness: 45,
  quantity: 1, price: 380, markup: 1.2, workers: 2, days: 2, labor: 50000, misc: 20000,
};
const input = overrides => bom.normalized({ ...standard, ...overrides });
const hasCircle = (model, diameter) => model.entities.some(e => e.type === "circle" && e.r * 2 === diameter);

it("主軸肉厚20→45 mmで外径と掘削羽根を保ち、断面の内円・質量・税込額が連動する", () => {
  for (const [shaftThickness, bore, kg, purchase, material, tax, gross] of [
    [20, 150.7, "156.18", 59349, 249312, 46931, 516243],
    [45, 100.7, "299.94", 113977, 314866, 53486, 588352],
  ]) {
    const i = input({ shaftThickness });
    const q = price(i), model = draw(i);
    assert.equal(q.rows.length, 7);
    assert.equal(q.rows[0].kg.toFixed(2), kg);
    assert.equal(q.rows[0].yen, purchase);
    assert.ok(q.rows[0].spec.includes(shaftThickness + "t"));
    assert.equal(q.rows[3].spec, "45t × 190 × 704.65L");
    assert.equal(model.spec.shaftInnerDiameter, bore);
    assert.ok(hasCircle(model, 190.7) && hasCircle(model, bore));
    assert.ok(model.entities.some(e => e.text?.includes("肉厚 " + shaftThickness + " mm")));
    assert.equal(q.materialCost, material);
    assert.equal(q.taxAmount, tax);
    assert.equal(q.totalWithTax, gross);
  }
  assert.equal(price(standard).totalWithTax, 516243);
});

it("主軸の訂正と部品の削除・追加を同時に反映し、自動寸法は再計算する", () => {
  const edits = [
    [0, "主軸パイプ", 2, null, null, 1920.5, 340],
    [1],
    [7, "共回り防止軸パイプ", 1, 120, 15, 300, null, "pipe"],
  ];
  const i = input({ shaftThickness: 45, edits });
  const q = price(i);
  assert.equal(q.rows[0].name, "主軸パイプ");
  assert.equal(q.rows[0].yen, 211162);
  assert.ok(!q.rows.some(r => r.id === 1));
  assert.equal(q.rows.at(-1).yen, 4428);
  assert.equal(q.totalWithTax, 687520);
  const larger = input({ ...i, length: 2100, diameter: 1800, price: 400 });
  assert.equal(draw(larger).spec.shaftLength, 1920.5);
  assert.equal(price(larger).rows[0].yen, 211162);
  assert.ok(price(larger).rows[1].spec.endsWith("773L"));
  assert.equal(price(larger).rows.at(-1).yen, 4661);
  assert.equal(draw(input({ length: 2100 })).spec.shaftLength, 1955);
});

it("主軸の削除で仕入額と断面が消え、全行削除でも工賃と諸経費を保持する", () => {
  const i = input({ edits: [[0]] });
  assert.equal(price(i).purchase, price(standard).purchase - 59349);
  assert.equal(draw(i).spec.shaftIncluded, false);
  assert.ok(!hasCircle(draw(i), 190.7));
  const empty = price(input({ edits: Array.from({ length: 7 }, (_, id) => [id]) }));
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.mass, 0);
  assert.equal(empty.totalWithTax, 242000);
});

it("購入品・質量入力・鋼板の各行を円単位で四捨五入してから合算する", () => {
  const q = price(input({ edits: [
    [7, "ボルト", 3, "M10", null, null, 125, "buy"],
    [8, "溶接材", 2, "補修用", 1.25, null, 101, "kg"],
    [9, "鋼板", 1, 1, 100, 100, 1000, "plate"],
  ] }));
  assert.deepEqual(Array.from(q.rows.slice(-3), r => r.yen), [375, 253, 79]);
  assert.equal(q.purchase, price(standard).purchase + 707);
});

it("複数台では工賃と仕入額を台数倍し、諸経費は1回、消費税は全体で切り捨てる", () => {
  const q = price(input({ shaftThickness: 45, quantity: 3, days: 1.2, workers: 3, labor: 12345, markup: 1.15 }));
  assert.equal(q.materialPurchaseTotal, 787164);
  assert.equal(q.laborCost, 133326);
  assert.equal(q.subtotal, 1058565);
  assert.equal(q.taxAmount, 105856);
  assert.equal(q.totalWithTax, 1164421);
});

it("主軸の範囲外、厚すぎるパイプ、数量違反、重複や不正な行を拒否する", () => {
  for (const shaftThickness of [0, -1, 45.01, 90.1, Infinity, NaN]) {
    const i = input({ shaftThickness });
    assert.throws(() => price(i));
    assert.throws(() => draw(i));
  }
  for (const edits of [
    [[7, "パイプ", 1, 90, 45, 1000, 300, "pipe"]],
    [[7, "鋼板", 0, 10, 50, 80, null, "plate"]],
    [[7, "購入品", 1, "規格", null, null, -1, "buy"]],
    [[0, "主軸", 1, null, 45, null, null]],
    [[0], [0]], [[8]], [[-1]],
  ]) assert.throws(() => price(input({ edits })));
});

it("追加20行までを計上し、印刷上限を超える21行目は拒否する", () => {
  const edits = Array.from({ length: 20 }, (_, id) => [id + 7, "部品", 1, "", null, null, 100, "buy"]);
  assert.equal(price(input({ edits })).rows.length, 27);
  assert.throws(() => price(input({ edits: [...edits, [27, "超過", 1, "", null, null, 100, "buy"]] })));
});

it("訂正後の日本語明細を見積リンクから復元し、CADにも同じ素材長・肉厚を渡す", () => {
  const i = input({ shaftThickness: 45, edits: [
    [0, "主軸パイプ", null, null, null, 1875.5, null], [4],
    [7, "追加部品", 2, "規格 A & B", null, null, 1500, "buy"],
  ] });
  const hash = bom.encode(i), restored = bom.decode(hash);
  assert.match(hash, /^#head-v2=[0-9.,]+~[A-Za-z0-9_-]+$/);
  assert.equal(bom.encode(restored), hash);
  assert.equal(bom.cadKey(restored), "1600,2000,36,45,45,1875.5,1");
  assert.deepEqual(draw(restored), draw(i));
  assert.deepEqual(structuredClone(price(restored)), structuredClone(price(i)));
  for (const bad of [
    hash.replace("1875.5", "1875"), hash.replace(",1~", ",0~"),
    hash.replace("1600", "1.6e3"), hash + "&url=other", hash + "=", hash.split("~")[0] + "~W10",
  ]) assert.throws(() => bom.decode(bad));
});
