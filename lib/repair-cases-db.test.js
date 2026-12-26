import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// 架空の認証・HP相談とインメモリ PostgreSQL だけを使う。アプリ・外部送信は起動しない。
const db = new PGlite({ extensions: { pgcrypto } });
const owner = randomUUID();
const other = randomUUID();
const inquiry = randomUUID();
const secret = randomUUID();
const next = new Date(Date.now() + 3600000).toISOString();
const intake = {
  channel: "phone", source: "referral", customer: "架空農園", machine: "耕運機",
  symptom: "取っ手が外れた", contact: "架空連絡先", handler: "担当甲",
  use_by: "明朝", reply_by: next, next_at: next,
};
const estimate = {
  customer_name: "架空農園", title: "取っ手の補修", estimate_date: "2026-12-26",
  labor_cost: 2000, unit_price: 2000, subtotal: 2000, tax_amount: 200, total_with_tax: 2200,
};
const presentation = { recipient: "架空農園", confirmed: true, amount: 2200 };
const denied = { code: "42501" };
const missing = { code: "P0002" };
const invalid = error => ["22023", "40001", "23514"].includes(error.code);

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(user) {
  await db.exec(user ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claim.sub',$1,false)", [user ?? ""]);
}

async function open(data = intake, token = randomUUID()) {
  const [{ id }] = await rows("select public.open_repair_case($1,$2) as id", [token, JSON.stringify(data)]);
  return id;
}

async function save(id, { row = estimate, materials = [], confirmed = true } = {}) {
  const [result] = await rows("select public.save_case_estimate($1,$2,$3,$4) as id",
    [id, JSON.stringify(row), JSON.stringify(materials), confirmed]);
  return result.id;
}

async function step(id, version, name, data = {}) {
  const [result] = await rows("select public.record_case_step($1,$2,$3,$4) as id",
    [id, version, name, JSON.stringify(data)]);
  return result.id;
}

async function byId(id) {
  const [record] = await rows("select * from public.repair_cases where id=$1", [id]);
  return record;
}

describe("電話・来店の修理受付（PostgreSQL）", () => {
  before(async () => {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to anon, authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create table auth.users (id uuid primary key);
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;

      create schema kenki_private;
      grant usage on schema kenki_private to anon, authenticated;
      create table public.repair_inquiries (request_key uuid primary key, owner_id uuid not null, email text not null);
      alter table public.repair_inquiries enable row level security;
      revoke all on public.repair_inquiries from public, anon, authenticated;
      grant select on public.repair_inquiries to authenticated;
      create policy assigned_operator_reads on public.repair_inquiries for select to authenticated
        using (owner_id = (select auth.uid()));
    `);
    await rows("insert into auth.users values ($1),($2)", [owner, other]);
    const path = new URL("../supabase/migrations/", import.meta.url);
    const base = (await readdir(path)).filter(name => /^00(0[1-9]|1[01])_.*\.sql$/.test(name)).sort();
    assert.equal(base.length, 11);
    for (const file of [...base, "20261226093055_repair_cases.sql"]) {
      await db.exec(await readFile(new URL(file, path), "utf8"));
    }
    await rows(`insert into kenki_private.estimate_mail_config
      values (true,encode(sha256(convert_to($1,'UTF8')),'hex'))`, [secret]);
  });
  after(() => db.close());

  beforeEach(async () => {
    await db.exec("reset role; truncate repair_cases, estimates, repair_inquiries cascade");
    await rows("insert into repair_inquiries values ($1,$2,'hp@example.test')", [inquiry, owner]);
    await login(owner);
  });

  it("電話と来店の公開APIは呼出元の権限で実行し、非公開の更新関数を匿名に許可しない", async () => {
    for (const name of ["open_repair_case","save_case_estimate","record_case_step"]) {
      const info = await rows(`
        select n.nspname, p.prosecdef, has_function_privilege('anon',p.oid,'EXECUTE') as anonymous,
          has_function_privilege('authenticated',p.oid,'EXECUTE') as logged_in
        from pg_proc p join pg_namespace n on p.pronamespace=n.oid
        where p.proname=$1 and n.nspname in ('public','kenki_private') order by n.nspname
      `, [name]);
      assert.deepEqual(info, [
        {nspname:"kenki_private",prosecdef:true,anonymous:false,logged_in:true},
        {nspname:"public",prosecdef:false,anonymous:false,logged_in:true},
      ]);
    }
  });

  it("匿名と本人情報を欠く接続では受付・見積・経過の全RPCを拒否し、原票は読めない", async () => {
    const id = await open();
    const original = await byId(id);
    await login(null);
    await assert.rejects(rows("select * from repair_cases"), denied);
    for (const signature of [
      "public.open_repair_case(uuid,jsonb)", "public.save_case_estimate(uuid,jsonb,jsonb,boolean)",
      "public.record_case_step(uuid,integer,text,jsonb)",
    ]) {
      const [{ allowed }] = await rows("select has_function_privilege($1,'execute') as allowed", [signature]);
      assert.equal(allowed, false);
    }
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await assert.rejects(open(), denied);
      await assert.rejects(save(id), denied);
      await assert.rejects(step(id, 0, "contacted", { next_at: next }), denied);
    }
    assert.deepEqual(await rows("select * from repair_cases"), []);
    await login(owner);
    assert.deepEqual(await rows("select * from repair_cases"), [original]);
    assert.deepEqual(await rows("select * from estimates"), []);
  });

  it("RLSが有効で、本人も他人も匿名も直接登録・原票変更・譲渡・付け替え・削除はできない", async () => {
    const id = await open();
    await save(id);
    const original = await byId(id);
    const [{ rls }] = await rows("select relrowsecurity as rls from pg_class where oid='public.repair_cases'::regclass");
    assert.equal(rls, true);
    for (const actor of [owner, other, null]) {
      await login(actor);
      for (const op of ["insert", "update", "delete", "truncate"]) {
        const [{ allowed }] = await rows("select has_table_privilege('public.repair_cases',$1) as allowed", [op]);
        assert.equal(allowed, false);
      }
      for (const sql of [
        "insert into repair_cases default values", "update repair_cases set symptom='変更'",
        "update repair_cases set owner_id=gen_random_uuid()", "update repair_cases set estimate_id=null",
        "update repair_cases set events='[]'", "delete from repair_cases",
      ]) await assert.rejects(rows(sql), denied);
    }
    await login(owner);
    assert.deepEqual(await byId(id), original);
  });

  it("担当者名が同じでも本人以外の受付は一覧・詳細・月別集計から外れ、更新は不存在と同じ拒否", async () => {
    const id = await open();
    const original = await byId(id);
    await login(other);
    const mine = await open({ ...intake, channel: "visit" });
    assert.deepEqual(await rows("select id,owner_id,channel from repair_cases"),
      [{ id: mine, owner_id: other, channel: "visit" }]);
    assert.deepEqual(await rows(`select count(*)::int as n from repair_cases
      group by date_trunc('month',received_at at time zone 'Asia/Tokyo')`), [{ n: 1 }]);
    assert.equal(await byId(id), undefined);
    for (const target of [id, randomUUID()]) {
      await assert.rejects(save(target), missing);
      await assert.rejects(step(target, 0, "contacted", { next_at: next }), missing);
      await assert.rejects(step(target, 0, "declined", { note: "対応不可" }), missing);
    }
    assert.deepEqual(await rows("select * from estimates"), []);
    await login(owner);
    assert.deepEqual(await rows("select * from repair_cases"), [original]);
  });

  it("他人の見積を開けず、提示・受注・削除や保存の再試行もできない", async () => {
    const id = await open();
    const estimateId = await save(id);
    const original = await byId(id);
    await login(other);
    assert.equal(await byId(id), undefined);
    assert.deepEqual(await rows("select * from estimates where id=$1", [estimateId]), []);
    assert.deepEqual(await rows("delete from estimates where id=$1 returning id", [estimateId]), []);
    await assert.rejects(save(id), missing);
    await assert.rejects(step(id, original.version, "presented", presentation), missing);
    await login(owner);
    assert.deepEqual(await byId(id), original);
    await step(id, original.version, "presented", presentation);
    const presented = await byId(id);
    await login(other);
    await assert.rejects(step(id, presented.version, "won"), missing);
    await login(owner);
    assert.deepEqual(await byId(id), presented);
    assert.deepEqual(await rows("select id from estimates"), [{ id: estimateId }]);
  });

  it("受付では代理登録・履歴や番号の指定・HP相談の持ち込みを認めない", async () => {
    for (const extra of [
      { id: randomUUID() }, { owner_id: other }, { user_id: other }, { state: "won" },
      { events: [] }, { estimate_id: randomUUID() }, { request_key: inquiry }, { case_no: "任意" },
      { received_at: next }, { channel: "hp" }, { next_at: "infinity" },
    ]) await assert.rejects(open({ ...intake, ...extra }), invalid);
    await assert.rejects(open(intake, null), invalid);
    assert.deepEqual(await rows("select * from repair_cases"), []);
  });

  it("同一担当者の受付の再送は元の1件に戻り、別の担当者が同じキーを使っても混ざらない", async () => {
    const token = randomUUID();
    const id = await open(intake, token);
    const original = await byId(id);
    assert.equal(original.owner_id, owner);
    assert.equal(original.state, "open");
    assert.equal(original.version, 0);
    assert.deepEqual(original.events, []);
    assert.ok(original.received_at && original.case_no);
    assert.equal(await open({ ...intake, customer: "差し替え" }, token), id);
    assert.deepEqual(await rows("select * from repair_cases"), [original]);
    await login(other);
    const second = await open(intake, token);
    assert.notEqual(second, id);
    assert.deepEqual(await rows("select owner_id from repair_cases"), [{ owner_id: other }]);
    await login(owner);
    assert.deepEqual(await rows("select * from repair_cases"), [original]);
  });

  it("金額の未確認・見積の付け替え・所有者指定を拒否し、明細エラーでも本体や関連を残さない", async () => {
    const id = await open();
    const original = await byId(id);
    for (const confirmed of [null, false]) await assert.rejects(save(id, { confirmed }), invalid);
    for (const change of [
      { id: randomUUID() }, { estimate_id: randomUUID() }, { user_id: other }, { owner_id: other },
      { request_key: inquiry }, { status: "won" }, { labor_cost: 0 }, { total_with_tax: 0 },
    ]) await assert.rejects(save(id, { row: { ...estimate, ...change } }), invalid);
    await assert.rejects(save(id, { materials: [{ name: "部品", quantity: -1 }] }), { code: "23514" });
    assert.deepEqual(await byId(id), original);
    assert.deepEqual(await rows("select * from estimates"), []);
    assert.deepEqual(await rows("select * from estimate_materials"), []);
  });

  it("本人の新規見積1件だけを関連付け、同じ受付の再保存で本体・材料や版が変わらない", async () => {
    const id = await open();
    const material = { name: "部品", quantity: 1, user_id: other, estimate_id: randomUUID() };
    const estimateId = await save(id, { materials: [material] });
    const draft = await byId(id);
    assert.equal(draft.state, "draft");
    assert.equal(draft.estimate_id, estimateId);
    assert.equal(draft.version, 1);
    assert.equal(await save(id, { row: { ...estimate, title: "別の案件" } }), estimateId);
    assert.deepEqual(await byId(id), draft);
    assert.deepEqual(await rows("select id,user_id,title,estimate_no,status from estimates"),
      [{ id: estimateId, user_id: owner, title: estimate.title, estimate_no: draft.estimate_no, status: "draft" }]);
    assert.deepEqual(await rows("select estimate_id,user_id,name from estimate_materials"),
      [{ estimate_id: estimateId, user_id: owner, name: material.name }]);
    const second = await open();
    await assert.rejects(save(second, { row: { ...estimate, id: estimateId } }), invalid);
    assert.notEqual(await save(second), estimateId);
    // 管理側で誤った関連を作ってもDB制約で重複を防げる。
    await db.exec("reset role");
    await assert.rejects(rows("update repair_cases set estimate_id=$1 where id=$2", [estimateId, second]),
      { code: "23505" });
  });

  it("保存先が別担当者になる異常時は関連も見積もロールバックする", async () => {
    const id = await open();
    const original = await byId(id);
    await db.exec(`
      reset role;
      create function change_owner() returns trigger language plpgsql as $$
        begin new.user_id := '${other}'; return new; end
      $$;
      create trigger change_owner before insert on estimates for each row execute function change_owner();
    `);
    try {
      await login(owner);
      await assert.rejects(save(id), missing);
      await db.exec("reset role");
      assert.deepEqual(await rows("select * from estimates"), []);
      assert.deepEqual(await byId(id), original);
    } finally {
      await db.exec("reset role; drop function change_owner() cascade");
    }
  });

  it("受付の書き換え・不正遷移・次回なしの不通を拒否し、同じ版からの折り返しは1回だけ反映", async () => {
    const id = await open();
    const original = await byId(id);
    for (const change of [{ owner_id: other }, { state: "won" }, { customer: "変更" }, { estimate_id: inquiry }]) {
      await assert.rejects(step(id, 0, "contacted", change), invalid);
    }
    for (const action of ["presented", "won", "lost", "done", "send"]) {
      await assert.rejects(step(id, 0, action, presentation), { code: "P0001" });
    }
    await assert.rejects(step(id, 0, "missed"), invalid);
    await assert.rejects(step(id, 0, "missed", { next_at: "infinity" }), invalid);
    await assert.rejects(step(id, null, "contacted"), { code: "P0001" });
    assert.deepEqual(await byId(id), original);

    // PGlite は単一接続。二画面が同じ版を読んだ後の競合を再現する。
    const later = new Date(Date.now() + 7200000).toISOString();
    assert.equal(await step(id, 0, "missed", { next_at: later }), id);
    const updated = await byId(id);
    assert.equal(updated.version, 1);
    assert.equal(updated.next_at.toISOString(), later);
    assert.deepEqual(updated.promised_at, original.promised_at);
    await assert.rejects(step(id, 0, "contacted"), { code: "P0001" });
    assert.deepEqual(await byId(id), updated);
    await step(id, 1, "contacted", { note: "折り返し済み" });
    const reached = await byId(id);
    assert.equal(reached.version, 2);
    assert.deepEqual(reached.events.map(event => event.step), ["missed", "contacted"]);
    assert.equal(reached.next_at, null);
  });

  it("確認済みの宛先と現在の税込額が揃うまで提示・受注できず、見積だけでの状態変更も不可", async () => {
    const id = await open();
    const estimateId = await save(id);
    const draft = await byId(id);
    for (const change of [
      { recipient: " " }, { recipient: undefined }, { recipient: "あ".repeat(101) }, { amount: undefined },
      { amount: 2201 }, { confirmed: "true" }, { confirmed: false }, { confirmed: undefined },
    ]) await assert.rejects(step(id, 1, "presented", { ...presentation, ...change }), invalid);
    await assert.rejects(step(id, 1, "won"), { code: "P0001" });
    await assert.rejects(rows("update estimates set status='won' where id=$1", [estimateId]), { code: "P0001" });
    await assert.rejects(rows("select public.save_estimate($1,$2,'[]')",
      [estimateId, JSON.stringify({ ...estimate, status: "presented" })]), { code: "P0001" });
    assert.deepEqual(await byId(id), draft);
    assert.deepEqual(await rows("select status from estimates"), [{ status: "draft" }]);

    await step(id, 1, "presented", presentation);
    const presented = await byId(id);
    assert.equal(presented.state, "presented");
    assert.equal(presented.presented_amount, 2200);
    assert.ok(presented.presented_at);
    assert.equal(presented.events[0].recipient, presentation.recipient);
    const edited = { ...estimate, status: "presented", labor_cost: 3000, subtotal: 3000, tax_amount: 300, total_with_tax: 3300 };
    await rows("select public.save_estimate($1,$2,'[]')", [estimateId, JSON.stringify(edited)]);
    await assert.rejects(step(id, 2, "won"), { code: "P0001" });
    await assert.rejects(step(id, 2, "presented", presentation), invalid);
    assert.deepEqual(await byId(id), presented);
    await step(id, 2, "presented", { ...presentation, amount: 3300 });
    const revised = await byId(id);
    assert.deepEqual(revised.presented_at, presented.presented_at);
    assert.deepEqual(revised.events.map(event => event.amount), [2200, 3300]);
    await step(id, 3, "won");
    assert.deepEqual(await rows("select status from estimates"), [{ status: "won" }]);
    await assert.rejects(step(id, 4, "lost"), { code: "P0001" });
    await step(id, 4, "done");
    assert.deepEqual(await rows("select status from estimates"), [{ status: "done" }]);
    const done = await byId(id);
    assert.equal(done.state, "done");
    assert.ok(done.decided_at);
    assert.deepEqual(done.events.map(event => event.step), ["presented", "presented", "won", "done"]);
    await assert.rejects(step(id, 5, "done"), { code: "P0001" });
    assert.deepEqual(await rows("delete from estimates where id=$1 returning id", [estimateId]), [{ id: estimateId }]);
    assert.deepEqual(await byId(id), { ...done, estimate_id: null });
    await assert.rejects(save(id), { code: "P0001" });
    assert.deepEqual(await rows("select * from estimates"), []);
  });

  it("見積と受付の担当者が異なる場合は双方に受付を隠し、見積再利用・折り返しを拒否", async () => {
    const id = await open();
    await save(id);
    // 通常の操作では作れない既存の不整合を、テストDB管理者でのみ作る。
    await db.exec("reset role");
    await rows("update repair_cases set owner_id=$1 where id=$2", [other, id]);
    const original = await byId(id);
    for (const actor of [owner, other]) {
      await login(actor);
      assert.equal(await byId(id), undefined);
      await assert.rejects(save(id), missing);
      await assert.rejects(step(id, original.version, "contacted"), missing);
    }
    await db.exec("reset role");
    assert.deepEqual(await byId(id), original);
  });

  for (const [state, action] of [
    ["open", "declined"], ["draft", "declined"], ["presented", "declined"], ["presented", "lost"],
  ]) {
    it(`${state} からの ${action} は一度だけ。結果と提示履歴を残し、再開や受注への変更を拒否`, async () => {
      const id = await open();
      if (state !== "open") await save(id);
      if (state === "presented") await step(id, 1, "presented", presentation);
      const before = await byId(id);
      await step(id, before.version, action, { note: "見送り" });
      const result = await byId(id);
      assert.equal(result.state, action);
      assert.ok(result.decided_at);
      assert.equal(result.next_at, null);
      assert.deepEqual(result.presented_at, before.presented_at);
      assert.equal(result.events.at(-1).step, action);
      for (const name of [action, "won", "contacted", "done"]) {
        await assert.rejects(step(id, result.version, name), { code: "P0001" });
      }
      if (state !== "open") {
        assert.deepEqual(await rows("select status from estimates"), [{ status: "lost" }]);
        await rows("delete from estimates where id=$1", [result.estimate_id]);
      }
      await assert.rejects(save(id), { code: "P0001" });
      assert.deepEqual(await byId(id), { ...result, estimate_id: null });
    });
  }

  it("見積側の閲覧範囲が広がっても、別担当の見積に紐づいた受付は返さない", async () => {
    const id = await open();
    const estimateId = await save(id);
    await db.exec("reset role");
    await rows("update repair_cases set owner_id=$1 where id=$2", [other, id]);
    // このテストの間だけ見積側のRLSに依存できない状況を作る。
    await db.exec("create policy test_read on estimates for select to authenticated using (true)");
    try {
      await login(other);
      assert.deepEqual(await rows("select id from estimates"), [{ id: estimateId }]);
      assert.equal(await byId(id), undefined);
    } finally {
      await db.exec("reset role; drop policy test_read on estimates");
    }
  });

  it("見積の状態を守る内部関数には実行権限を与えず、見積側からのID変更・譲渡も止める", async () => {
    const id = await open();
    const estimateId = await save(id);
    for (const actor of [null, owner]) {
      await login(actor);
      const [{ allowed }] = await rows(
        "select has_function_privilege('kenki_private.check_case_status()','execute') as allowed");
      assert.equal(allowed, false);
    }
    await assert.rejects(rows("update estimates set id=gen_random_uuid() where id=$1", [estimateId]),
      { code: "P0001" });
    await assert.rejects(rows("update estimates set user_id=$1 where id=$2", [other, estimateId]),
      { code: "P0001" });
    assert.deepEqual(await rows("select id,user_id from estimates"), [{ id: estimateId, user_id: owner }]);
    assert.equal((await byId(id)).estimate_id, estimateId);
  });

  it("見積削除後は古い画面の受注・完了・折り返しを拒否し、提示額と履歴を保持する", async () => {
    const [rights] = await rows("select has_function_privilege('authenticated', 'kenki_private.invalidate_case_view()', 'execute') as can_call");
    assert.equal(rights.can_call, false);
    for (const state of ["draft","presented","won"]) {
      const id = await open();
      const estimateId = await save(id);
      if (state !== "draft") await step(id, 1, "presented", presentation);
      if (state === "won") await step(id, 2, "won");
      const before = await byId(id);
      await rows("delete from estimates where id=$1", [estimateId]);
      const action = {draft:"contacted", presented:"won", won:"done"}[state];
      await assert.rejects(step(id, before.version, action), { code: "P0001" });
      assert.deepEqual(await byId(id), { ...before, estimate_id: null, version: before.version + 1 });
    }
  });

  it("見積を削除して受付状態に不整合が生じても、発行済みの受付に2通目を作らない", async () => {
    const id = await open();
    const estimateId = await save(id);
    await rows("delete from estimates where id=$1", [estimateId]);
    await db.exec("reset role");
    await rows("update repair_cases set state='open' where id=$1", [id]);
    await login(owner);
    const original = await byId(id);
    assert.ok(original.issued_at);
    await assert.rejects(save(id), { code: "P0001" });
    assert.deepEqual(await rows("select * from estimates"), []);
    assert.deepEqual(await byId(id), original);
  });

  it("無限の回答期限と長すぎるメモを拒否し、編集で0円になった見積は提示しない", async () => {
    await assert.rejects(open({ ...intake, reply_by: "infinity" }), invalid);
    const id = await open();
    await assert.rejects(step(id, 0, "contacted", { note: "あ".repeat(501) }), invalid);
    const estimateId = await save(id);
    await rows("update estimates set total_with_tax=0 where id=$1", [estimateId]);
    const draft = await byId(id);
    await assert.rejects(step(id, draft.version, "presented", { ...presentation, amount: 0 }), invalid);
    assert.deepEqual(await byId(id), draft);
  });

  it("HP相談の見積・原票・送信経路を分離し、電話受付の見積をHP向け送信記録に使わせない", async () => {
    const id = await open();
    const estimateId = await save(id);
    assert.deepEqual(await rows("select * from repair_estimate_links"), []);
    const fromHP = request => rows("select public.save_inquiry_estimate($1,$2,'[]',true) as id",
      [request, JSON.stringify(estimate)]);
    await assert.rejects(fromHP(id), missing);
    await assert.rejects(save(inquiry), missing);
    const [{ id: hpEstimate }] = await fromHP(inquiry);
    assert.notEqual(hpEstimate, estimateId);
    assert.deepEqual(await fromHP(inquiry), [{ id: hpEstimate }]);
    assert.deepEqual(await rows("select request_key,estimate_id from repair_estimate_links"),
      [{ request_key: inquiry, estimate_id: hpEstimate }]);
    for (const key of [id, inquiry]) {
      await assert.rejects(rows("select public.claim_estimate_mail($1,$2)",
        [secret, JSON.stringify({ request_key: key, estimate_id: estimateId })]), missing);
    }
    assert.deepEqual(await rows("select * from estimate_mail_history"), []);
    await assert.rejects(rows("update repair_inquiries set email='other@example.test'"), denied);
    await login(other);
    assert.deepEqual(await rows("select * from repair_inquiries"), []);
    await assert.rejects(fromHP(inquiry), missing);
    await login(owner);
    await rows("delete from estimates where id=$1", [hpEstimate]);
    assert.notEqual((await fromHP(inquiry))[0].id, hpEstimate);
    assert.equal((await byId(id)).estimate_id, estimateId);
  });
});
