import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildQuoteLines } from "./estimate-print.js";

const base = {
  labor_label: "作業代",
  labor_cost: 0,
  worker_count: 1,
  planned_days: 1,
  unit_price: 50000,
  material_markup_rate: 1,
  material_cost: 0,
  consumables_cost: 0,
  tech_fee: 0,
  misc_cost: 0,
};

describe("buildQuoteLines", () => {
  it("作業費が0円なら明細に出さない", () => {
    const lines = buildQuoteLines(base, []);
    assert.equal(lines.length, 0);
  });

  it("作業費があるときだけ選択した品名で出す", () => {
    const lines = buildQuoteLines(
      { ...base, labor_label: "修理費", labor_cost: 18000 },
      [],
    );
    assert.equal(lines.length, 1);
    assert.equal(lines[0].name, "修理費");
    assert.equal(lines[0].amount, 18000);
  });

  it("材料の0円行は出さない", () => {
    const lines = buildQuoteLines(
      { ...base, material_cost: 10000 },
      [
        {
          name: "加工費",
          quantity: 0,
          unit: "個",
          unit_purchase_price: 35000,
          line_total: 0,
        },
        {
          name: "鉄板",
          quantity: 1,
          unit: "枚",
          unit_purchase_price: 10000,
          line_total: 10000,
        },
      ],
    );
    assert.equal(lines.length, 1);
    assert.equal(lines[0].name, "鉄板");
    assert.equal(lines[0].amount, 10000);
  });

  it("消耗品など0円のその他費用は出さない", () => {
    const lines = buildQuoteLines(
      { ...base, labor_cost: 1000, consumables_cost: 0, tech_fee: 500, misc_cost: 0 },
      [],
    );
    assert.deepEqual(
      lines.map((l) => l.name),
      ["作業代", "技術料"],
    );
  });

  it("短時間作業は時間帯を明細の補記に出す", () => {
    const lines = buildQuoteLines(
      {
        ...base,
        labor_cost: 4000,
        pricing_mode: "short",
        short_work_option_id: 30,
      },
      [],
    );
    assert.equal(lines[0].name, "作業代");
    assert.equal(lines[0].detail, "（約30分）");
    assert.equal(lines[0].amount, 4000);
  });
});
