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
async function login(jwt) {
  await db.exec(jwt ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claims', $1, false)", [JSON.stringify(jwt || {})]);
}

describe("改良ヘッドの公開鋼材単価 (PostgreSQL)", () => {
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
});
