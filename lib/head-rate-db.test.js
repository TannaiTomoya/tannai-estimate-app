import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { INTERNAL_ADMIN_EMAIL } from "./admin-auth.js";

const db = new PGlite();
const admin = randomUUID(), other = randomUUID();
const claims = { sub: admin, email: INTERNAL_ADMIN_EMAIL, is_anonymous: false };
const denied = { code: "42501" };
const rows = async (sql, args) => (await db.query(sql, args)).rows;
const read = () => rows("select id, price, revision from public.head_public_rate");
const change = (price, revision) => rows(
  "update public.head_public_rate set price = $1 where id = true and revision = $2 returning price, revision",
  [price, revision],
);
const all = () => rows("select to_jsonb(r) as config from public.head_public_rate r").then(([r]) => r.config);
const publish = (v, revision) => rows(
  `update public.head_public_rate
      set price = $1, markup = $2, workers = $3, days = $4, labor = $5, misc = $6
    where id = true and revision = $7 returning revision`,
  [v.price, v.markup, v.workers, v.days, v.labor, v.misc, revision],
);
const settings = { price: 420, markup: 1.15, workers: 3, days: 2.5, labor: 48000, misc: 12000 };
const defaults = { price: null, markup: null, workers: null, days: null, labor: null, misc: null };

async function login(jwt) {
  await db.exec(jwt ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(jwt || {})]);
}

describe("改良ヘッドの公開試算条件 (PostgreSQL)", () => {
  before(async () => {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to anon, authenticated;
      create function auth.jwt() returns jsonb language sql stable as $$
        select current_setting('request.jwt.claims', true)::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select (auth.jwt() ->> 'sub')::uuid
      $$;
      create table auth.users (
        id uuid primary key, email text, email_confirmed_at timestamptz default now(),
        is_anonymous boolean default false, deleted_at timestamptz, banned_until timestamptz
      );
      alter default privileges in schema public grant all on tables to anon, authenticated;
    `);
    await rows("insert into auth.users(id,email) values ($1,$2),($3,'other@example.org')",
      [admin, INTERNAL_ADMIN_EMAIL, other]);
    const file = new URL("../supabase/migrations/20261226023500_head_public_rate.sql", import.meta.url);
    await db.exec(await readFile(file, "utf8"));
    // Verify that an existing override and the edit token survive rollout.
    const [existing] = await change(410, (await read())[0].revision);
    const costs = new URL("20261226030500_head_public_costs.sql", file);
    await db.exec(await readFile(costs, "utf8"));
    assert.deepEqual(await all(), { id: true, ...defaults, ...existing });
    await change(null, existing.revision);
  });
  after(() => db.close());

  it("匿名では公開値のみ読み出せ、管理者にも行の追加・削除や版の書き換えを許さない", async () => {
    await login(null);
    const [rate] = await read();
    assert.deepEqual(await read(), [{ id: true, price: null, revision: rate.revision }]);
    await assert.rejects(change(420, rate.revision), denied);
    for (const jwt of [null, claims]) {
      await login(jwt);
      await assert.rejects(rows("select * from auth.users"), denied);
      await assert.rejects(rows("insert into public.head_public_rate default values"), denied);
      await assert.rejects(rows("delete from public.head_public_rate"), denied);
      await assert.rejects(rows("update public.head_public_rate set revision = gen_random_uuid()"), denied);
      await assert.rejects(rows("update public.head_public_rate set id = false"), denied);
    }
  });

  it("署名済みの管理者情報と有効な本人のアカウントが両方必要", async () => {
    await login(claims);
    const [rate] = await read();
    for (const invalid of [
      {}, { ...claims, sub: null }, { ...claims, sub: other }, { ...claims, sub: randomUUID() },
      { ...claims, is_anonymous: true }, { ...claims, is_anonymous: undefined },
      { ...claims, email: "other@example.org", user_metadata: claims },
    ]) {
      await login(invalid);
      assert.deepEqual(await change(470, rate.revision), []);
    }
    for (const update of ["banned_until = now() + interval '1 day'", "deleted_at = now()",
      "email_confirmed_at = null", "is_anonymous = true"]) {
      await db.exec("reset role; begin");
      try {
        await rows(`update auth.users set ${update} where id = $1`, [admin]);
        await login(claims);
        assert.deepEqual(await change(470, rate.revision), []);
      } finally {
        await db.exec("rollback");
      }
    }
    assert.deepEqual(await read(), [rate]);
  });

  it("単価の範囲、公開値の変更、別端末との同時更新、既定値への復帰を検証", async () => {
    await login(claims);
    const [{ revision }] = await read();
    for (const value of [0, -1, 10001]) {
      await assert.rejects(change(value, revision), { code: "23514" });
    }
    const [updated] = await change(420, revision);
    assert.equal(updated.price, 420);
    assert.notEqual(updated.revision, revision);
    assert.deepEqual(await change(430, revision), []);
    await login(null);
    assert.deepEqual(await read(), [{ id: true, ...updated }]);
    await login(claims);
    const [reset] = await change(null, updated.revision);
    assert.equal(reset.price, null);
    assert.notEqual(reset.revision, updated.revision);
    await login(null);
    assert.deepEqual(await read(), [{ id: true, ...reset }]);
  });

  it("公開試算の６項目は匿名・社外アカウントから変更できない", async () => {
    await login(null);
    const initial = await all();
    await assert.rejects(publish(settings, initial.revision), denied);
    await login({ sub: other, email: "other@example.org", is_anonymous: false });
    assert.deepEqual(await publish(settings, initial.revision), []);
    assert.deepEqual(await all(), initial);
  });

  it("不正な小数や範囲外の値は丸めず、試算条件と版をまとめて保持する", async () => {
    await login(claims);
    const initial = await all();
    for (const [name, badValues] of Object.entries({
      markup: ["0.99", "3.01", "1.155", "'NaN'"],
      workers: ["0", "11", "2.1"],
      days: ["0", "30.1", "1.29"],
      labor: ["-1", "1000001", "12345.9"],
      misc: ["-1", "10000001", "0.01"],
    })) {
      for (const bad of badValues) {
        // Raw numeric literals exercise the column type before the constraint.
        await assert.rejects(rows(`update public.head_public_rate set price=700, ${name}=${bad}`),
          { code: "23514" });
        assert.deepEqual(await all(), initial);
      }
    }
  });

  it("一括公開、同時更新の拒否、旧画面からの変更、全項目の初期化", async () => {
    await login(claims);
    let { revision } = await all();
    for (const values of [
      { price: 1, markup: 1, workers: 1, days: 0.1, labor: 0, misc: 0 },
      { price: 10000, markup: 3, workers: 10, days: 30, labor: 1000000, misc: 10000000 },
      settings,
    ]) {
      const [result] = await publish(values, revision);
      assert.notEqual(result.revision, revision);
      assert.deepEqual(await publish(defaults, revision), []);
      revision = result.revision;
      await login(null);
      assert.deepEqual(await all(), { id: true, ...values, revision });
      await login(claims);
    }
    const [legacy] = await change(430, revision);
    assert.deepEqual(await all(), { id: true, ...settings, ...legacy });
    assert.deepEqual(await publish(defaults, revision), []);
    const [reset] = await publish(defaults, legacy.revision);
    await login(null);
    assert.deepEqual(await all(), { id: true, ...defaults, ...reset });
  });
});
