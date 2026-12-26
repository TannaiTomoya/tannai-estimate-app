import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";

// 検証用の PostgreSQL 内で旧版から移行する。実際の住所録・認証情報は使わない。
const db = new PGlite();
const owner = randomUUID();
const other = randomUUID();
const code = randomBytes(24).toString("base64url");
const proof = randomBytes(32).toString("hex");
const next = randomBytes(32).toString("hex");
const revision = randomUUID();
const company = {
  format: "HagakiBiyori-1", business: true, workspace: "business",
  book: [{ name: "会社用テスト", addr: "架空市" }], cards: [{ label: "会社用" }],
};
const personal = {
  format: "HagakiBiyori-1", business: false, workspace: "personal",
  book: [{ name: "個人用テスト", addr: "架空町" }], cards: [{ label: "個人用" }],
};
const edited = { ...personal, cards: [{ label: "編集後" }] };

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(id) {
  await db.exec(id ? "set local role authenticated" : "set local role anon");
  await rows("select set_config('request.jwt.claim.sub', $1, true)", [id ?? ""]);
}

async function rpc(action, args = {}) {
  const [{ result }] = await rows(
    `select public.hagaki_personal_access(
       p_action => $1, p_token => $2, p_code => $3, p_proof => $4,
       p_next => $5, p_revision => $6, p_data => $7
     ) as result`,
    [action, args.token ?? null, args.code ?? null, args.proof ?? null, args.next ?? null,
      args.revision ?? null, args.data ? JSON.stringify(args.data) : null],
  );
  return result;
}

async function issue(action, args) {
  const res = await rpc(action, args);
  assert.equal(res.status, 200);
  assert.match(res.token, /^[0-9a-f]{64}$/);
  return res.token;
}

const setup = () => issue("setup", { code, next: proof });

async function denied(sql, params = []) {
  await db.exec("savepoint denied");
  await assert.rejects(rows(sql, params), { code: "42501" });
  await db.exec("rollback to denied; release denied");
}

describe("個人用のパスワード保護（PostgreSQL）", () => {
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
    await rows("insert into auth.users values ($1), ($2)", [owner, other]);
    const dir = new URL("../supabase/migrations/", import.meta.url);
    const files = await readdir(dir);
    async function migrate(suffix) {
      const matches = files.filter(file => file.endsWith(suffix));
      assert.equal(matches.length, 1);
      await db.exec(await readFile(new URL(matches[0], dir), "utf8"));
    }
    await migrate("_hagaki_workspaces.sql");
    await migrate("_hagaki_personal_workspaces.sql");
    await rows("insert into public.hagaki_workspaces (owner_id, data) values ($1, $2)",
      [owner, JSON.stringify(company)]);
    await rows("insert into public.hagaki_personal_workspaces (owner_id, revision, data) values ($1, $2, $3)",
      [owner, revision, JSON.stringify(personal)]);
    await migrate("_hagaki_personal_lock.sql");
    await rows(`insert into hagaki_private.activation (singleton, code_hash)
      values (true, sha256(convert_to($1, 'UTF8')))`, [code]);
  });
  after(() => db.close());
  beforeEach(async () => {
    await db.exec("begin");
    await login(owner);
  });
  afterEach(() => db.exec("rollback"));

  it("共有ログインだけでは個人用の旧テーブル、設定情報、セッションを直接操作できない", async () => {
    for (const id of [owner, null]) {
      await login(id);
      await denied("select * from public.hagaki_personal_workspaces");
      await denied("insert into public.hagaki_personal_workspaces (data) values ($1)", [JSON.stringify(personal)]);
      await denied("update public.hagaki_personal_workspaces set data = $1", [JSON.stringify(edited)]);
      await denied("delete from public.hagaki_personal_workspaces");
      await denied("select * from hagaki_private.activation");
      await denied("select * from hagaki_private.credentials");
      await denied("select * from hagaki_private.sessions");
      await denied("delete from hagaki_private.activation");
      const [{ writable }] = await rows(`select has_any_column_privilege(
        current_user, 'public.hagaki_personal_workspaces', 'UPDATE') as writable`);
      assert.equal(writable, false);
    }
    await denied("select public.hagaki_personal_access('status')");
    await db.exec("set local role authenticated");
    assert.deepEqual(await rpc("status"), { status: 401 });
  });

  it("初回コードの未発行時やパスワードが未設定の状態では、個人用を解除できない", async () => {
    await db.exec("reset role; delete from hagaki_private.activation");
    await login(owner);
    assert.deepEqual(await rpc("setup", { code, next: proof }), { status: 403 });
    assert.deepEqual(await rpc("unlock"), { status: 403 });
    assert.deepEqual(await rpc("unlock", { proof }), { status: 403 });
    assert.deepEqual(await rpc("read"), { status: 423 });
  });

  it("初回コードでのみ設定し、旧住所録と版をそのまま保持する", async () => {
    assert.deepEqual(await rpc("status"), { status: 200, setupRequired: true });
    assert.equal((await rpc("setup", { code: randomBytes(24).toString("base64url"), next: proof })).status, 403);
    assert.notEqual((await rpc("setup", { next: proof })).status, 200);
    assert.deepEqual(await rpc("setup", { code }), { status: 400 });
    assert.notEqual((await rpc("unlock", { proof })).status, 200);
    const token = await setup();
    assert.deepEqual(await rpc("status"), { status: 200, setupRequired: false });
    assert.deepEqual(await rpc("unlock"), { status: 403 });
    assert.deepEqual(await rpc("change", { token, next }), { status: 403 });
    assert.equal((await rpc("setup", { code, next })).status, 409);
    assert.deepEqual(await rpc("read", { token }), { status: 200, revision, data: personal });
    // ロック解除後も、同じ会社アカウントの別の画面には直接アクセスを許さない。
    await denied("select data from public.hagaki_personal_workspaces");
    assert.deepEqual(await rows("select data from public.hagaki_workspaces"), [{ data: company }]);
    await login(other);
    assert.notEqual((await rpc("setup", { code, next })).status, 200);
  });

  it("共有ログインや別の所有者では、正しい版を知っていても読み書きできない", async () => {
    const token = await setup();
    for (const invalid of [null, randomBytes(32).toString("hex")]) {
      assert.deepEqual(await rpc("read", { token: invalid }), { status: 423 });
      assert.equal((await rpc("save", { token: invalid, revision, data: edited })).status, 423);
    }
    await login(other);
    assert.deepEqual(await rpc("read", { token }), { status: 423 });
    assert.equal((await rpc("save", { token, revision, data: edited })).status, 423);
    await login(owner);
    assert.deepEqual(await rpc("read", { token }), { status: 200, revision, data: personal });
  });

  it("個人用の新規保存と版を照合した更新を許可し、他のタブの上書きを防ぐ", async () => {
    await db.exec("reset role; delete from public.hagaki_personal_workspaces");
    await login(owner);
    const token = await setup();
    assert.deepEqual(await rpc("read", { token }), { status: 200, revision: null, data: null });
    const first = await rpc("save", { token, data: personal });
    assert.equal(first.status, 200);
    assert.ok(first.revision);
    assert.equal((await rpc("save", { token, data: edited })).status, 409);
    const saved = await rpc("save", { token, revision: first.revision, data: edited });
    assert.equal(saved.status, 200);
    assert.notEqual(saved.revision, first.revision);
    assert.equal((await rpc("save", { token, revision: first.revision, data: personal })).status, 409);
    assert.deepEqual(await rpc("read", { token }), { status: 200, revision: saved.revision, data: edited });
    assert.deepEqual(await rows("select data from public.hagaki_workspaces"), [{ data: company }]);
  });

  it("手動ロックと有効期限切れの後は、同じセッションを再利用できない", async () => {
    const token = await setup();
    assert.equal((await rpc("keepalive", { token })).status, 200);
    assert.equal((await rpc("lock", { token })).status, 200);
    assert.equal((await rpc("read", { token })).status, 423);
    const fresh = await issue("unlock", { proof });
    assert.notEqual(fresh, token);
    await db.exec("reset role; update hagaki_private.sessions set expires_at = now() - interval '1 minute'");
    await login(owner);
    for (const action of ["keepalive", "read", "save"]) {
      assert.equal((await rpc(action, { token: fresh, revision, data: edited })).status, 423);
    }
  });

  it("パスワード変更には現在のパスワードと解除済みセッションが必要で、変更後は旧セッションがすべて失効する", async () => {
    const token = await setup();
    const second = await issue("unlock", { proof });
    assert.notEqual(second, token);
    assert.equal((await rpc("change", { proof, next })).status, 423);
    assert.equal((await rpc("change", { token, proof: next, next: proof })).status, 403);
    const fresh = await issue("change", { token, proof, next });
    for (const old of [token, second]) assert.equal((await rpc("read", { token: old })).status, 423);
    assert.equal((await rpc("unlock", { proof })).status, 403);
    assert.deepEqual(await rpc("read", { token: fresh }), { status: 200, revision, data: personal });
    await issue("unlock", { proof: next });
  });

  it("連続して5回誤った場合は次の解除を一時停止する", async () => {
    await setup();
    for (let i = 0; i < 5; i++) assert.equal((await rpc("unlock", { proof: next })).status, 403);
    assert.equal((await rpc("unlock", { proof })).status, 429);
    await db.exec("reset role; update hagaki_private.credentials set locked_until = now() - interval '1 minute'");
    await login(owner);
    await issue("unlock", { proof });
  });
});
