import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { before, it } from "node:test";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";

const origin = "https://test.invalid";
const endpoint = origin + "/api/hagaki";
const owner = randomUUID();
const legacy = { format: "HagakiBiyori-1", book: [{ addr: "架空市" }], cards: [{}] };
const business = { ...legacy, workspace: "business", business: true,
  book: [{ addr: "架空町", source: "Supabase・見積もり", syncKey: "test" }], excluded: ["test"] };
const personal = { ...legacy, workspace: "personal", business: false, excluded: [] };
const companyTable = "/rest/v1/hagaki_workspaces";
const rpc = "/rest/v1/rpc/hagaki_personal_access";
const personalPath = "?workspace=personal";
const companyCases = [["", legacy, companyTable], ["?workspace=business", business, companyTable]];
const cases = [...companyCases, [personalPath, personal, rpc]];
const token = randomBytes(32).toString("hex");
const session = { "x-hagaki-token": token };
const password = "テスト用の個人専用パスワード";
const setupCode = randomBytes(24).toString("base64url");
const rpcCall = body => ({ pathname: rpc, method: "POST", query: {}, body });

// Use the route's real authorization and helpers with a synthetic identity and transport.
export const INTERNAL_ADMIN_EMAIL = "admin@test.invalid";
let supabase, GET, PUT, POST;
export const createClient = async () => supabase;
before(async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@/lib/hagaki-server") {
        return { url: new URL("./hagaki-server.js", import.meta.url).href, shortCircuit: true };
      }
      if (specifier === "@/lib/admin-auth" || specifier === "@/utils/supabase/server") {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try {
    ({ GET, PUT, POST } = await import("../app/api/hagaki/route.js"));
  } finally {
    hooks.deregister();
  }
});

function client(data = [], status = 200, user = { id: owner, email: INTERNAL_ADMIN_EMAIL }) {
  const calls = [];
  supabase = createSupabaseClient(origin, "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      const body = options.body ? JSON.parse(options.body) : null;
      calls.push({ pathname, method: options.method, query: Object.fromEntries(searchParams), body });
      return Response.json(typeof data === "function" ? data(body) : data, { status });
    } },
  });
  supabase.auth.getUser = async () => ({ data: { user } });
  return calls;
}

const get = (path, headers = {}) => GET(new Request(endpoint + path, { headers }));
const put = (path, data, revision = null, headers = {}, extra = {}) => PUT(new Request(endpoint + path, {
  method: "PUT", headers: { origin, "content-type": "application/json", ...headers },
  body: JSON.stringify({ data, revision, ...extra }),
}));
const post = (body, headers = {}, path = personalPath) => POST(new Request(endpoint + path, {
  method: "POST", headers: { origin, "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
}));

it("未認証・別アカウント・別サイトの送信を拒否する", async () => {
  for (const user of [null, { id: owner, email: "other@test.invalid" },
    { id: owner, email: INTERNAL_ADMIN_EMAIL, is_anonymous: true }]) {
    const calls = client([], 200, user);
    for (const [path, data] of cases) {
      assert.equal((await get(path, session)).status, 401);
      assert.equal((await put(path, data, null, session)).status, 401);
    }
    assert.equal((await post({ action: "status" })).status, 401);
    assert.equal((await post({ action: "lock" }, session)).status, 401);
    assert.deepEqual(calls, []);
  }
  const calls = client();
  for (const [path, data] of cases) {
    assert.equal((await put(path, data, null, { ...session, origin: "https://other.invalid" })).status, 403);
  }
  for (const headers of [{ origin: "https://other.invalid" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await get(personalPath, { ...session, ...headers })).status, 403);
    assert.equal((await post({ action: "lock" }, { ...session, ...headers })).status, 403);
  }
  assert.deepEqual(calls, []);
});

it("用途の指定ミスや二重指定を会社用として扱わない", async () => {
  const calls = client();
  for (const path of ["?workspace=", "?workspace=Personal", "?workspace=unknown", "?purpose=personal",
    "?workspace=business&workspace=personal", "?workspace=business&workspace=business",
    "?workspace=personal&workspace=personal", "?workspace=business&other=1"]) {
    assert.equal((await get(path)).status, 400);
    assert.equal((await put(path, path.startsWith(personalPath) ? personal : legacy)).status, 400);
  }
  assert.deepEqual(calls, []);
});

it("異なる用途や、個人用への見積もり同期情報の混入を保存前に拒否する", async () => {
  const calls = client();
  for (const data of [legacy, business, { ...personal, workspace: undefined },
    { ...personal, business: undefined }, { ...personal, business: true },
    { ...personal, workspace: "business" }, { ...personal, excluded: ["test"] },
    { ...personal, excluded: {} }, { ...personal, book: [{ addr: "", syncKey: "test" }] },
    { ...personal, book: [{ addr: "", source: "Supabase・見積もり" }] }]) {
    assert.equal((await put(personalPath, data, null, session)).status, 400);
  }
  for (const data of [personal, { ...legacy, business: false }, { ...legacy, workspace: "personal" },
    { ...business, business: false }, { ...business, workspace: "personal" }]) {
    assert.equal((await put("", data)).status, 400);
    assert.equal((await put("?workspace=business", data)).status, 400);
  }
  assert.equal((await put("", legacy, null, {}, { workspace: "personal" })).status, 400);
  assert.deepEqual(calls, []);
});

it("用途ごとに本人の行だけを読み、個人用が未作成でも会社用に切り替えない", async () => {
  for (const [path, data, pathname] of companyCases) {
    for (const row of [null, { revision: randomUUID(), data }]) {
      const calls = client(row ? [row] : []);
      const response = await get(path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.deepEqual(await response.json(), row ?? { revision: null, data: null });
      assert.deepEqual(calls, [{ pathname, method: "GET", body: null,
        query: { select: "revision,data", owner_id: "eq." + owner } }]);
    }
  }
  for (const row of [{ revision: null, data: null }, { revision: randomUUID(), data: personal }]) {
    const calls = client({ status: 200, ...row, token });
    const response = await get(personalPath, session);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), row);
    assert.deepEqual(calls, [rpcCall({ p_action: "read", p_token: token })]);
  }
});

it("保存済みデータの用途が違う場合は内容を開示しない", async () => {
  for (const [path, data] of [["", personal], [personalPath, legacy], [personalPath, business]]) {
    const row = { revision: randomUUID(), data };
    const calls = client(path === personalPath ? { status: 200, ...row } : [row]);
    const response = await get(path, session);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 500 });
    assert.equal(calls.length, 1);
  }
});

it("用途別に初回は本人の行を作成し、更新時は本人と版を同時に照合する", async () => {
  for (const [path, data, pathname] of companyCases) {
    for (const revision of [null, randomUUID()]) {
      const calls = client(body => [{ revision: body.revision }]);
      const response = await put(path, data, revision);
      assert.equal(response.status, 200);
      assert.equal(calls.length, 1);
      const call = calls[0];
      assert.equal(call.pathname, pathname);
      assert.equal(call.method, revision ? "PATCH" : "POST");
      assert.deepEqual(call.query, revision
        ? { select: "revision", owner_id: "eq." + owner, revision: "eq." + revision }
        : { select: "revision" });
      assert.equal(call.body.owner_id, revision ? undefined : owner);
      assert.deepEqual(call.body.data, data);
      assert.notEqual(call.body.revision, revision);
      assert.deepEqual(await response.json(), { revision: call.body.revision });
    }
  }
  for (const revision of [null, randomUUID()]) {
    const next = randomUUID();
    const calls = client({ status: 200, revision: next, token });
    const response = await put(personalPath, personal, revision, session);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { revision: next });
    assert.deepEqual(calls, [rpcCall({ p_action: "save", p_token: token, p_revision: revision, p_data: personal })]);
  }
});

it("初回の重複と更新の競合を409で返し、別用途への再試行を行わない", async () => {
  for (const [path, data, pathname] of cases) {
    for (const revision of [null, randomUUID()]) {
      const calls = path === personalPath ? client({ status: 409 }) : revision ? client() : client({ code: "23505" }, 409);
      assert.equal((await put(path, data, revision, session)).status, 409);
      assert.deepEqual(calls.map(call => call.pathname), [pathname]);
    }
  }
});

it("会社ログインだけでは個人用を読めず、URLや本文へのトークン指定も不可", async () => {
  const calls = client();
  for (const headers of [{}, { "x-hagaki-token": "x".repeat(64) }, { "x-hagaki-token": token.slice(1) }]) {
    assert.equal((await get(personalPath, headers)).status, 423);
    assert.equal((await put(personalPath, personal, null, headers, { token })).status, 423);
    for (const action of ["lock", "keepalive", "change"]) {
      const auth = action === "change" ? { password, newPassword: password + "2" } : {};
      assert.equal((await post({ action, ...auth }, headers)).status, 423);
    }
  }
  assert.equal((await get(personalPath + "&token=" + token)).status, 400);
  assert.equal((await post({ action: "lock", token })).status, 400);
  assert.deepEqual(calls, []);
});

it("個人用操作だけを小さい同一サイトの JSON リクエストで許可する", async () => {
  const calls = client();
  for (const path of ["", "?workspace=business", personalPath + "&workspace=personal"]) {
    assert.equal((await post({ action: "status" }, {}, path)).status, 400);
  }
  assert.equal((await POST(new Request(endpoint + personalPath, { method: "POST" }))).status, 403);
  assert.equal((await post({ action: "status" }, { "content-type": "text/plain" })).status, 415);
  assert.equal((await post({ action: "status", data: "a".repeat(4096) })).status, 413);
  assert.equal((await post({ action: "status" }, { "content-length": "4097" })).status, 413);
  for (const badBody of [null, [], {}, { action: "reset" }, { action: "save", data: personal },
    { action: "read" }, { action: "status", p_token: token }, { action: "unlock", p_proof: token },
    { action: "setup", password }, { action: "setup", code: "?", password }, { action: "toString" }]) {
    assert.equal((await post(badBody, session)).status, 400);
  }
  for (const value of [null, {}, 1, "", " ".repeat(12), "a".repeat(11), "b".repeat(129),
    password + "\0", password + "\ud800"]) {
    assert.equal((await post({ action: "unlock", password: value })).status, 400);
    assert.equal((await post({ action: "setup", password: value, code: setupCode })).status, 400);
    assert.equal((await post({ action: "change", password, newPassword: value }, session)).status, 400);
  }
  assert.deepEqual(calls, []);
});

it("初回設定・解除・変更は確認済み利用者ごとの導出値を渡し、応答はトークンだけを返す", async () => {
  const result = { status: 200, token, data: personal };
  const calls = client(result);
  for (const body of [{ action: "setup", password, code: setupCode }, { action: "unlock", password },
    { action: "change", password, newPassword: password + "2" }]) {
    const response = await post(body, body.action === "change" ? session : {});
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { token });
  }
  const proof = calls[0].body.p_next;
  const nextProof = calls[2].body.p_next;
  assert.match(proof, /^[0-9a-f]{64}$/);
  assert.match(nextProof, /^[0-9a-f]{64}$/);
  assert.notEqual(proof, nextProof);
  assert.deepEqual(calls, [
    rpcCall({ p_action: "setup", p_code: setupCode, p_next: proof }),
    rpcCall({ p_action: "unlock", p_proof: proof }),
    rpcCall({ p_action: "change", p_token: token, p_proof: proof, p_next: nextProof }),
  ]);
  const other = client(result, 200, { id: randomUUID(), email: INTERNAL_ADMIN_EMAIL });
  assert.equal((await post({ action: "unlock", password })).status, 200);
  assert.notEqual(other[0].body.p_proof, proof);
});

it("設定状況・延長・ロックの応答に住所録や秘密情報を含めない", async () => {
  for (const setupRequired of [true, false]) {
    const calls = client({ status: 200, setupRequired, token, data: personal });
    const response = await post({ action: "status" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { setupRequired });
    assert.deepEqual(calls, [rpcCall({ p_action: "status" })]);
  }
  for (const action of ["keepalive", "lock"]) {
    const calls = client({ status: 200, ok: true, token, data: personal });
    const response = await post({ action }, session);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.deepEqual(calls, [rpcCall({ p_action: action, p_token: token })]);
  }
});

it("ロック中・期限切れ・試行回数超過や不正な DB 応答の場合も個人情報を返さない", async () => {
  for (const status of [403, 409, 423, 429]) {
    const calls = client({ status, data: personal, revision: randomUUID(), token });
    const responses = [await get(personalPath, session), await put(personalPath, personal, null, session),
      await post({ action: "keepalive" }, session)];
    for (const response of responses) {
      assert.equal(response.status, status);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.deepEqual(await response.json(), { error: status });
    }
    assert.deepEqual(calls.map(call => call.pathname), [rpc, rpc, rpc]);
  }
  for (const [result, status] of [[{ status: 200, data: personal, revision: null }, 200],
    [{ status: 201, data: personal, revision: randomUUID() }, 200], [{ token, data: personal }, 500]]) {
    client(result, status);
    for (const response of [await get(personalPath, session), await post({ action: "status" })]) {
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 500 });
    }
  }
});
