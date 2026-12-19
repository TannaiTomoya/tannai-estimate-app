import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import {
  classifyQuote, getInquiryForEstimate, getOwnedInquiry, initialFromInquiry,
  loadOwnedInbox, ownsEstimate, saveForInquiry,
} from "./repair-inquiries.js";

const owner = randomUUID(), other = randomUUID(), key = randomUUID(), foreign = randomUUID();
const estimate = { user_id: owner, id: randomUUID(), status: "draft" };
const quote = { kind: "weld", minutes: "30", basis: "history", low: 5800, high: 5800 };
const row = {
  owner_id: owner, request_key: key, company: "テスト農園", name: "テスト",
  email: "test@example.invalid", message: "社内用の相談本文", quote,
};
const foreignRow = { ...row, request_key: foreign, owner_id: other };
const totals = { labor_cost: 4000, total_with_tax: 4400 };
const payload = { inquiryKey: key, confirmed: true, id: null, user_id: owner };

// RLS のないスタブでアプリ自身の絞り込みも単独で検証する。
function mock() {
  const tables = {
    repair_inquiries: [foreignRow, row],
    repair_estimate_links: [{ owner_id: owner, request_key: key, estimate_id: estimate.id }],
    estimates: [estimate],
  };
  const calls = [];
  return {
    tables, calls,
    from(table) {
      let rows = tables[table];
      return {
        select() { return this; },
        order() { return this; },
        eq(field, value) { rows = rows.filter(r => r[field] === value); return this; },
        in(field, values) { return { data: rows.filter(r => values.includes(r[field])) }; },
        range(from, to) { return { data: rows.slice(from, to + 1) }; },
        maybeSingle() {
          assert.ok(rows.length <= 1);
          return { data: rows[0] ?? null };
        },
      };
    },
    rpc(name, args) { calls.push({ name, args }); return { data: estimate.id }; },
  };
}

it("編集・実績登録前に親見積と本人が一致していることを確認する", async () => {
  const db = mock();
  assert.equal(await ownsEstimate(db, owner, estimate.id), true);
  assert.equal(await ownsEstimate(db, other, estimate.id), false);
  assert.equal(await ownsEstimate(db, owner, randomUUID()), false);
  assert.equal(await ownsEstimate(null, null, estimate.id), false);
});

it("未ログインと不正な受付キーは照会も保存もしない", async () => {
  assert.equal((await loadOwnedInbox(null, null)).error, true);
  assert.equal(await getInquiryForEstimate(null, null, estimate), null);
  for (const [id, k] of [[null, key], [owner, ""], [owner, [key]], [owner, "invalid"]]) {
    assert.equal(await getOwnedInquiry(null, id, k), null);
    assert.ok((await saveForInquiry(null, id, { ...payload, inquiryKey: k }, totals, [])).error);
  }
});

it("本人の相談のみを5件ずつ表示し、作成済みの見積書と相互に参照できる", async () => {
  const db = mock();
  for (let i = 0; i < 5; i++) db.tables.repair_inquiries.push({ ...row, request_key: randomUUID() });
  const first = await loadOwnedInbox(db, owner, "0");
  assert.equal(first.page, 1);
  assert.equal(first.hasNext, true);
  assert.equal(first.items.length, 5);
  assert.ok(first.items.every(item => item.owner_id === owner));
  assert.equal(first.items[0].estimate.id, estimate.id);
  assert.equal(first.items[1].estimate, null);
  const last = await loadOwnedInbox(db, owner, "2");
  assert.equal(last.items.length, 1);
  assert.equal(last.hasNext, false);
  assert.equal((await getInquiryForEstimate(db, owner, estimate)).request_key, key);
  assert.equal(await getInquiryForEstimate(db, other, estimate), null);
  assert.equal((await getOwnedInquiry(db, owner, key)).estimate.id, estimate.id);
});

it("別人の相談は不存在と同じ。開いた後に利用者が変わっても保存できない", async () => {
  const db = mock();
  assert.ok(await getOwnedInquiry(db, owner, key));
  assert.equal(await getOwnedInquiry(db, other, key), null);
  assert.equal(await getOwnedInquiry(db, owner, foreign), null);
  const missing = await saveForInquiry(db, owner, { ...payload, inquiryKey: randomUUID() }, totals, []);
  assert.ok(missing.error);
  assert.deepEqual(await saveForInquiry(db, other, payload, totals, []), missing);
  assert.deepEqual(await saveForInquiry(db, owner, { ...payload, inquiryKey: foreign }, totals, []), missing);
  assert.equal(db.calls.length, 0);
});

it("相談・関連・見積で所有者が異なる場合は社内情報や他人の見積を表示しない", async () => {
  const db = mock();
  assert.equal(await getInquiryForEstimate(db, owner, { ...estimate, user_id: other }), null);
  db.tables.repair_estimate_links[0].owner_id = other;
  assert.equal((await getOwnedInquiry(db, owner, key)).estimate, null);
  assert.equal(await getInquiryForEstimate(db, owner, estimate), null);
  db.tables.repair_estimate_links[0].owner_id = owner;
  db.tables.estimates = [{ ...estimate, user_id: other }];
  assert.equal((await loadOwnedInbox(db, owner)).error, true);
  db.tables.repair_inquiries = [{ ...row, owner_id: other }];
  assert.equal(await getInquiryForEstimate(db, owner, estimate), null);
});

it("本人でも既存の見積の付け替え・確認前・工賃未設定の登録はできない", async () => {
  const db = mock();
  assert.ok((await saveForInquiry(db, owner, { ...payload, id: estimate.id }, totals, [])).error);
  for (const confirmed of [false, undefined, "true"]) {
    assert.ok((await saveForInquiry(db, owner, { ...payload, confirmed }, totals, [])).error);
  }
  for (const field of ["labor_cost", "total_with_tax"]) {
    assert.ok((await saveForInquiry(db, owner, payload, { ...totals, [field]: 0 }, [])).error);
  }
  assert.equal(db.calls.length, 0);
  const ok = await saveForInquiry(db, owner, { ...payload, user_id: other, total_with_tax: 1 }, totals, []);
  assert.deepEqual(ok, { id: estimate.id });
  assert.deepEqual(db.calls, [{ name: "save_inquiry_estimate", args: {
    p_request_key: key, p_confirmed: true, p_materials: [], p_estimate: totals,
  } }]);
});

it("受付時の実績概算は参考額。顧客名・分類・時間のみを見積に転記する", () => {
  const classification = classifyQuote(quote);
  assert.equal(classification.gross, "5,800円");
  const form = initialFromInquiry({ ...row, classification });
  assert.equal(form.customer_name, row.company);
  assert.equal(form.customer_honorific, "御中");
  assert.equal(form.title, "農機具の溶接補修");
  assert.equal(form.short_work_option_id, 30);
  assert.equal(form.unit_price, 0);
  for (const privateValue of [row.email, row.message, key]) {
    assert.equal(JSON.stringify(form).includes(privateValue), false);
  }
});

it("40分は40〜50分枠、50分前後・時間未定・概算なしは料金を自動決定しない", () => {
  for (const [minutes, slot] of [["10", 10], ["20", 20], ["30", 30], ["40", 45], ["60", 60],
    ["50", null], ["other", null], [null, null]]) {
    const q = !minutes ? null : slot ? { ...quote, minutes, basis: "standard" }
      : { ...quote, minutes, basis: "manual", low: 5500, high: 6600 };
    const classification = classifyQuote(q);
    const form = initialFromInquiry({ ...row, company: "", quote: q, classification });
    assert.equal(form.customer_name, row.name);
    assert.equal(form.customer_honorific, "様");
    assert.equal(form.short_work_option_id, slot);
    assert.equal(form.pricing_mode, slot || minutes === "50" ? "short" : "standard");
    if (minutes === "50") assert.equal(classification.gross, "5,500円〜6,600円");
    if (!minutes) assert.equal(classification.gross, "概算なし");
  }
});
