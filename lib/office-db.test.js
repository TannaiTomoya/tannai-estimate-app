import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { INTERNAL_ADMIN_EMAIL } from "./admin-auth.js";

const db = new PGlite();
const owner = randomUUID(), other = randomUUID(), id = randomUUID();
const head = { format: "tannai-head-estimate", version: 1, values: {}, edits: [], removed: [] };
const cad = { project: { version: 1, commands: "自由作図" }, steps: [] };
const denied = { code: "42501" };
async function rows(text, args = []) {
  return (await db.query(text, args)).rows;
}
async function login(uid, claims = { email: INTERNAL_ADMIN_EMAIL, is_anonymous: false }) {
  await db.exec(uid === null ? "set role anon" : "set role authenticated");
  await rows("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: uid, ...claims })]);
}
function insert(key = id, data = head, kind = "head", source = null, geometry = null) {
  return rows("insert into public.office_cad_drafts(id,kind,title,data,source_id,geometry) values($1,$2,'主軸',$3,$4,$5) returning owner_id,revision",
    [key,kind,JSON.stringify(data),source,geometry]);
}
const read = () => rows("select id from public.office_cad_drafts");
function update(old, revision) {
  return rows("update public.office_cad_drafts set revision=$3,title='訂正済み' where id=$1 and revision=$2 and deleted_at is null returning revision",
    [id,old,revision]);
}
function move(key, revision, restore = false) {
  return rows(`update public.office_cad_drafts
    set deleted_at = ${restore ? "null" : "now()"}, updated_at = now(), revision = gen_random_uuid()
    where owner_id = $1 and id = $2 and revision = $3
      and deleted_at is ${restore ? "not null" : "null"}
    returning revision, deleted_at is not null as trashed`, [owner, key, revision]);
}

describe("社内の見積もり・CAD下書き (PostgreSQL)", () => {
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
      create table auth.users (id uuid primary key);
      alter default privileges in schema public grant all on tables to anon, authenticated;
    `);
    await rows("insert into auth.users values ($1), ($2)", [owner,other]);
    for (const file of ["20261221060625_office_cad_drafts.sql", "20261221110050_office_draft_trash.sql"]) {
      const sql = new URL("../supabase/migrations/" + file, import.meta.url);
      await db.exec(await readFile(sql, "utf8"));
    }
  });
  after(() => db.close());
  beforeEach(async () => {
    await db.exec("reset role; truncate public.office_cad_drafts");
    await login(owner);
  });
  it("匿名・別メール・本人を装ったメタデータ・認証情報不足を拒否する", async () => {
    const [{ revision }] = await insert();
    await login(null);
    await assert.rejects(read(), denied);
    await assert.rejects(insert(randomUUID()), denied);
    await assert.rejects(move(id, revision), denied);
    for (const claims of [
      {}, { email: INTERNAL_ADMIN_EMAIL }, { email: INTERNAL_ADMIN_EMAIL, is_anonymous: true },
      { email: "other@example.org", is_anonymous: false, user_metadata: { email: INTERNAL_ADMIN_EMAIL } },
    ]) {
      await login(owner, claims);
      assert.deepEqual(await read(), []);
      await assert.rejects(insert(randomUUID()), denied);
      assert.deepEqual(await update(revision,randomUUID()), []);
      assert.deepEqual(await move(id,revision), []);
    }
  });
  it("他の所有者は削除も復元もできず、削除日時を指定した登録や物理削除はできない", async () => {
    const [{ revision }] = await insert();
    await assert.rejects(rows(`insert into public.office_cad_drafts(id,kind,title,data,deleted_at)
      values ($1,'head','見積',$2,now())`, [randomUUID(), JSON.stringify(head)]), denied);
    await login(other);
    assert.deepEqual(await move(id, revision), []);
    await login(owner);
    const [deleted] = await move(id, revision);
    assert.equal(deleted.trashed, true);
    await assert.rejects(rows("delete from public.office_cad_drafts where deleted_at is not null"), denied);
    await login(other);
    assert.deepEqual(await read(), []);
    assert.deepEqual(await move(id, deleted.revision, true), []);
    await login(owner);
    const [restored] = await move(id, deleted.revision, true);
    assert.equal(restored.trashed, false);
  });
  it("見積の削除・復元は関連図面を保持し、重複操作と古いタブの保存を拒否する", async () => {
    const [{ revision }] = await insert();
    const drawing = randomUUID();
    const [child] = await insert(drawing, cad, "cad", id);
    assert.deepEqual(await move(id, revision, true), []);
    const [deleted] = await move(id, revision);
    assert.notEqual(deleted.revision, revision);
    assert.deepEqual(await move(id, deleted.revision), []);
    assert.deepEqual(await move(id, revision, true), []);
    assert.deepEqual(await update(revision, randomUUID()), []);
    assert.deepEqual(await update(deleted.revision, randomUUID()), []);
    await assert.rejects(insert(), { code: "23505" });
    const linked = () => rows(`select id, source_id, data, revision from public.office_cad_drafts
      where source_id = $1 and deleted_at is null`, [id]);
    const expected = [{ id: drawing, source_id: id, data: cad, revision: child.revision }];
    assert.deepEqual(await linked(), expected);
    const [restored] = await move(id, deleted.revision, true);
    assert.notEqual(restored.revision, deleted.revision);
    assert.deepEqual(await move(id, deleted.revision, true), []);
    assert.deepEqual(await update(revision, randomUUID()), []);
    assert.deepEqual(await update(deleted.revision, randomUUID()), []);
    assert.deepEqual(await rows("select data, title from public.office_cad_drafts where id=$1", [id]),
      [{ data: head, title: "主軸" }]);
    assert.deepEqual(await linked(), expected);
    const next = randomUUID();
    assert.deepEqual(await update(restored.revision, next), [{ revision: next }]);
    const [removed] = await move(drawing, child.revision);
    assert.deepEqual(await linked(), []);
    const [reopened] = await move(drawing, removed.revision, true);
    assert.deepEqual(await linked(), [{ ...expected[0], revision: reopened.revision }]);
  });
  it("同じメールの別UIDも所有者の図面を参照・変更・関連付けできない", async () => {
    const [{ revision }] = await insert();
    await login(other);
    assert.deepEqual(await read(), []);
    assert.deepEqual(await update(revision, randomUUID()), []);
    await assert.rejects(insert(randomUUID(), cad, "cad", id), { code: "23503" });
    await assert.rejects(rows("insert into public.office_cad_drafts(owner_id,id,kind,title,data) values($1,$2,'head','見積',$3)",
      [owner, randomUUID(), JSON.stringify(head)]), denied);
    const [entry] = await insert();
    assert.equal(entry.owner_id, other);
  });
  it("同一IDの二重登録・古い版の上書き・削除・所有者や種別の変更を防ぐ", async () => {
    const [{ revision, owner_id }] = await insert();
    assert.equal(owner_id, owner);
    await assert.rejects(insert(), { code: "23505" });
    const next = randomUUID();
    assert.deepEqual(await update(revision, next), [{ revision: next }]);
    assert.deepEqual(await update(revision, randomUUID()), []);
    await assert.rejects(rows("delete from public.office_cad_drafts"), denied);
    await assert.rejects(rows("update public.office_cad_drafts set owner_id = $1", [other]), denied);
    await assert.rejects(rows("update public.office_cad_drafts set kind = 'cad'"), denied);
    assert.deepEqual(await rows("select revision from public.office_cad_drafts"), [{ revision: next }]);
  });
  it("新規の通常見積は作業途中のまま保持し、正式見積IDや過大な明細を拒否する", async () => {
    const form = { id: null, title: "", materials: [{}] };
    const data = { format: "office-estimate-1", form };
    await insert(id, data, "estimate");
    for (const changes of [{ id }, { id: undefined }, { title: null }, { materials: Array(501).fill({}) },
      { customerNote: "あ".repeat(100000) }]) {
      await assert.rejects(insert(randomUUID(), { ...data, form: { ...form, ...changes } }, "estimate"), { code: "23514" });
    }
    await assert.rejects(insert(randomUUID(), cad, "cad", id), { code: "23503" });
  });
  it("同じ見積に複数の図面を保存でき、図面への誤った参照と形式違いを拒否する", async () => {
    await insert();
    const drawing = randomUUID();
    await insert(drawing, cad, "cad", id, "1600,2000,36,45,45,1855.5,1");
    await insert(randomUUID(), cad, "cad", id);
    await insert(randomUUID(), cad, "cad");
    const linked = await rows("select data from public.office_cad_drafts where source_id=$1", [id]);
    assert.deepEqual(linked, [{ data: cad }, { data: cad }]);
    await assert.rejects(insert(randomUUID(), cad, "cad", drawing), { code: "23503" });
    for (const invalid of [cad, {}, { ...head, values: null }, { ...head, version: "1" }]) {
      await assert.rejects(insert(randomUUID(), invalid), { code: "23514" });
    }
    await assert.rejects(insert(randomUUID(), head, "cad"), { code: "23514" });
    await assert.rejects(insert(randomUUID(), cad, "cad", id, "a,b"), { code: "23514" });
  });
});
