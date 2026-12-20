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
const edited = { ...draft, cards: [{ label: "修正版" }] };

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(id) {
  await db.exec(id ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claim.sub', $1, false)", [id ?? ""]);
}

const read = () => rows("select owner_id, revision, data from public.hagaki_workspaces");
const insert = (id, data = draft) => rows(
  "insert into public.hagaki_workspaces (owner_id, data) values ($1, $2) returning revision",
  [id, JSON.stringify(data)],
);

// API と同じく、読み込んだ版と所有者を同時に照合して更新する。
const update = (id, revision, data) => rows(
  `update public.hagaki_workspaces set data = $3, revision = $4, updated_at = now()
    where owner_id = $1 and revision = $2 returning revision`,
  [id, revision, JSON.stringify(data), randomUUID()],
);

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
    const files = (await readdir(dir)).filter(file => file.endsWith("_hagaki_workspaces.sql"));
    assert.equal(files.length, 1);
    await db.exec(await readFile(new URL(files[0], dir), "utf8"));
  });
  after(() => db.close());

  beforeEach(async () => {
    await db.exec("reset role; truncate public.hagaki_workspaces");
    await login(owner);
  });

  it("RLS が有効で、本人は所有者の既定値で作成し、自分の原稿を更新できる", async () => {
    const [{ rls }] = await rows(`select relrowsecurity as rls from pg_class
      where oid = 'public.hagaki_workspaces'::regclass`);
    assert.equal(rls, true);
    const [{ revision }] = await rows(
      "insert into public.hagaki_workspaces (data) values ($1) returning revision", [JSON.stringify(draft)],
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
    await assert.rejects(rows("delete from public.hagaki_workspaces"), { code: "42501" });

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
    await assert.rejects(rows("update public.hagaki_workspaces set owner_id = $1", [other]), { code: "42501" });
    await assert.rejects(rows("delete from public.hagaki_workspaces"), { code: "42501" });
    await assert.rejects(rows("truncate public.hagaki_workspaces"), { code: "42501" });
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
    const invalid = { code: "23514", constraint: "hagaki_document" };
    for (const fields of [
      { format: undefined }, { format: "unknown" }, { book: undefined }, { cards: undefined },
      { book: {} }, { cards: null }, { book: [] }, { cards: [] },
      { book: Array(3001).fill({}) }, { cards: Array(61).fill({}) },
    ]) {
      await assert.rejects(insert(owner, { ...draft, ...fields }), invalid);
    }
    const max = { ...draft, book: Array(3000).fill(draft.book[0]), cards: Array(60).fill(draft.cards[0]) };
    const [{ revision }] = await insert(owner, max);
    await assert.rejects(rows(`update public.hagaki_workspaces
      set data = data || jsonb_build_object('note', repeat('あ', 1500000))`), invalid);
    assert.deepEqual(await rows("select revision from public.hagaki_workspaces"), [{ revision }]);
  });
});
