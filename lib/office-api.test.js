import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { officeDraftRequest } from "./office-drafts.js";

const origin = "https://test.invalid";
const endpoint = origin + "/api/office-drafts";
const user = { id: randomUUID() };
const id = randomUUID();
const source = randomUUID();
const geom = "1600,2000,36,45,45,1777.5,1";
const head = {
  id, kind: "head", title: "主軸", revision: null,
  data: {
    format: "tannai-head-estimate", version: 1,
    values: {
      diameter: "1600", length: "2000", wingThickness: "36", cutterThickness: "45",
      shaftThickness: "45", quantity: "1", price: "380", markup: "1.2",
      workers: "2", days: "2", labor: "50000", misc: "",
    },
    edits: [[0, "主軸パイプ", null, null, null, 1777.5, null], [1], [7, "", 1, "", null, null, "", "buy"]],
    removed: [[1, null]],
  },
};
const cad = {
  id, kind: "cad", title: "作図中", source_id: source, geometry: geom, revision: randomUUID(),
  data: {
    project: {
      version: 1, title: "図面", commands: "自由作図", material: "SS400", checked: false,
      quantity: 1, unitPrice: null, rule: "", reason: "",
      sourceDoc: { entities: [{ type: "line", x1: 0, y1: 0, x2: 2, y2: 2 }] },
    },
    steps: [{ op: "作図", commands: "自由作図" }],
  },
};
const estimate = {
  id, kind: "estimate", title: "通常見積書", revision: null,
  data: { format: "office-estimate-1", form: { id: null, title: "", materials: [{ name: "鋼材", quantity: 1 }] } },
};

// Use the same Supabase query builder as production, with an in-process transport.
function client(data = [], status = 200) {
  const calls = [];
  const supabase = createClient(origin, "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      calls.push({ pathname, query: Object.fromEntries(searchParams), method: options.method,
        body: options.body ? JSON.parse(options.body) : null });
      return Response.json(typeof data === "function" ? data(calls.at(-1)) : data, { status });
    } },
  });
  return { calls, authenticate: async () => ({ supabase, user }) };
}
const get = path => new Request(endpoint + path);
function send(method, data, headers = {}) {
  return new Request(endpoint, {
    method, headers: { origin, "content-type": "application/json", ...headers },
    body: typeof data === "string" ? data : JSON.stringify(data),
  });
}
const put = (data, headers) => send("PUT", data, headers);
const trash = { id, revision: cad.revision };
const restore = { ...trash, action: "restore" };
const transitions = [["DELETE", trash], ["PATCH", restore]];

it("未認証と他サイトからの送信は DB へ到達しない", async () => {
  const { authenticate, calls } = client();
  for (const request of [get(""), put(head), ...transitions.map(([method, data]) => send(method, data))]) {
    const response = await officeDraftRequest(request, async () => null);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  for (const headers of [{ origin: "" }, { origin: "https://other.invalid" }, { "sec-fetch-site": "cross-site" }]) {
    for (const [method, data] of [["PUT", head], ...transitions])
      assert.equal((await officeDraftRequest(send(method, data, headers), authenticate)).status, 403);
  }
  assert.deepEqual(calls, []);
});

it("一覧は所有者のメタ情報だけを新しい順に100件返し、同じ見積の図面を絞り込める", async () => {
  const { authenticate, calls } = client(Array(101).fill({ id }));
  const result = await officeDraftRequest(get("?offset=100&source_id=" + source), authenticate);
  const { items, next } = await result.json();
  assert.equal(items.length, 100);
  assert.equal(next, 200);
  const { pathname, query } = calls[0];
  assert.equal(pathname, "/rest/v1/office_cad_drafts");
  assert.deepEqual(query, {
    select: "id,kind,title,revision,updated_at,source_id,geometry,deleted_at", deleted_at: "is.null",
    owner_id: "eq." + user.id, source_id: "eq." + source,
    order: "updated_at.desc,id.asc", offset: "100", limit: "101",
  });
  const empty = client();
  const end = await officeDraftRequest(get("?kind=estimate"), empty.authenticate);
  assert.deepEqual(await end.json(), { items: [], next: null });
  assert.equal(empty.calls[0].query.kind, "eq.estimate");
});

it("指定した本人の下書きだけを開き、他の所有者の存在は区別しない", async () => {
  const { authenticate, calls } = client(({ query }) => query.select === "id" ? [] : [cad]);
  const result = await officeDraftRequest(get("?id=" + id), authenticate);
  assert.deepEqual(await result.json(), { item: { ...cad, source_deleted: false } });
  assert.equal(calls[0].query.owner_id, "eq." + user.id);
  assert.equal(calls[0].query.id, "eq." + id);
  assert.equal(calls[0].query.deleted_at, "is.null");
  assert.match(calls[0].query.select, /,data$/);
  assert.equal((await officeDraftRequest(get("?id=" + id), client().authenticate)).status, 404);
});

it("ごみ箱はメタ情報だけをページングし、削除した下書きの本文は開けない", async () => {
  const { authenticate, calls } = client(Array(101).fill({ id, kind: "cad", source_id: source }));
  const response = await officeDraftRequest(get("?trash=1&offset=100"), authenticate);
  const { items, next } = await response.json();
  assert.equal(items.length, 100);
  assert.equal(next, 200);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].query, {
    select: "id,kind,title,revision,updated_at,source_id,geometry,deleted_at", deleted_at: "not.is.null",
    owner_id: "eq." + user.id, order: "updated_at.desc,id.asc", offset: "100", limit: "101",
  });
  assert.equal((await officeDraftRequest(get("?id=" + id + "&trash=1"), authenticate)).status, 404);
  assert.equal(calls.length, 1);
});

it("元見積の削除状態は所有者に限定し、一覧と図面の読込時にまとめて確認する", async () => {
  const live = randomUUID();
  const list = [
    { id, kind: "cad", source_id: source },
    { id: randomUUID(), kind: "cad", source_id: source },
    { id: randomUUID(), kind: "cad", source_id: live },
    { id: randomUUID(), kind: "cad", source_id: null },
    { id: live, kind: "head", source_id: null },
  ];
  const { authenticate, calls } = client(({ query }) => {
    if (query.select === "id") return [{ id: source }];
    return query.id ? [cad] : list;
  });
  const { items } = await (await officeDraftRequest(get(""), authenticate)).json();
  assert.deepEqual(items.map(item => item.source_deleted), [true, true, false, undefined, undefined]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].query, {
    select: "id", owner_id: "eq." + user.id, kind: "eq.head",
    id: "in.(" + source + "," + live + ")", deleted_at: "not.is.null",
  });
  const { item } = await (await officeDraftRequest(get("?id=" + id), authenticate)).json();
  assert.deepEqual(item, { ...cad, source_deleted: true });
  assert.equal(calls[3].query.id, "in.(" + source + ")");
});

it("削除・復元は所有者・ID・版・状態を単一の更新で照合し、本文は変更しない", async () => {
  for (const [method, data] of transitions) {
    const { authenticate, calls } = client(({ body }) => [{ id, ...body }]);
    const response = await officeDraftRequest(send(method, data), authenticate);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(calls.length, 1);
    const { query, body } = calls[0];
    assert.equal(calls[0].method, "PATCH");
    assert.deepEqual(query, {
      select: "id,kind,title,revision,updated_at,source_id,geometry,deleted_at",
      owner_id: "eq." + user.id, id: "eq." + id, revision: "eq." + cad.revision,
      deleted_at: method === "DELETE" ? "is.null" : "not.is.null",
    });
    assert.deepEqual(Object.keys(body).sort(), ["deleted_at", "revision", "updated_at"]);
    assert.notEqual(body.revision, cad.revision);
    assert.equal(new Date(body.updated_at).toISOString(), body.updated_at);
    assert.equal(body.deleted_at, method === "DELETE" ? body.updated_at : null);
    assert.deepEqual(await response.json(), { item: { id, ...body } });
    const stale = await officeDraftRequest(send(method, data), client().authenticate);
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { error: 409 });
  }
});

it("不正な削除・復元・ごみ箱の取得条件を拒否する", async () => {
  const { authenticate, calls } = client();
  for (const [method, data] of transitions) {
    for (const fields of [{ id: null }, { revision: "" }, { revision: null }, { action: "purge" },
      { owner_id: randomUUID() }, { data: head.data }])
      assert.equal((await officeDraftRequest(send(method, { ...data, ...fields }), authenticate)).status, 400);
    assert.equal((await officeDraftRequest(send(method, data, { "content-type": "text/plain" }), authenticate)).status, 415);
  }
  assert.equal((await officeDraftRequest(send("PATCH", trash), authenticate)).status, 400);
  assert.equal((await officeDraftRequest(send("DELETE", restore), authenticate)).status, 400);
  for (const path of ["?trash=all", "?trash=1&source_id=" + source])
    assert.equal((await officeDraftRequest(get(path), authenticate)).status, 400);
  assert.deepEqual(calls, []);
});

it("入力途中の改良ヘッド・新規見積を保存し、所有者はサーバーで決定する", async () => {
  for (const draft of [head, estimate]) {
    const { authenticate, calls } = client([{ id }]);
    const result = await officeDraftRequest(put({ ...draft, owner_id: randomUUID(), deleted_at: "now" }), authenticate);
    assert.equal(result.status, 200);
    const { method, body } = calls[0];
    assert.equal(method, "POST");
    assert.equal(body.owner_id, user.id);
    assert.equal(Object.hasOwn(body, "deleted_at"), false);
    assert.equal(body.id, id);
    assert.equal(body.kind, draft.kind);
    assert.ok(body.revision);
    assert.deepEqual(body.data, draft.data);
  }
});

it("図面の更新は所有者・ID・種別・取得時の版で照合し、不一致と二重登録は409", async () => {
  const { authenticate, calls } = client([]);
  assert.equal((await officeDraftRequest(put({ ...cad, deleted_at: null }), authenticate)).status, 409);
  const { method, body, query } = calls[0];
  assert.equal(method, "PATCH");
  for (const [k,v] of Object.entries({ owner_id: user.id, id, kind: "cad", revision: cad.revision }))
    assert.equal(query[k], "eq." + v);
  assert.notEqual(body.revision, cad.revision);
  assert.equal(query.deleted_at, "is.null");
  assert.equal(Object.hasOwn(body, "deleted_at"), false);
  assert.equal(body.source_id, source);
  assert.equal(body.geometry, geom);
  assert.deepEqual(body.data, cad.data);
  assert.equal(Object.hasOwn(body, "owner_id"), false);
  const duplicate = client({ code: "23505", details: "private" }, 409);
  const response = await officeDraftRequest(put(head), duplicate.authenticate);
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: 409 });
});

it("不正な ID・形式・容量超過・外部画像・正式見積の ID を拒否する", async () => {
  const { authenticate, calls } = client();
  const project = { ...cad.data.project, sourceDoc: { entities: [], image: { url: "https://other.invalid" } } };
  for (const path of ["?id=bad", "?source_id=", "?offset=-2", "?kind=bad", "?id=" + id + "&source_id=" + source])
    assert.equal((await officeDraftRequest(get(path), authenticate)).status, 400);
  for (const doc of ["{", { ...head, title: "" }, { ...head, geometry: geom },
    { ...head, revision: undefined }, { ...head, data: { ...head.data, edits: Array(28).fill([1]) } },
    { ...cad, data: { ...cad.data, project } }, { ...cad, geometry: "1,2,@" },
    { ...estimate, data: { ...estimate.data, form: { ...estimate.data.form, id } } }])
    assert.equal((await officeDraftRequest(put(doc), authenticate)).status, 400);
  assert.equal((await officeDraftRequest(put(head, { "content-type": "text/plain" }), authenticate)).status, 415);
  assert.equal((await officeDraftRequest(put(head, { "content-length": "3700001" }), authenticate)).status, 413);
  assert.equal((await officeDraftRequest(put("あ".repeat(1233334)), authenticate)).status, 413);
  assert.deepEqual(calls, []);
});
