import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/estimate/head.js", import.meta.url), "utf8");
const context = { atob, btoa, TextEncoder, TextDecoder };
runInNewContext(source.split("/* SVG preview")[0], context);
const { HeadBOM: bom, priceHeadEstimate: price, drawHeadEstimate: draw } = context;
const values = {
  diameter: "1600", length: "2000", wingThickness: "36", cutterThickness: "45",
  quantity: "2", price: "411", markup: "1.24", workers: "3", days: "2.5",
  labor: "53000", misc: "19999", shaftThickness: "45",
};
const format = runInNewContext("(" + source.slice(
  source.indexOf("function estimateFormat("), source.indexOf("const draftNames="),
) + ")", context)(bom, Object.keys(values));
const edits = [
  [0, "主軸パイプ", null, null, null, 1920.5, 350],
  [1, "撹拌バネ", 3, null, null, null, null], [6],
  [7, "共回り防止軸パイプ", 1, 120, 10, 1040, null, "pipe"],
  [8, "追加ボルト", 12, "M12", null, null, 111, "buy"],
];
function input(data) {
  const nums = Object.fromEntries(Object.entries(data.values).map(([k,v]) => [k, Number(v)]));
  return bom.normalized({ ...nums, edits: data.edits });
}
it("見積ファイルから部品の訂正・削除・追加と単価・作図条件を復元する", () => {
  const doc = format.pack(values, edits, [[6, undefined]]);
  const state = format.unpack(doc);
  assert.deepEqual(structuredClone(state), { values, edits, removed: [[6, null]] });
  const old = input({ values, edits }), loaded = input(state);
  assert.deepEqual(structuredClone(price(loaded)), structuredClone(price(old)));
  assert.deepEqual(draw(loaded), draw(old));
  assert.equal(bom.cadKey(loaded), "1600,2000,36,45,45,1920.5,1");
  assert.equal(price(loaded).rows.at(-2).part[6], 411);
  assert.equal(price({ ...loaded, price: 420 }).rows.at(-2).part[6], 420);
  assert.equal(price(loaded).rows.at(-1).yen, 1332);
});
it("空欄を自動計算値やゼロで上書きせず、再開したときも未入力として扱う", () => {
  const partial = [[0, "", null, null, null, NaN, null], [7, "仕掛品", 1, "", null, null, NaN, "buy"]];
  const data = format.unpack(format.pack({ ...values, labor: "" }, partial, []));
  assert.deepEqual(structuredClone(data.edits), partial);
  assert.equal(data.values.labor, "");
  assert.throws(() => price(input(data)));
  assert.ok(Number.isNaN(input(data).shaftLength));
});
it("見積と異なる形式・不正な明細・不正な削除履歴は復元しない", () => {
  const bad = [
    "{", '{"version":1,"sourceDoc":{"entities":[]}}',
    format.pack(values, [[7, "購入品", {}, "", null, null, 100, "buy"]], []),
    format.pack(values, [[8, "連番でない", 1, "", null, null, 100, "buy"]], []),
    format.pack(values, [[0, null, null, 10, null, null, null]], []),
    format.pack(values, edits, [[0, [1]]]),
    format.pack({ ...values, labor: "abc" }, edits, []),
  ];
  for (const s of bad) assert.throws(() => format.unpack(s));
});
it("問い合わせの文字数制限を超えても追加20行と全標準部品の削除を保持する", () => {
  const rows = Array.from({ length: 7 }, (_,i) => [i]).concat(
    Array.from({ length: 20 }, (_,i) => [i + 7, "高力ボルトセット" + i, 3, "購入品".repeat(10), null, null, 0, "buy"]),
  );
  const loaded = input(format.unpack(format.pack(values, rows, [])));
  assert.deepEqual(structuredClone(loaded.edits), rows);
  assert.equal(price(loaded).rows.length, 20);
  assert.ok(bom.encode(loaded).split("~")[1].length > 1350);
});
