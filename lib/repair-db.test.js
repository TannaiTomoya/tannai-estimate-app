import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { formatCustomerAddress } from "./company.js";

// インメモリの PostgreSQL のみ。認可と保存はアプリの SQL をそのまま使う。
const db = new PGlite({ extensions: { pgcrypto } });
const owner = randomUUID();
const other = randomUUID();
const key = randomUUID();
const otherKey = randomUUID();
const quote = { kind: "weld", minutes: "10", basis: "standard", low: 2200, high: 2200 };
const estimate = {
  customer_name: "テスト農園", title: "農機具の溶接補修", estimate_date: "2026-12-01",
  pricing_mode: "short", short_work_option_id: 10, labor_cost: 2000, unit_price: 2000,
  subtotal: 2000, tax_amount: 200, total_with_tax: 2200,
};

// 別リポジトリで管理する会社サイトの受付表・権限と、Supabase の認証を再現。
const site = `
  create schema kenki_private;
  grant usage on schema kenki_private to anon, authenticated;
  create table public.repair_inquiries (
    request_key uuid primary key, owner_id uuid not null, received_at timestamptz default now(),
    name text not null, company text not null, email text not null, message text not null,
    quote jsonb, consent boolean not null check(consent)
  );
  alter table public.repair_inquiries enable row level security;
  revoke all on public.repair_inquiries from public, anon, authenticated;
  grant select on public.repair_inquiries to authenticated;
  create policy assigned_operator_reads on public.repair_inquiries for select to authenticated
    using (owner_id = (select auth.uid()));
`;

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(id) {
  await db.exec(id ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ""]);
}

async function save({ request = key, row = estimate, materials = [], confirmed = true } = {}) {
  const [result] = await rows("select public.save_inquiry_estimate($1,$2,$3,$4) as id",
    [request, JSON.stringify(row), JSON.stringify(materials), confirmed]);
  return result.id;
}

describe("修理相談からの見積書作成（PostgreSQL）", () => {
  before(async () => {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to anon, authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table auth.users (id uuid primary key);
      alter default privileges in schema public grant all on tables to anon, authenticated;
      alter default privileges in schema public grant execute on functions to anon, authenticated;
    `);
    await rows("insert into auth.users values ($1),($2)", [owner, other]);
    const migrations = new URL("../supabase/migrations/", import.meta.url);
    for (const file of (await readdir(migrations)).filter(f => /^000[1-9]_.*\.sql$/.test(f)).sort()) {
      if (file.startsWith("0009_")) await db.exec(site);
      await db.exec(await readFile(new URL(file, migrations), "utf8"));
    }
    // 旧RPCと新RPCに同じ入力を渡し、移行の前後で宛名が変わらないことを確認。
    await login(owner);
    for (const suffix of ["様", "御中"]) {
      const address = formatCustomerAddress("テスト", suffix);
      await rows("select public.save_estimate(null,$1,$2)", [
        JSON.stringify({ ...estimate, customer_name: address, customer_honorific: suffix }), "[]",
      ]);
    }
    const addresses = async () => (await rows("select * from estimates order by estimate_no"))
      .map(row => formatCustomerAddress(row.customer_name, row.customer_honorific));
    assert.deepEqual(await addresses(), ["テスト 様", "テスト 御中"]);
    await db.exec("reset role");
    await db.exec(await readFile(new URL("0011_customer_honorific.sql", migrations), "utf8"));
    await login(owner);
    assert.deepEqual(await addresses(), ["テスト 様", "テスト 御中"]);
  });
  after(() => db.close());

  beforeEach(async () => {
    await db.exec("reset role; truncate public.estimates, public.repair_inquiries cascade");
    await rows(`insert into public.repair_inquiries
        (request_key, owner_id, name, company, email, message, quote, consent) values
        ($1,$2,'甲','','a@example.test','溶接の相談',$5,true),
        ($3,$4,'乙','','b@example.test','別の相談',null,true)`,
      [key, owner, otherKey, other, JSON.stringify(quote)]);
    await login(owner);
  });

  it("未ログインは相談も関連表も読めず、公開・内部どちらの保存処理も実行できない", async () => {
    await login(null);
    for (const func of ["public.save_inquiry_estimate", "kenki_private.create_inquiry_estimate"]) {
      const [{ allowed }] = await rows("select has_function_privilege($1,'execute') as allowed",
        [func + "(uuid,jsonb,jsonb,boolean)"]);
      assert.equal(allowed, false);
    }
    for (const table of ["repair_inquiries", "repair_estimate_links"]) {
      await assert.rejects(rows(`select * from public.${table}`), { code: "42501" });
    }
    await assert.rejects(save(), { code: "42501" });
    await assert.rejects(rows("select kenki_private.create_inquiry_estimate($1,$2,$3,true)",
      [key, JSON.stringify(estimate), "[]"]), { code: "42501" });
    await db.exec("set role authenticated");
    await assert.rejects(save(), { code: "42501" });
  });

  it("担当者変更後は他人の相談・概算・関連・見積が見えず、保存も削除もできない", async () => {
    assert.deepEqual(await rows("select request_key, quote from repair_inquiries"), [{ request_key: key, quote }]);
    const id = await save();
    await login(other);
    assert.deepEqual(await rows("select request_key from repair_inquiries"), [{ request_key: otherKey }]);
    assert.deepEqual(await rows("select * from repair_estimate_links"), []);
    assert.deepEqual(await rows("select * from estimates where id=$1", [id]), []);
    await assert.rejects(save(), { code: "P0002" });
    await assert.rejects(save({ request: randomUUID() }), { code: "P0002" });
    assert.deepEqual(await rows("delete from estimates where id=$1 returning id", [id]), []);
    await login(owner);
    assert.deepEqual(await rows("select estimate_id from repair_estimate_links"), [{ estimate_id: id }]);
    assert.deepEqual(await rows("select id from estimates"), [{ id }]);
  });

  it("他人の未処理の相談からは作成できず、本人でも未確認・工賃ゼロは保存できない", async () => {
    await assert.rejects(save({ request: otherKey }), { code: "P0002" });
    for (const confirmed of [false, null]) {
      await assert.rejects(save({ confirmed }), { code: "22023" });
    }
    for (const field of ["labor_cost", "total_with_tax"]) {
      await assert.rejects(save({ row: { ...estimate, [field]: 0 } }), { code: "22023" });
    }
    assert.deepEqual(await rows("select * from estimates"), []);
    assert.deepEqual(await rows("select * from repair_estimate_links"), []);
  });

  it("本人の新規見積だけを関連付け、二重送信でも本体も材料も重複・上書きしない", async () => {
    const forcedId = randomUUID();
    const id = await save({
      row: { ...estimate, id: forcedId, user_id: other, owner_id: other },
      materials: [{ name: "部材", user_id: other, estimate_id: forcedId }],
    });
    assert.notEqual(id, forcedId);
    assert.equal(await save({ row: { ...estimate, title: "別の案件" } }), id);
    assert.deepEqual(await rows("select request_key, owner_id, estimate_id from repair_estimate_links"),
      [{ request_key: key, owner_id: owner, estimate_id: id }]);
    assert.deepEqual(await rows("select id, user_id, title, total_with_tax from estimates"),
      [{ id, user_id: owner, title: estimate.title, total_with_tax: 2200 }]);
    assert.deepEqual(await rows("select estimate_id, user_id, name from estimate_materials"),
      [{ estimate_id: id, user_id: owner, name: "部材" }]);
  });

  it("宛名は様または御中で保存し、他人は変更できない", async () => {
    const id = await save({ row: { ...estimate, customer_name: "山田 様", customer_honorific: "様" } });
    assert.deepEqual(await rows("select customer_name,customer_honorific from estimates where id=$1", [id]),
      [{ customer_name: "山田", customer_honorific: "様" }]);
    await rows("select public.save_estimate($1,$2,$3)",
      [id, JSON.stringify({ ...estimate, customer_honorific: "御中" }), "[]"]);
    assert.deepEqual(await rows("select customer_honorific from estimates where id=$1", [id]),
      [{ customer_honorific: "御中" }]);
    await login(other);
    assert.deepEqual(await rows(
      "update estimates set customer_honorific='様' where id=$1 returning id", [id]), []);
    await login(owner);
    assert.deepEqual(await rows("select customer_honorific from estimates where id=$1", [id]),
      [{ customer_honorific: "御中" }]);
  });

  it("同じ担当者の別の相談には別の1通を作り、編集後も元の見積を開ける", async () => {
    await db.exec("reset role");
    await rows("update repair_inquiries set owner_id=$1 where request_key=$2", [owner, otherKey]);
    await login(owner);
    const first = await save();
    const second = await save({ request: otherKey, row: { ...estimate, title: "別案件" } });
    assert.notEqual(first, second);
    await rows("select public.save_estimate($1,$2,$3)",
      [first, JSON.stringify({ ...estimate, title: "編集後" }), "[]"]);
    assert.equal(await save(), first);
    assert.deepEqual(await rows("select id,title from estimates order by estimate_no"),
      [{ id: first, title: "編集後" }, { id: second, title: "別案件" }]);
  });

  it("本人も相談の変更・削除や関連表への直接の追加・付け替え・削除はできない", async () => {
    await save();
    for (const role of ["anon", "authenticated"]) {
      for (const op of ["insert", "update", "delete", "truncate"]) {
        const [{ allowed }] = await rows(
          "select has_table_privilege($1, 'public.repair_estimate_links', $2) as allowed", [role, op]);
        assert.equal(allowed, false);
      }
    }
    for (const sql of [
      "update repair_inquiries set message='変更'",
      "delete from repair_inquiries",
      "insert into repair_estimate_links select * from repair_estimate_links",
      "update repair_estimate_links set owner_id=gen_random_uuid()",
      "delete from repair_estimate_links",
    ]) {
      await assert.rejects(rows(sql), { code: "42501" });
    }
  });

  it("材料明細の失敗では見積本体も関連も残らず、再度作成できる", async () => {
    await assert.rejects(save({ materials: [{ name: "部材", quantity: -1 }] }), { code: "23514" });
    assert.deepEqual(await rows("select * from estimates"), []);
    assert.deepEqual(await rows("select * from repair_estimate_links"), []);
    assert.ok(await save());
  });

  it("所有者が見積を削除しても元の相談と概算は残り、新しい1通を作成できる", async () => {
    const id = await save();
    assert.deepEqual(await rows("delete from estimates where id=$1 returning id", [id]), [{ id }]);
    assert.deepEqual(await rows("select * from repair_estimate_links"), []);
    assert.deepEqual(await rows("select request_key, quote from repair_inquiries"), [{ request_key: key, quote }]);
    assert.notEqual(await save(), id);
  });

  it("相談と関連の担当者が不一致のとき、別担当者の見積IDを返さない", async () => {
    // 管理用セットアップでのみ作れる不整合を再現する。
    await login(other);
    await save({ request: otherKey });
    await db.exec("reset role");
    await rows("update repair_estimate_links set request_key=$1 where request_key=$2", [key, otherKey]);
    await login(owner);
    await assert.rejects(save());
    assert.deepEqual(await rows("select * from estimates"), []);
  });

  for (const [label, change] of [
    ["見積", "update estimates set user_id=$1"],
    ["関連", "update repair_estimate_links set owner_id=$1"],
    ["相談", "update repair_inquiries set owner_id=$1"],
  ]) {
    it(`${label}だけが別担当者の場合、双方とも関連を参照・再利用できない`, async () => {
      const id = await save();
      await db.exec("reset role");
      await rows(change, [other]);
      for (const actor of [owner, other]) {
        await login(actor);
        assert.deepEqual(await rows("select * from repair_estimate_links"), []);
        await assert.rejects(save(), { code: "P0002" });
      }
      await db.exec("reset role");
      assert.deepEqual(await rows("select id from estimates"), [{ id }]);
      assert.deepEqual(await rows("select estimate_id from repair_estimate_links"), [{ estimate_id: id }]);
    });
  }

  for (const [label, table, insert] of [
    ["材料", "estimate_materials", `insert into estimate_materials
      (user_id, estimate_id, name, unit_purchase_price, quantity, line_total)
      values (auth.uid(), $1, '材料', 100, 1, 100)`],
    ["実績", "estimate_results", `insert into estimate_results
      (user_id, estimate_id, actual_worker_count, actual_days, actual_order_amount, completed_on)
      values (auth.uid(), $1, 1, 1, 2200, '2026-12-02')`],
  ]) {
    it(`${label}は自分の見積だけに登録・変更でき、別担当者の見積に付け替えられない`, async () => {
      const id = await save();
      await login(other);
      const foreign = await save({ request: otherKey });
      await login(owner);
      await assert.rejects(rows(insert, [foreign]), { code: "42501" });
      await rows(insert, [id]);
      const change = `update ${table} set estimate_id=$1 returning estimate_id`;
      assert.deepEqual(await rows(change, [id]), [{ estimate_id: id }]);
      await assert.rejects(rows(change, [foreign]), { code: "42501" });
      assert.deepEqual(await rows(`select estimate_id from ${table}`), [{ estimate_id: id }]);
      assert.deepEqual(await rows(`delete from ${table} returning estimate_id`), [{ estimate_id: id }]);
    });

    it(`${label}の所有者でも親見積が別担当者なら参照・変更・削除できない`, async () => {
      const id = await save();
      await rows(insert, [id]);
      // 親と子の所有者不一致を再現。親の参照権限が広がっても子の所有判定を維持する。
      await db.exec("reset role");
      await rows("update estimates set user_id=$1", [other]);
      await db.exec("create policy test_read on estimates for select to authenticated using (true)");
      try {
        await login(owner);
        assert.deepEqual(await rows(`select * from ${table}`), []);
        assert.deepEqual(await rows(`update ${table} set user_id=auth.uid() returning id`), []);
        assert.deepEqual(await rows(`delete from ${table} returning id`), []);
        await db.exec("reset role");
        assert.deepEqual(await rows(`select estimate_id from ${table}`), [{ estimate_id: id }]);
      } finally {
        await db.exec("reset role; drop policy test_read on estimates");
      }
    });
  }

  it("保存先の見積所有者が異なれば関連付けを中止し、全体を取り消す", async () => {
    // 既存の保存処理から別人の見積が返る異常系を、テスト専用トリガーで再現。
    await db.exec(`
      reset role;
      create function change_owner() returns trigger language plpgsql as $$
        begin new.user_id := '${other}'; return new; end
      $$;
      create trigger change_owner before insert on estimates for each row execute function change_owner();
    `);
    try {
      await login(owner);
      await assert.rejects(save(), { code: "P0002" });
      await db.exec("reset role");
      assert.deepEqual(await rows("select * from estimates"), []);
      assert.deepEqual(await rows("select * from repair_estimate_links"), []);
    } finally {
      await db.exec("reset role; drop function change_owner() cascade");
    }
  });
});
