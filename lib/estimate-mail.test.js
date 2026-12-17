import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { it } from "node:test";
import {
  deliveryHistory, handleMail, isMailRequest, readSession, sessionCookie, settings, SESSION_SECONDS,
} from "./estimate-mail.js";

const owner = randomUUID(), other = randomUUID(), key = randomUUID(), id = randomUUID();
it("送信元は同じホスト・ポートのHTTPSに限定し、ローカルのIP表記も照合する", () => {
  const check = (origin, host, type = "application/json") => isMailRequest({
    url: "http://localhost:3000/internal",
    headers: new Headers({ origin, host, "content-type": type, "x-forwarded-host": "other.invalid" }),
  });
  assert.equal(check("https://app.invalid", "app.invalid", "application/json; charset=utf-8"), true);
  assert.equal(check("https://other.invalid", "app.invalid"), false);
  assert.equal(check("http://app.invalid", "app.invalid"), false);
  assert.equal(check("https://app.invalid", "app.invalid", "text/plain"), false);
  assert.equal(check("http://127.0.0.1:3000", "127.0.0.1:3000"), true);
  assert.equal(check("http://localhost:3000", "localhost:3000"), true);
  assert.equal(check("http://localhost:3001", "localhost:3000"), false);
  assert.equal(check("http://localhost:3000", "127.0.0.1:3000"), false);
  assert.equal(check("", "app.invalid"), false);
  assert.equal(check("https://", ""), false);
});

const config = { sender: "test.sender@gmail.com", token: "ab".repeat(32) };
const password = "testonlypassword";
const recipient = "customer@example.invalid";
const connect = { action: "connect", password: "test only pass word" };
const preview = { action: "preview", subject: "お見積書", body: "ご依頼の件です。\nご確認ください。" };
const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from([0, 128, 255, 13, 10])]);
const material = {
  id: randomUUID(), name: "鋼材", quantity: 2, unit: "本", unit_purchase_price: 100,
  line_total: 200, sort_order: 0,
};

function history(status, overrides = {}) {
  return { id: randomUUID(), owner_id: owner, request_key: key, estimate_id: randomUUID(),
    created_at: "2026-12-10", status, ...overrides };
}

function tamper(value) {
  return (value[0] === "A" ? "B" : "A") + value.slice(1);
}

// RLS に頼らず、照会の絞り込みと書き込み・外部送信の有無を検証する。
function setup() {
  const estimate = { id, user_id: owner, status: "draft", estimate_no: "E-01",
    updated_at: "2026-12-17T01:02:03Z", total_with_tax: 4400 };
  const inquiry = { owner_id: owner, request_key: key, email: recipient };
  const link = { owner_id: owner, request_key: key, estimate_id: id };
  const line = { ...material, user_id: owner, estimate_id: id };
  const rows = [];
  const tables = {
    estimates: [estimate], repair_inquiries: [inquiry], repair_estimate_links: [link],
    estimate_materials: [line], estimate_mail_history: rows,
  };
  const reads = [], calls = [], sent = [], rendered = [], verified = [];
  const claimed = new Set();
  const db = {
    from(name) {
      let items = tables[name].slice(), fields;
      const order = [];
      return {
        select(value) { fields = value; return this; },
        eq(field, value) { items = items.filter(row => row[field] === value); return this; },
        order(field, { ascending = true } = {}) { order.push([field, ascending]); return this; },
        get data() {
          reads.push({ name, count: items.length });
          for (const [field, ascending] of order.toReversed()) {
            items.sort((a, b) => a[field] === b[field] ? 0 : (a[field] > b[field]) === ascending ? 1 : -1);
          }
          return items.map(row => fields === "*" ? { ...row } :
            Object.fromEntries(fields.split(",").map(field => [field, row[field]])));
        },
        maybeSingle() {
          assert.ok(items.length <= 1);
          return { data: this.data[0] ?? null };
        },
      };
    },
    rpc(name, args) {
      calls.push({ name, args });
      if (name === "claim_estimate_mail") {
        if (db.claimResult) return db.claimResult;
        const mailId = args.p_mail.id;
        if (claimed.has(mailId)) return { error: { code: "23505" } };
        claimed.add(mailId);
        return { data: mailId };
      }
      assert.equal(name, "finish_estimate_mail");
      return db.finishResult ?? { data: args.p_id };
    },
  };
  const options = {
    db, id, userId: owner, config, cookie: sessionCookie(config, owner, password), now: () => 0,
    verify(...args) { verified.push(args); },
    render(...args) { rendered.push(args); return pdf; },
    transmit(args) { sent.push(args); return { accepted: [recipient] }; },
  };
  async function request(input, overrides) {
    const result = await handleMail({ ...options, input, ...overrides });
    for (const secret of [config.token, password, connect.password, options.cookie]) {
      assert.ok(!JSON.stringify(result).includes(secret));
    }
    return result;
  }
  async function prepare() {
    const result = await request(preview);
    assert.equal(result.code, 200);
    return { action: "send", confirmed: true, previewId: result.data.previewId };
  }
  function noSend() {
    assert.deepEqual(calls, []);
    assert.deepEqual(sent, []);
  }
  return { db, estimate, inquiry, link, rows, line, tables, reads, calls, sent, rendered,
    verified, request, prepare, noSend, options };
}

it("送信元と鍵が正しく設定され、Gmail が接続を許可した場合だけセッションを発行する", async () => {
  const env = { ESTIMATE_GMAIL_USER: config.sender, ESTIMATE_MAIL_KEY: config.token };
  assert.deepEqual(settings(env), config);
  assert.equal(settings({ ...env, ESTIMATE_GMAIL_USER: recipient }), null);
  assert.equal(settings({ ...env, ESTIMATE_MAIL_KEY: "short" }), null);
  const f = setup();
  assert.equal((await f.request(connect, { config: null })).code, 503);
  assert.equal((await f.request({ ...connect, password: "bad" })).code, 400);
  assert.deepEqual(f.verified, []);
  const denied = await f.request(connect, { verify() { throw new Error(password); } });
  assert.equal(denied.code, 422);
  assert.equal(denied.cookie, undefined);
  const result = await f.request(connect, { cookie: null });
  assert.deepEqual(f.verified, [[config.sender, password]]);
  assert.deepEqual(result.data, { connected: true });
  assert.equal(readSession(config, owner, result.cookie), password);
  assert.deepEqual(await f.request({ action: "disconnect" }),
    { code: 200, data: { connected: false }, cookie: "" });
  f.noSend();
});

it("接続情報は本人・送信元・鍵・期限に結びつき、改変や確認用IDとの入れ替えを拒む", async t => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const f = setup();
  const { cookie } = f.options;
  assert.equal(readSession(config, other, cookie), null);
  assert.equal(readSession({ ...config, sender: "other@gmail.com" }, owner, cookie), null);
  assert.equal(readSession({ ...config, token: "cd".repeat(32) }, owner, cookie), null);
  const send = await f.prepare();
  for (const bad of [null, tamper(cookie), send.previewId, sessionCookie(config, other, password)]) {
    for (const input of [preview, send]) assert.equal((await f.request(input, { cookie: bad })).code, 409);
  }
  now += SESSION_SECONDS * 1000;
  assert.equal(readSession(config, owner, cookie), null);
  assert.equal((await f.request(send)).code, 409);
  assert.equal(f.rendered.length, 1);
  f.noSend();
});

it("未ログイン・不正な見積IDでは照会も接続も確認も送信もしない", async () => {
  const f = setup();
  for (const input of [connect, preview, await f.prepare()]) {
    assert.equal((await f.request(input, { userId: null, db: null })).code, 401);
    for (const bad of ["invalid", [id], null]) {
      assert.equal((await f.request(input, { id: bad, db: null })).code, 404);
    }
  }
  assert.deepEqual(f.verified, []);
  assert.equal(f.rendered.length, 1);
  f.noSend();
});

it("確認後にログイン本人が変わると、他人の見積は不存在と同じ404で履歴も変更しない", async () => {
  const f = setup();
  const send = await f.prepare();
  const missing = await f.request(preview, { id: randomUUID() });
  assert.equal(missing.code, 404);
  for (const input of [connect, preview, send]) {
    const response = await f.request(input, { userId: other, cookie: sessionCookie(config, other, password) });
    assert.deepEqual(response, missing);
    assert.deepEqual(f.reads.at(-1), { name: "estimates", count: 0 });
  }
  assert.deepEqual(f.verified, []);
  assert.equal(f.rendered.length, 1);
  f.noSend();
});

it("見積・関連付け・相談が本人分で揃っていない場合は確認も送信も404", async () => {
  for (const change of [
    f => { f.estimate.user_id = other; }, f => { f.inquiry.owner_id = other; },
    f => { f.link.owner_id = other; }, f => { f.link.estimate_id = randomUUID(); },
    f => { f.link.request_key = randomUUID(); },
  ]) {
    const f = setup();
    const send = await f.prepare();
    change(f);
    for (const input of [preview, send]) assert.equal((await f.request(input)).code, 404);
    assert.equal(f.rendered.length, 1);
    f.noSend();
  }
});

it("履歴は本人かつ元の相談だけ。見積の再作成後も直近の履歴IDを引き継ぐ", async () => {
  const f = setup();
  const latest = history("accepted", { created_at: "2026-12-16" });
  f.rows.push(history("failed"), history("unknown", { request_key: randomUUID() }), latest);
  assert.equal(await deliveryHistory(null, null, key), null);
  assert.equal(await deliveryHistory(null, owner, "invalid"), null);
  assert.equal(await deliveryHistory(null, owner, [key]), null);
  assert.deepEqual(await deliveryHistory(f.db, other, key), []);
  const result = await deliveryHistory(f.db, owner, key);
  assert.deepEqual(result.map(row => row.id), [latest.id, f.rows[0].id]);
  const send = await f.prepare();
  assert.equal((await f.request(send)).data.status, "accepted");
  assert.equal(f.calls[0].args.p_mail.previous_id, latest.id);
});

it("他のタブで先に送信された場合も、確認時に再送と判別できる", async () => {
  const f = setup();
  assert.equal(Boolean((await f.request(preview)).data.resend), false);
  f.rows.push(history("accepted"));
  assert.equal((await f.request(preview)).data.resend, true);
  f.noSend();
});

it("送信中は再送を止め、途中で処理が止まった履歴は結果不明にする", async () => {
  for (const [age, status] of [[0, "sending"], [180000, "unknown"]]) {
    const f = setup();
    f.rows.push(history("sending", { created_at: new Date(Date.now() - age).toISOString() }));
    assert.equal((await deliveryHistory(f.db, owner, key))[0].status, status);
    assert.equal((await f.request(preview)).code, 409);
    f.noSend();
  }
});

it("確認後に見積番号や金額を失った場合、履歴・明細の照会に失敗した場合は送信しない", async () => {
  for (const field of ["estimate_no", "total_with_tax", "estimate_mail_history", "estimate_materials"]) {
    const f = setup();
    const send = await f.prepare();
    const query = f.db.from;
    if (field in f.estimate) f.estimate[field] = null;
    else f.db.from = name => {
      const result = query(name);
      if (name === field) result.error = { message: config.token };
      return result;
    };
    for (const input of [preview, send]) {
      assert.equal((await f.request(input)).code, field in f.estimate ? 422 : 503);
    }
    f.noSend();
  }
});

it("本人でも宛先・送信元・件名・本文・所有者などの差し替えや宛先追加はできない", async () => {
  const f = setup();
  const send = await f.prepare();
  for (const input of [preview, send]) {
    for (const field of ["sender", "recipient", "to", "cc", "bcc", "user_id", "owner_id", "pdfBase64"]) {
      assert.equal((await f.request({ ...input, [field]: "other@example.invalid" })).code, 400);
    }
  }
  for (const field of ["subject", "body"]) {
    assert.equal((await f.request({ ...send, [field]: "差し替え" })).code, 400);
  }
  for (const subject of [" ", "X\r\nBcc: other@example.invalid", "件".repeat(121)]) {
    assert.equal((await f.request({ ...preview, subject })).code, 422);
  }
  for (const email of ["", recipient + ",other@example.invalid", recipient + "\nCc: other@example.invalid"]) {
    f.inquiry.email = email;
    for (const input of [preview, send]) assert.equal((await f.request(input)).code, 422);
  }
  assert.equal(f.rendered.length, 1);
  f.noSend();
});

it("送信には毎回本人の明示的な確認と、改変されていない期限内の確認用IDが必要", async () => {
  const f = setup();
  const send = await f.prepare();
  assert.equal((await f.request({ action: "send", previewId: send.previewId })).code, 400);
  for (const confirmed of [false, "true", 1]) {
    assert.equal((await f.request({ ...send, confirmed })).code, 400);
  }
  for (const previewId of [null, f.options.cookie, tamper(send.previewId)]) {
    assert.equal((await f.request({ ...send, previewId })).code, 409);
  }
  assert.equal((await f.request(send, { now: () => 600_000 })).code, 409);
  // 明細を含む確認内容が同じでも、別人の確認用IDは使えない。
  f.estimate.user_id = f.line.user_id = other;
  f.link.owner_id = f.inquiry.owner_id = other;
  assert.equal((await f.request(send, { userId: other, cookie: sessionCookie(config, other, password) })).code, 409);
  f.noSend();
});

it("確認後に宛先・金額・明細・見積更新日時・履歴が変わったら再確認を求める", async () => {
  for (const change of [
    f => { f.inquiry.email = "changed@example.invalid"; }, f => { f.estimate.total_with_tax++; },
    f => { f.line.quantity++; }, f => { f.estimate.updated_at = "2026-12-17T02:03:04Z"; },
    f => { f.rows.push(history("accepted")); },
  ]) {
    const f = setup();
    const send = await f.prepare();
    change(f);
    assert.equal((await f.request(send)).code, 409);
    f.noSend();
  }
});

it("送信中・結果不明の履歴がある相談では、確認後でも再送できない", async () => {
  for (const status of ["sending", "unknown"]) {
    const f = setup();
    const send = await f.prepare();
    f.rows.push(history(status));
    for (const input of [preview, send]) assert.equal((await f.request(input)).code, 409);
    assert.equal(f.rendered.length, 1);
    f.noSend();
  }
});

it("下書きでも本人が確認したPDFのバイト列だけを元の宛先に送り、内容とハッシュを保存する", async () => {
  const f = setup();
  f.tables.estimate_materials.push({ ...f.line, user_id: other }, { ...f.line, estimate_id: randomUUID() });
  const { data } = await f.request(preview);
  f.noSend();
  assert.deepEqual(f.rendered, [[f.estimate, [material]]]);
  const filename = "見積書_E-01.pdf";
  const { subject, body } = preview;
  assert.deepEqual(data, { previewId: data.previewId, pdfBase64: pdf.toString("base64"), filename,
    subject, body, recipient, sender: config.sender, amount: 4400, estimateNo: "E-01" });
  const result = await f.request({ action: "send", confirmed: true, previewId: data.previewId });
  assert.equal(result.data.status, "accepted");
  assert.equal(f.rendered.length, 1);
  const mailId = f.calls[0].args.p_mail.id;
  assert.ok(mailId);
  assert.deepEqual(f.sent, [{ id: mailId, sender: config.sender, recipient, subject, body,
    password, filename, pdf: Buffer.from(data.pdfBase64, "base64") }]);
  assert.deepEqual(f.calls, [
    { name: "claim_estimate_mail", args: { p_token: config.token, p_mail: {
      id: mailId, request_key: key, recipient, sender: config.sender, estimate_id: id,
      estimate_no: "E-01", total_with_tax: 4400, estimate_updated_at: f.estimate.updated_at,
      materials: [material], previous_id: null, subject, body,
      pdf_sha256: createHash("sha256").update(pdf).digest("hex"),
    } } },
    { name: "finish_estimate_mail", args: { p_token: config.token, p_id: mailId, p_status: "accepted" } },
  ]);
});

it("PDF以外の内容や1MB超の添付は確認用IDを発行しない", async () => {
  const f = setup();
  for (const value of [Buffer.from("bad"), Buffer.concat([pdf, Buffer.alloc(1_000_000)])]) {
    const result = await f.request(preview, { render: () => value });
    assert.equal(result.code, 422);
    assert.equal(result.data.previewId, undefined);
  }
  f.noSend();
});

it("同じ確認用IDで同時に送信してもDBが確保を認めた1通だけを送る", async () => {
  const f = setup();
  const send = await f.prepare();
  const results = await Promise.all([f.request(send), f.request(send)]);
  assert.deepEqual(results.map(result => result.code).sort(), [200, 409]);
  assert.equal(f.sent.length, 1);
  assert.equal(f.calls.filter(call => call.name === "finish_estimate_mail").length, 1);
});

it("DBの確保失敗や応答IDの不一致では送信せず、DBの内部情報を返さない", async () => {
  for (const [code, expected] of [["P0002", 404], ["40001", 409], ["23505", 409], ["42501", 503], [null, 503]]) {
    const f = setup();
    f.db.claimResult = code ? { error: { code, message: config.token } } : { data: randomUUID() };
    assert.equal((await f.request(await f.prepare())).code, expected);
    assert.equal(f.calls.length, 1);
    assert.deepEqual(f.sent, []);
  }
});

it("拒否は失敗、通信断や宛先の不一致は結果不明として記録し、再試行や秘密の返却をしない", async () => {
  for (const [outcome, status] of [
    [{ code: "EAUTH" }, "failed"], [{ responseCode: 550 }, "failed"],
    [{ code: "ETIMEDOUT" }, "unknown"], [{ accepted: ["other@example.invalid"] }, "unknown"],
    [{ accepted: [] }, "unknown"],
  ]) {
    const f = setup();
    let attempts = 0;
    const result = await f.request(await f.prepare(), { transmit() {
      attempts++;
      if (outcome.accepted) return outcome;
      throw Object.assign(new Error(password), outcome);
    } });
    assert.equal(attempts, 1);
    assert.equal(result.data.status, status);
    assert.equal(f.calls[1].args.p_status, status);
  }
});

it("送信後に結果を保存できなければ受付済みとは表示せず再送もしない", async () => {
  const f = setup();
  f.db.finishResult = { error: { message: config.token } };
  const result = await f.request(await f.prepare());
  assert.equal(result.data.status, "unknown");
  assert.equal(f.sent.length, 1);
});
