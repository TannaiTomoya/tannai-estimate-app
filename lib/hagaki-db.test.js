import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";

// インメモリの PostgreSQL と架空の住所録だけで、実際のマイグレーションを検証する。
const db = new PGlite();
const owner = randomUUID();
const other = randomUUID();
const draft = {
  format: "HagakiBiyori-1",
  book: [{ name: "テスト宛先", addr: "架空市", reviewed: false }],
  cards: [{ label: "テスト用はがき" }],
};
const personal = {
  ...draft, workspace: "personal", business: false, excluded: [],
  book: [{ name: "個人テスト", addr: "架空町", reviewed: false }],
};

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(id) {
  await db.exec(id ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ""]);
}

describe("はがきの住所録と原稿（PostgreSQL）", () => {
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
    `);
    await rows("insert into auth.users values ($1), ($2)", [owner, other]);
    const dir = new URL("../supabase/migrations/", import.meta.url);
    const files = await readdir(dir);
    for (const suffix of ["_hagaki_workspaces.sql", "_hagaki_personal_workspaces.sql"]) {
      const matching = files.filter(file => file.endsWith(suffix));
      assert.equal(matching.length, 1);
      await db.exec(await readFile(new URL(matching[0], dir), "utf8"));
    }
  });
  after(() => db.close());

  beforeEach(async () => {
    await db.exec("reset role; truncate public.hagaki_workspaces, public.hagaki_personal_workspaces");
    await login(owner);
  });

  describe("会社用", () => workspaceTests("hagaki_workspaces", draft, "hagaki_document"));
  describe("個人用", () => workspaceTests("hagaki_personal_workspaces", personal, "hagaki_personal_document"));

  it("本人の会社用・個人用に別々の住所録と版を保持し、他用途の版で上書きできない", async () => {
    const company = workspace("hagaki_workspaces", draft);
    const home = workspace("hagaki_personal_workspaces", personal);
    const [a] = await company.insert(owner);
    assert.deepEqual(await home.read(), []);
    const [b] = await home.insert(owner);
    assert.notEqual(a.revision, b.revision);
    assert.deepEqual(await company.update(owner, b.revision, draft), []);
    assert.deepEqual(await home.update(owner, a.revision, personal), []);
    const newHome = { ...personal, book: [{ addr: "別の架空町" }] };
    const [c] = await home.update(owner, b.revision, newHome);
    assert.deepEqual(await company.read(), [{ owner_id: owner, revision: a.revision, data: draft }]);
    const newCompany = { ...draft, book: [{ addr: "別の架空市" }] };
    const [d] = await company.update(owner, a.revision, newCompany);
    assert.deepEqual(await home.read(), [{ owner_id: owner, revision: c.revision, data: newHome }]);
    assert.deepEqual(await company.read(), [{ owner_id: owner, revision: d.revision, data: newCompany }]);
  });

  it("個人用は用途の取り違えと見積もりの同期情報を新規・更新ともに拒否する", async () => {
    const { read, insert, update } = workspace("hagaki_personal_workspaces", personal);
    const invalid = { code: "23514", constraint: "hagaki_personal_document" };
    const bad = [
      draft, { ...personal, workspace: undefined }, { ...personal, workspace: "business" },
      { ...personal, business: undefined }, { ...personal, business: true },
      { ...personal, business: "false" }, { ...personal, excluded: ["test"] },
      { ...personal, book: [...personal.book, { addr: "", syncKey: "test" }] },
      { ...personal, book: [...personal.book, { addr: "", source: "Supabase・見積もり" }] },
    ];
    for (const data of bad) await assert.rejects(insert(owner, data), invalid);
    const [{ revision }] = await insert(owner);
    for (const data of bad) await assert.rejects(update(owner, revision, data), invalid);
    assert.deepEqual(await read(), [{ owner_id: owner, revision, data: personal }]);
  });
});

function workspace(table, draft) {
  const read = () => rows(`select owner_id, revision, data from public.${table}`);
  const insert = (id, data = draft) => rows(
    `insert into public.${table} (owner_id, data) values ($1, $2) returning revision`,
    [id, JSON.stringify(data)],
  );

  // API と同じく、読み込んだ版と所有者を同時に照合して更新する。
  const update = (id, revision, data) => rows(
    `update public.${table} set data = $3, revision = $4, updated_at = now()
      where owner_id = $1 and revision = $2 returning revision`,
    [id, revision, JSON.stringify(data), randomUUID()],
  );
  return { read, insert, update };
}

function workspaceTests(table, draft, constraint) {
  const { read, insert, update } = workspace(table, draft);
  const edited = { ...draft, cards: [{ label: "修正版" }] };

  it("RLS が有効で、本人は所有者の既定値で作成し、自分の原稿を更新できる", async () => {
    const [{ rls }] = await rows(`select relrowsecurity as rls from pg_class
      where oid = 'public.${table}'::regclass`);
    assert.equal(rls, true);
    const [{ revision }] = await rows(
      `insert into public.${table} (data) values ($1) returning revision`, [JSON.stringify(draft)],
    );
    assert.ok(revision);
    assert.deepEqual(await read(), [{ owner_id: owner, revision, data: draft }]);
    const [saved] = await update(owner, revision, edited);
    assert.notEqual(saved.revision, revision);
    assert.deepEqual(await read(), [{ owner_id: owner, revision: saved.revision, data: edited }]);
  });

  it("未ログインでは読み書きできず、利用者 ID が空の認証ロールにも開示しない", async () => {
    const [{ revision }] = await insert(owner);
    await login(null);
    await assert.rejects(read(), { code: "42501" });
    await assert.rejects(insert(other), { code: "42501" });
    await assert.rejects(update(owner, revision, edited), { code: "42501" });
    await assert.rejects(rows(`delete from public.${table}`), { code: "42501" });

    await db.exec("set role authenticated");
    assert.deepEqual(await read(), []);
    assert.deepEqual(await update(owner, revision, edited), []);
    await assert.rejects(insert(other), { code: "42501" });
  });

  it("他人名義の作成を防ぎ、版を知っていても他人の住所録を取得・更新できない", async () => {
    const [{ revision }] = await insert(owner);
    await assert.rejects(insert(other), { code: "42501" });
    await login(other);
    assert.deepEqual(await read(), []);
    const [second] = await insert(other, edited);
    assert.deepEqual(await read(), [{ owner_id: other, revision: second.revision, data: edited }]);
    assert.deepEqual(await update(owner, revision, edited), []);
    await login(owner);
    assert.deepEqual(await read(), [{ owner_id: owner, revision, data: draft }]);
  });

  it("本人にも所有者の変更、行の削除、テーブル全体の消去を許可しない", async () => {
    await insert(owner);
    await assert.rejects(rows(`update public.${table} set owner_id = $1`, [other]), { code: "42501" });
    await assert.rejects(rows(`delete from public.${table}`), { code: "42501" });
    await assert.rejects(rows(`truncate public.${table}`), { code: "42501" });
    assert.equal((await read()).length, 1);
  });

  it("二重の新規保存と古い版による上書きを防ぎ、先に保存した内容を維持する", async () => {
    const [{ revision }] = await insert(owner);
    await assert.rejects(insert(owner, edited), { code: "23505" });
    const [saved] = await update(owner, revision, edited);
    assert.deepEqual(await update(owner, revision, draft), []);
    assert.deepEqual(await read(), [{ owner_id: owner, revision: saved.revision, data: edited }]);
  });

  it("形式と必須配列を検査し、宛先 3,000 件、原稿 60 件、本文のバイト数に上限を設ける", async () => {
    const invalid = { code: "23514", constraint };
    for (const fields of [
      { format: undefined }, { format: "unknown" }, { book: undefined }, { cards: undefined },
      { book: {} }, { cards: null }, { book: [] }, { cards: [] },
      { book: Array(3001).fill({}) }, { cards: Array(61).fill({}) },
    ]) {
      await assert.rejects(insert(owner, { ...draft, ...fields }), invalid);
    }
    const max = { ...draft, book: Array(3000).fill(draft.book[0]), cards: Array(60).fill(draft.cards[0]) };
    const [{ revision }] = await insert(owner, max);
    await assert.rejects(rows(`update public.${table}
      set data = data || jsonb_build_object('note', repeat('あ', 1500000))`), invalid);
    assert.deepEqual(await rows(`select revision from public.${table}`), [{ revision }]);
  });
}
