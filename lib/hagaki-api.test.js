import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
const personalTable = "/rest/v1/hagaki_personal_workspaces";
const personalPath = "?workspace=personal";
const cases = [["", legacy, companyTable], ["?workspace=business", business, companyTable],
  [personalPath, personal, personalTable]];

// Use the route's real authorization and helpers with a synthetic identity and transport.
export const INTERNAL_ADMIN_EMAIL = "admin@test.invalid";
let supabase, GET, PUT;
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
    ({ GET, PUT } = await import("../app/api/hagaki/route.js"));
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

const get = path => GET(new Request(endpoint + path));
const put = (path, data, revision = null, headers = {}, extra = {}) => PUT(new Request(endpoint + path, {
  method: "PUT", headers: { origin, "content-type": "application/json", ...headers },
  body: JSON.stringify({ data, revision, ...extra }),
}));

it("未認証・別アカウント・別サイトの送信を拒否する", async () => {
  for (const user of [null, { id: owner, email: "other@test.invalid" }]) {
    const calls = client([], 200, user);
    for (const [path, data] of cases) {
      assert.equal((await get(path)).status, 401);
      assert.equal((await put(path, data)).status, 401);
    }
    assert.deepEqual(calls, []);
  }
  const calls = client();
  for (const [path, data] of cases) {
    assert.equal((await put(path, data, null, { origin: "https://other.invalid" })).status, 403);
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
    assert.equal((await put(personalPath, data)).status, 400);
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
  for (const [path, data, pathname] of cases) {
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
});

it("保存済みデータの用途が違う場合は内容を開示しない", async () => {
  for (const [path, data] of [["", personal], [personalPath, legacy], [personalPath, business]]) {
    const calls = client([{ revision: randomUUID(), data }]);
    const response = await get(path);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 500 });
    assert.equal(calls.length, 1);
  }
});

it("用途別に初回は本人の行を作成し、更新時は本人と版を同時に照合する", async () => {
  for (const [path, data, pathname] of cases) {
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
});

it("初回の重複と更新の競合を409で返し、別用途への再試行を行わない", async () => {
  for (const [path, data, pathname] of cases) {
    for (const revision of [null, randomUUID()]) {
      const calls = revision ? client() : client({ code: "23505" }, 409);
      assert.equal((await put(path, data, revision)).status, 409);
      assert.deepEqual(calls.map(call => call.pathname), [pathname]);
    }
  }
});
