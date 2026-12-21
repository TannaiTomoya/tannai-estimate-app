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

const headMessage = `この寸法で製作できますか。

【改良ヘッドの作例 v1】
羽根外径 φ1800 mm ／ 呼び長さ 2000 mm
攪拌・共回り羽根 36 mm ／ 掘削羽根 45 mm
数量 1台 ／ 概算（税込）537,575円
仮単価での試算です。正式見積・製作用図面ではありません。
CAD図面
https://tannai-cad-prototype.vercel.app/#head=1800,2000,36,45
試算条件と図面
https://tannai-estimate-app.vercel.app/estimate/head.html#head-v1=1800,2000,36,45,1,380,1.2,2,2,50000,20000`;

it("改良ヘッドの相談を一覧・新規・詳細で参照でき、試算額やURLを見積書に転記しない", async () => {
  const db = mock();
  const message = headMessage.replaceAll("\n", "\r\n");
  db.tables.repair_inquiries[1] = { ...row, message, quote: null };
  const item = await getOwnedInquiry(db, owner, key);
  assert.equal(item.message, message);
  assert.equal(item.head.body, "この寸法で製作できますか。");
  assert.equal(item.head.gross, "537,575円");
  assert.equal(item.head.cadUrl, headMessage.split("\n").at(-3));
  assert.equal(item.head.estimateUrl, headMessage.split("\n").at(-1));
  assert.deepEqual((await loadOwnedInbox(db, owner)).items[0].head, item.head);
  assert.deepEqual((await getInquiryForEstimate(db, owner, estimate)).head, item.head);
  const plain = initialFromInquiry({ ...item, head: null });
  assert.deepEqual(initialFromInquiry(item), { ...plain, title: "改良ヘッドのご相談" });
  assert.equal(plain.unit_price, 0);
  assert.equal(plain.short_work_option_id, null);
});

it("複数台・小数の試算条件も再現する。農機具の概算がある相談には混ぜない", async () => {
  const db = mock();
  const message = headMessage.replace("1台", "2台").replace("537,575", "654,519")
    .replace("1,380,1.2,2,2", "2,380,1.15,2,0.3");
  db.tables.repair_inquiries[1] = { ...row, message };
  assert.equal((await getOwnedInquiry(db, owner, key)).head, null);
  db.tables.repair_inquiries[1].quote = null;
  const { head } = await getOwnedInquiry(db, owner, key);
  assert.equal(head.quantity, 2);
  assert.equal(head.estimateUrl, message.split("\n").at(-1));
  assert.equal(head.gross, "654,519円");
});

it("任意URL・余分な文字・不整合・規格外の改良ヘッドはリンク化せず本文を残す", async () => {
  const db = mock();
  for (const message of [
    headMessage.replace("app/#head=", "app.example.invalid/#head="),
    headMessage.replace("https://tannai-estimate-app", "javascript:alert(1)//"),
    headMessage.replace("#head=1800", "#head=1600"),
    headMessage.replace("φ1800", "φ1600"),
    headMessage.replace("1台", "3台"),
    headMessage.replace("537,575", "537575"),
    headMessage.replaceAll("1800", "1801"),
    headMessage.replaceAll("1800", "2200"),
    ...["0", "1.201", "3.01", "1.20", "12e-1", "NaN"].map(n => headMessage.replace("1.2", n)),
    headMessage + ",10", headMessage + "\nリンク", headMessage + "?token=123",
  ]) {
    db.tables.repair_inquiries[1] = { ...row, message, quote: null };
    const item = await getOwnedInquiry(db, owner, key);
    assert.equal(item.head, null);
    assert.equal(item.message, message);
  }
});

function revisedMessage(wall = "45", stock = "1855", included = "1", materials = "W10") {
  const shaft = `主軸 φ190.7 mm ／ 肉厚 ${wall} mm ／ 素材長 ${stock} mm ／ ${included === "1" ? "計上" : "対象外"}`;
  const suffix = [wall, stock, included].join(",");
  return headMessage.replaceAll("v1", "v2").replace("数量", shaft + "\n数量")
    .replace("#head=1800,2000,36,45", "#head=1800,2000,36,45," + suffix) + "," + suffix + "~" + materials;
}

it("訂正した主軸と材料明細を開ける。新しい見積の工賃や金額は自動で埋めない", async () => {
  const db = mock();
  const message = revisedMessage().replaceAll("\n", "\r\n");
  db.tables.repair_inquiries[1] = { ...row, message, quote: null };
  const item = await getOwnedInquiry(db, owner, key);
  const { head } = item;
  assert.equal(head.body, "この寸法で製作できますか。");
  assert.equal(head.shaft, "主軸 φ190.7 mm ／ 肉厚 45 mm ／ 素材長 1855 mm ／ 計上");
  assert.equal(head.cadUrl, "https://tannai-cad-prototype.vercel.app/#head=1800,2000,36,45,45,1855,1");
  assert.equal(head.estimateUrl, message.split("\r\n").at(-1));
  assert.deepEqual((await loadOwnedInbox(db, owner)).items[0].head, head);
  assert.deepEqual((await getInquiryForEstimate(db, owner, estimate)).head, head);
  assert.deepEqual(initialFromInquiry(item), { ...initialFromInquiry({ ...item, head: null }), title: "改良ヘッドのご相談" });
  assert.equal(initialFromInquiry(item).unit_price, 0);
});

it("主軸の明細削除とゼロ円・小数・境界値に対応する", async () => {
  const db = mock();
  for (const [wall, stock] of [["1", "1"], ["32.1", "1855.5"], ["90", "10000"]]) {
    const message = revisedMessage(wall, stock, "0", "Q_-".repeat(450)).replace("537,575円", "0円");
    db.tables.repair_inquiries[1] = { ...row, message, quote: null };
    const { head } = await getOwnedInquiry(db, owner, key);
    assert.equal(head.gross, "0円");
    assert.ok(head.shaft.endsWith("対象外"));
    assert.ok(head.cadUrl.endsWith(`,${wall},${stock},0`));
    assert.equal(head.estimateUrl, message.split("\n").at(-1));
  }
});

it("主軸・材料URLの改変、規格外やリンク先変更は受信本文だけ表示する", async () => {
  const db = mock();
  const sample = revisedMessage();
  for (const message of [
    sample.replace("計上", "対象外"), sample.replace("肉厚 45", "肉厚 20"),
    sample.replace("45,1855,1", "45,1855,0"), sample.replace("v2】", "v1】"),
    sample.replace("#head-v2=", "#head-v1="), sample.replace("~W10", ""),
    sample.replace("537,575円", "00円"), headMessage.replace("537,575円", "0円"),
    ...["0", "1.11", "45.0", "90.1", "NaN"].map(n => revisedMessage(n)),
    ...["0", "0.9", "10000.1", "1e3"].map(n => revisedMessage("45", n)),
    ...["", "2", "0.5"].map(n => revisedMessage("45", "1855", n)),
    ...["", "A".repeat(1351), "W10=", "A~b", "A%0A", "A B", "https://example.invalid"].map(s => revisedMessage("45", "1855", "1", s)),
    sample.replace("app/#head=", "app.example.invalid/#head="),
    sample.replace("https://tannai-estimate-app", "javascript:alert(1)//"),
  ]) {
    db.tables.repair_inquiries[1] = { ...row, message, quote: null };
    const item = await getOwnedInquiry(db, owner, key);
    assert.equal(item.head, null);
    assert.equal(item.message, message);
  }
});
