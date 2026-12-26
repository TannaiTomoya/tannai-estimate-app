import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

// Run the actual entry functions. Replace only the Next.js, auth and case
// repository dependencies. No Next runtime or DB credentials are needed.
function entry(file, names, deps) {
  const url = new URL("../app/estimates/repairs/" + file, import.meta.url);
  const source = readFileSync(url, "utf8")
    .replace(/^import .*;$/gm, "")
    .replace(/^export async function /gm, "async function ");
  return compileFunction('"use strict";\n' + source + "\nreturn {" + names + "};",
    Object.keys(deps), { filename: file })(...Object.values(deps));
}

function fixture() {
  const session = { user: { id: "owner" }, error: null, skip: false };
  const calls = [];
  const changes = [];
  const original = { id: "case-1", owner_id: "owner" };
  const denied = { error: "unavailable" };
  const db = { auth: { async getUser() {
    calls.push("getUser");
    return { data: { user: session.user }, error: session.error };
  } } };
  function redirect(path) { throw new Error("redirect " + path); }
  const server = entry("server.js", "requireOperator, loadCase", {
    redirect,
    notFound() { throw new Error("404"); },
    isAuthSkipEnabled: () => session.skip,
    createClient() { calls.push("client"); return db; },
    readCase(client, uid, id) {
      assert.equal(client, db);
      calls.push(["read", uid, id]);
      return uid === original.owner_id && id === original.id ? original : null;
    },
  });
  const actions = entry("actions.js", "register, logStep", {
    redirect,
    requireOperator: server.requireOperator,
    revalidatePath(...args) { changes.push(["cache", ...args]); },
    openCase(client, uid, token, form) {
      assert.equal(client, db);
      changes.push(["insert", uid, token, form]);
      return { id: "case-2" };
    },
    caseStep(client, uid, id, version, form) {
      assert.equal(client, db);
      calls.push(["step", uid, id]);
      if (uid !== original.owner_id || id !== original.id) return denied;
      changes.push(["update", uid, id, version, form]);
      return { id };
    },
  });
  return { ...server, ...actions, session, calls, changes, db, original, denied };
}

const previous = { uid: "owner" };
const form = new FormData();
form.set("owner_id", "owner");
const entrances = {
  requireOperator: api => api.requireOperator(),
  loadCase: api => api.loadCase("case-1"),
  register: api => api.register("token", previous, form),
  logStep: api => api.logStep("case-1", 4, previous, form),
};

for (const [name, invoke] of Object.entries(entrances)) {
  for (const [rule, state, message, expected] of [
    ["未ログインはログインへ", { user: null }, "redirect /login", ["client", "getUser"]],
    ["認証エラー時はユーザー情報が残っても拒否", { error: {} }, "redirect /login", ["client", "getUser"]],
    ["認証スキップ時は404", { skip: true }, "404", []],
  ]) {
    test(name + " " + rule, async () => {
      const api = fixture();
      Object.assign(api.session, state);
      await assert.rejects(invoke(api), { message });
      assert.deepEqual(api.calls, expected);
      assert.deepEqual(api.changes, []);
    });
  }
}

test("loadCase 他人と不存在はどちらも404", async () => {
  const api = fixture();
  api.session.user = { id: "other" };
  for (const id of ["case-1", "absent"]) {
    await assert.rejects(api.loadCase(id), { message: "404" });
    assert.deepEqual(api.calls.at(-1), ["read", "other", id]);
  }
  assert.deepEqual(api.changes, []);
});

test("logStep 閲覧後に他人に切り替えると不存在と同じ拒否で記録されない", async () => {
  const api = fixture();
  const page = await entrances.loadCase(api);
  assert.equal(page.c, api.original);
  api.session.user = { id: "other" };
  for (const id of [page.c.id, "absent"]) {
    assert.deepEqual(await api.logStep(id, 4, previous, form), api.denied);
    assert.deepEqual(api.calls.slice(-3), ["client", "getUser", ["step", "other", id]]);
  }
  assert.deepEqual(api.changes, []);
});

test("register 切替後はフォームや前の画面の所有者を無視し現在の本人として登録", async () => {
  const api = fixture();
  assert.deepEqual(await api.requireOperator(), { db: api.db, uid: "owner" });
  api.session.user = { id: "other" };
  await assert.rejects(entrances.register(api), { message: "redirect /estimates/repairs/case-2" });
  assert.deepEqual(api.calls, ["client", "getUser", "client", "getUser"]);
  assert.deepEqual(api.changes, [
    ["insert", "other", "token", form], ["cache", "/estimates", "layout"],
  ]);
});

test("logStep 本人は閲覧し自分の受付に記録できる", async () => {
  const api = fixture();
  assert.deepEqual(await entrances.loadCase(api), { db: api.db, uid: "owner", c: api.original });
  await assert.rejects(entrances.logStep(api), { message: "redirect /estimates/repairs/case-1" });
  assert.deepEqual(api.changes, [
    ["update", "owner", "case-1", 4, form], ["cache", "/estimates", "layout"],
  ]);
});
