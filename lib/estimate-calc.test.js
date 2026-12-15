import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calcTax, calcTotalWithTax, computeEstimateTotals } from "./estimate-calc.js";

describe("calcTax", () => {
  it("19,847.3円は19,847円に切り捨てる", () => {
    assert.equal(calcTax(198473), 19847);
  });

  it("割り切れる金額はそのまま", () => {
    assert.equal(calcTax(10000), 1000);
    assert.equal(calcTax(0), 0);
  });

  it("端数がある場合は四捨五入せず切り捨てる", () => {
    assert.equal(calcTax(999), 99);
    assert.equal(calcTax(15555), 1555);
  });

  it("合計は小計＋切り捨てた税額", () => {
    const tax = calcTax(198473);
    assert.equal(calcTotalWithTax(198473, tax), 218320);
  });

  it("computeEstimateTotals も切り捨てで計算する", () => {
    const totals = computeEstimateTotals({
      workload: "medium",
      includesConsumables: false,
      includesTechFee: false,
      workerCount: 1,
      plannedDays: 1,
      unitPrice: 198473,
      materials: [],
      markupRate: 1,
      consumablesCost: 0,
      techFee: 0,
      miscCost: 0,
    });
    assert.equal(totals.subtotal, 198473);
    assert.equal(totals.taxAmount, 19847);
    assert.equal(totals.totalWithTax, 218320);
  });

  it("短時間作業は時間帯の税抜料金を工賃にする", () => {
    const totals = computeEstimateTotals({
      pricingMode: "short",
      shortWorkOptionId: 30,
      workload: "medium",
      includesConsumables: false,
      includesTechFee: false,
      workerCount: 1,
      plannedDays: 0,
      unitPrice: 0,
      materials: [],
      markupRate: 1,
      consumablesCost: 0,
      techFee: 0,
      miscCost: 0,
    });
    assert.equal(totals.laborCost, 4000);
    assert.equal(totals.taxAmount, 400);
    assert.equal(totals.totalWithTax, 4400);
    assert.equal(totals.pricingMode, "short");
  });
});
