import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { officeRateRequest } from "./office-rate.js";

const origin = "https://office.test";
const url = origin + "/api/office-head-rate";
const revision = randomUUID();
const inherited = {price:null,markup:null,workers:null,days:null,labor:null,misc:null};
const change = { ...inherited, price: 420, revision };
const columns = "price,markup,workers,days,labor,misc,revision";
const patch = (data, headers) => new Request(url, {
  method: "PATCH", headers: { origin, "content-type": "application/json", ...headers },
  body: JSON.stringify(data),
});

function client(data) {
  const requests = [];
  const supabase = createClient(origin, "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      const { pathname, searchParams } = new URL(url);
      requests.push({ pathname, query: Object.fromEntries(searchParams), method: options.method,
        body: options.body && JSON.parse(options.body) });
      return Response.json(data);
    } },
  });
  return { requests, send: req => officeRateRequest(req, async () => ({ supabase })) };
}

it("公開単価の読み書きには社内権限が必要。別サイト、余計な項目、無効な単価は拒否", async () => {
  const { requests, send } = client([]);
  for (const req of [new Request(url), patch(change)]) {
    assert.equal((await officeRateRequest(req, async () => null)).status, 401);
  }
  for (const headers of [{ origin: "" }, { origin: "https://other.test" }, { "sec-fetch-site": "cross-site" }]) {
    assert.equal((await send(patch(change, headers))).status, 403);
  }
  for (const price of [-1, 0, 1.5, 10001, "100", false, undefined]) {
    assert.equal((await send(patch({ ...change, price }))).status, 400);
  }
  assert.equal((await send(patch({ ...change, draft: {} }))).status, 400);
  assert.equal((await send(patch({ ...change, revision: "old" }))).status, 400);
  assert.equal((await send(patch(change, { "content-type": "text/plain" }))).status, 415);
  assert.equal((await send(patch("a".repeat(300)))).status, 413);
  assert.deepEqual(requests, []);
});

it("単価の取得・変更・初期値への復帰は専用行に限定。古い版では上書きしない", async () => {
  for (const price of [1, 10000, null]) {
    const updated = { ...inherited, price, revision: randomUUID() };
    const { requests, send } = client([updated]);
    const read = await send(new Request(url));
    assert.deepEqual(await read.json(), updated);
    assert.match(read.headers.get("cache-control"), /no-store/);
    const saved = await send(patch({ revision, price }));
    assert.deepEqual(await saved.json(), updated);
    assert.deepEqual(requests[1], {
      pathname: "/rest/v1/head_public_rate", method: "PATCH", body: { price },
      query: { select: columns, id: "eq.true", revision: "eq." + revision },
    });
  }
  assert.equal((await client([]).send(patch(change))).status, 409);
  assert.equal((await client([]).send(new Request(url))).status, 503);
});

it("6項目を同時更新し、ゼロ・小数と初期化を区別する", async () => {
  for (const settings of [
    {price:420,markup:1.35,workers:3,days:2.5,labor:55000,misc:30000},
    {price:null,markup:1.15,workers:1,days:0.1,labor:0,misc:0},
    {price:10000,markup:3,workers:10,days:30,labor:1000000,misc:10000000},
    inherited,
  ]) {
    const updated = {...settings,revision:randomUUID()};
    const {requests, send} = client([updated]);
    const result = await send(patch({...settings,revision}));
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),updated);
    assert.deepEqual(requests,[{
      pathname:"/rest/v1/head_public_rate",method:"PATCH",body:settings,
      query:{select:columns,id:"eq.true",revision:"eq."+revision},
    }]);
  }
});

it("範囲外・桁数超過・項目不足・個別情報は更新しない", async () => {
  const {requests,send} = client([]);
  for (const [key,values] of Object.entries({
    markup:[0.99,3.01,1.101,"1.2"], workers:[0,11,1.1], days:[0,30.1,1.05],
    labor:[-1,1000001,99.5], misc:[-1,10000001,2.5],
  })) {
    for (const value of [...values,false,undefined]) {
      assert.equal((await send(patch({...change,[key]:value}))).status,400);
    }
  }
  assert.equal((await send(patch({...change,edits:[]}))).status,400);
  assert.equal((await send(patch({...change,price:undefined,extra:1}))).status,400);
  assert.deepEqual(requests,[]);
});
