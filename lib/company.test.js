import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatCustomerAddress,
  normalizeCustomerHonorific,
  stripCustomerHonorific,
} from "./company.js";

describe("customer honorific", () => {
  it("様と御中以外は御中に寄せる", () => {
    assert.equal(normalizeCustomerHonorific("様"), "様");
    assert.equal(normalizeCustomerHonorific("御中"), "御中");
    assert.equal(normalizeCustomerHonorific(""), "御中");
    assert.equal(normalizeCustomerHonorific("殿"), "御中");
  });

  it("敬称列のない見積を再編集しても選択が残り、明示的な変更を優先する", () => {
    assert.equal(normalizeCustomerHonorific(undefined, "山田 様"), "様");
    assert.equal(formatCustomerAddress("山田 様"), "山田 様");
    assert.equal(formatCustomerAddress("山田 様 御中", "様"), "山田 様");
    assert.equal(formatCustomerAddress("テスト農園 様", "御中"), "テスト農園 御中");
    assert.equal(formatCustomerAddress("テスト農園"), "テスト農園 御中");
  });

  it("顧客名末尾の敬称を除いて宛名を組み立てる", () => {
    assert.equal(stripCustomerHonorific("山田 様"), "山田");
    assert.equal(stripCustomerHonorific("テスト農園 御中"), "テスト農園");
    assert.equal(formatCustomerAddress("山田 様", "様"), "山田 様");
    assert.equal(formatCustomerAddress("テスト農園", "御中"), "テスト農園 御中");
    assert.equal(formatCustomerAddress("テスト農園", "不明"), "テスト農園 御中");
  });
});
