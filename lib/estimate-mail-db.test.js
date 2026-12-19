import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// インメモリ PostgreSQL と架空の相談・鍵のみを使う。送信処理には接続しない。
const db = new PGlite({ extensions: { pgcrypto } });
const owner = randomUUID();
const other = randomUUID();
const key = randomUUID();
const second = randomUUID();
const secret = randomBytes(32).toString("hex");
const sha256 = value => createHash("sha256").update(value).digest("hex");
const estimate = {
  title: "農機具の修理", customer_name: "テスト農園", estimate_date: "2026-12-01",
  labor_cost: 2000, unit_price: 2000, subtotal: 2000, tax_amount: 200, total_with_tax: 2200,
};
const parts = [
  { name: "部材", unit: "本", quantity: 1.25, unit_purchase_price: 80, line_total: 100, sort_order: 1 },
  { name: "金具", quantity: 2, sort_order: 0 },
  { name: "ボルト", quantity: 4, sort_order: 0 },
];
let mail;

async function rows(sql, params = []) {
  return (await db.query(sql, params)).rows;
}

async function login(user) {
  await db.exec(user ? "set role authenticated" : "set role anon");
  await rows("select set_config('request.jwt.claim.sub', $1, false)", [user ?? ""]);
}

async function saveAndPreview(request = key, materials = parts) {
  const [{ id }] = await rows("select public.save_inquiry_estimate($1,$2,$3,true) as id",
    [request, JSON.stringify(estimate), JSON.stringify(materials)]);
  const [snapshot] = await rows(`select e.estimate_no, e.total_with_tax, e.updated_at::text as estimate_updated_at,
    q.email as recipient from estimates e join repair_estimate_links l on l.estimate_id = e.id
    join repair_inquiries q on q.request_key = l.request_key where e.id = $1`, [id]);
  const lines = await rows(`select id,name,quantity,unit,unit_purchase_price,line_total,sort_order
    from estimate_materials where estimate_id=$1 order by sort_order,id`, [id]);
  return {
    ...snapshot, id: randomUUID(), request_key: request, estimate_id: id, previous_id: null,
    materials: lines.map(m => ({ ...m, quantity: Number(m.quantity) })), sender: "staff@example.test",
    subject: "お見積書", body: "お見積書を添付します。\nご確認ください。", pdf_sha256: sha256("test PDF"),
  };
}

async function claim(record = mail, token = secret, schema = "public") {
  const [result] = await rows(`select ${schema}.claim_estimate_mail($1,$2) as id`, [token, JSON.stringify(record)]);
  return result.id;
}

async function finish(status, id = mail.id, token = secret, schema = "public") {
  const [result] = await rows(`select ${schema}.finish_estimate_mail($1,$2,$3) as id`, [token, id, status]);
  return result.id;
}

const history = () => rows("select * from estimate_mail_history order by created_at desc,id desc");

describe("見積書の送信記録（PostgreSQL）", () => {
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

      -- 別リポジトリの相談の認可と、関連付けに必要な列を再現する。
      create schema kenki_private;
      grant usage on schema kenki_private to anon, authenticated;
      create table public.repair_inquiries (request_key uuid primary key, owner_id uuid not null, email text not null);
      alter table public.repair_inquiries enable row level security;
      revoke all on public.repair_inquiries from public, anon, authenticated;
      grant select on public.repair_inquiries to authenticated;
      create policy assigned_operator_reads on public.repair_inquiries for select to authenticated
        using (owner_id = (select auth.uid()));
    `);
    await rows("insert into auth.users values ($1),($2)", [owner, other]);
    const path = new URL("../supabase/migrations/", import.meta.url);
    for (const file of (await readdir(path)).filter(name => /^00(0[1-9]|1[01])_.*\.sql$/.test(name)).sort()) {
      await db.exec(await readFile(new URL(file, path), "utf8"));
    }
  });
  after(() => db.close());

  beforeEach(async () => {
    await db.exec("reset role; truncate estimates, repair_inquiries, kenki_private.estimate_mail_config cascade");
    await rows("insert into kenki_private.estimate_mail_config values (true,$1)", [sha256(secret)]);
    await rows("insert into repair_inquiries values ($1,$2,'a@example.test'),($3,$2,'a@example.test')",
      [key, owner, second]);
    await login(owner);
    mail = await saveAndPreview();
  });

  it("未ログインでは履歴を読めず、公開・内部どちらからも送信開始・結果登録できない", async () => {
    await claim();
    await login(null);
    await assert.rejects(history(), { code: "42501" });
    for (const schema of ["public", "kenki_private"]) {
      for (const operation of ["claim_estimate_mail(text,jsonb)", "finish_estimate_mail(text,uuid,text)"]) {
        const [{ allowed }] = await rows("select has_function_privilege($1,'execute') as allowed",
          [schema + "." + operation]);
        assert.equal(allowed, false);
      }
      await assert.rejects(claim(mail, secret, schema), { code: "42501" });
      await assert.rejects(finish("accepted", mail.id, secret, schema), { code: "42501" });
    }
    await db.exec("set role authenticated");
    await assert.rejects(claim(), { code: "42501" });
    await assert.rejects(finish("accepted"), { code: "42501" });
    await login(owner);
    assert.equal((await history())[0].status, "sending");
  });

  it("本人でもサーバー鍵を持たない呼び出しは拒否し、設定がなければ正しい鍵でも拒否する", async () => {
    for (const schema of ["public", "kenki_private"]) {
      for (const token of [null, "", randomUUID(), sha256(secret)]) {
        await assert.rejects(claim(mail, token, schema), { code: "42501" });
        await assert.rejects(finish("accepted", mail.id, token, schema), { code: "42501" });
      }
    }
    assert.deepEqual(await history(), []);
    await claim();
    await assert.rejects(finish("accepted", mail.id, randomUUID()), { code: "42501" });
    await db.exec("reset role; truncate kenki_private.estimate_mail_config");
    await login(owner);
    await assert.rejects(claim(), { code: "42501" });
    await assert.rejects(finish("accepted"), { code: "42501" });
    assert.equal((await history())[0].status, "sending");
  });

  it("設定と履歴にRLSを適用し、全員の直接書き込み・設定読み取りを拒否する", async () => {
    await claim();
    const original = await history();
    for (const table of ["kenki_private.estimate_mail_config", "public.estimate_mail_history"]) {
      const [{ rls }] = await rows("select relrowsecurity as rls from pg_class where oid=$1::regclass", [table]);
      assert.equal(rls, true);
      for (const actor of [null, owner, other]) {
        await login(actor);
        for (const op of ["insert", "update", "delete", "truncate"]) {
          const [{ allowed }] = await rows("select has_table_privilege($1,$2) as allowed", [table, op]);
          assert.equal(allowed, false);
        }
        await assert.rejects(rows("select * from kenki_private.estimate_mail_config"), { code: "42501" });
        const [{ helper }] = await rows(
          "select has_function_privilege('kenki_private.estimate_mail_user(text)','execute') as helper");
        assert.equal(helper, false);
        await assert.rejects(rows("select kenki_private.estimate_mail_user($1)", [secret]), { code: "42501" });
        await assert.rejects(rows(`insert into ${table} select * from ${table}`), { code: "42501" });
        await assert.rejects(rows(`delete from ${table}`), { code: "42501" });
        await assert.rejects(rows("update estimate_mail_history set recipient='b@example.test'"), { code: "42501" });
      }
    }
    await login(owner);
    assert.deepEqual(await history(), original);
  });

  it("他人・不存在は同じ応答で送信・結果登録できず、一覧・詳細でも他人の履歴を返さない", async () => {
    await claim();
    const original = await history();
    await login(other);
    assert.deepEqual(await history(), []);
    assert.deepEqual(await rows("select * from estimate_mail_history where id=$1", [mail.id]), []);
    for (const schema of ["public", "kenki_private"]) {
      await assert.rejects(claim(mail, secret, schema), { code: "P0002" });
      await assert.rejects(finish("accepted", mail.id, secret, schema), { code: "P0002" });
    }
    await login(owner);
    await assert.rejects(claim({ ...mail, request_key: randomUUID() }), { code: "P0002" });
    await assert.rejects(claim({ ...mail, estimate_id: randomUUID() }), { code: "P0002" });
    await assert.rejects(finish("accepted", randomUUID()), { code: "P0002" });
    assert.deepEqual(await history(), original);
  });

  it("本人の相談同士でも別の見積や未関連の相談と組み合わせて送信できない", async () => {
    await assert.rejects(claim({ ...mail, request_key: second }), { code: "P0002" });
    const another = await saveAndPreview(second);
    await assert.rejects(claim({ ...mail, estimate_id: another.estimate_id }), { code: "P0002" });
    assert.deepEqual(await history(), []);
  });

  for (const [label, change, params = [other]] of [
    ["相談", "update repair_inquiries set owner_id=$1 where request_key=$2", [other, key]],
    ["関連", "update repair_estimate_links set owner_id=$1"],
    ["見積", "update estimates set user_id=$1"],
    ["材料", "update estimate_materials set user_id=$1"],
  ]) {
    it(`${label}だけ別担当者なら送信を拒否し、履歴を作成しない`, async () => {
      await db.exec("reset role");
      await rows(change, params);
      await login(owner);
      await assert.rejects(claim(), { code: "P0002" });
      await db.exec("reset role");
      assert.deepEqual(await history(), []);
    });
  }

  for (const table of ["repair_inquiries", "estimate_mail_history"]) {
    it(`${table} のみ別担当者になっても、双方が履歴を参照・確定できない`, async () => {
      await claim();
      const original = await history();
      await db.exec("reset role");
      // 別の自分の相談があっても、その存在を根拠にこの履歴を参照・確定できない。
      await rows(`update ${table} set owner_id=$1 where request_key=$2`, [other, key]);
      // 相談側のRLSが将来緩んでも履歴側で担当者を確認する。
      await db.exec("create policy test_read on repair_inquiries for select to authenticated using(true)");
      try {
        for (const actor of [owner, other]) {
          await login(actor);
          assert.deepEqual(await history(), []);
          await assert.rejects(claim({ ...mail, id: randomUUID() }), { code: "P0002" });
          await assert.rejects(finish("failed"), { code: "P0002" });
        }
        await db.exec("reset role");
        const [entry] = await history();
        assert.equal(entry.status, original[0].status);
        assert.equal(entry.finished_at, null);
      } finally {
        await db.exec("reset role; drop policy test_read on repair_inquiries");
      }
    });
  }

  it("宛先の変更、見積番号・金額・更新日時・明細・最新履歴の食い違いを拒否する", async () => {
    for (const change of [
      { recipient: "other@example.test" }, { estimate_no: "0" }, { total_with_tax: 1 },
      { estimate_updated_at: "2000-01-01T00:00:00Z" }, { materials: [] },
      { materials: [...mail.materials].reverse() }, { previous_id: randomUUID() }, { previous_id: undefined },
    ]) {
      await assert.rejects(claim({ ...mail, ...change }), { code: "40001" });
    }
    await rows("update estimate_materials set quantity=quantity+1 where estimate_id=$1", [mail.estimate_id]);
    await assert.rejects(claim(), { code: "40001" });
    assert.deepEqual(await history(), []);
  });

  it("元の相談に複数のアドレスが混入していても履歴を作成しない", async () => {
    const recipient = "a@example.test,b@example.test";
    await db.exec("reset role");
    await rows("update repair_inquiries set email=$1", [recipient]);
    await login(owner);
    await assert.rejects(claim({ ...mail, recipient }), { code: "23514" });
    assert.deepEqual(await history(), []);
  });

  it("本人の下書きで送信開始し、確認IDを一度だけ使い、完了後の書き換えを拒否する", async () => {
    assert.equal(await claim({ ...mail, owner_id: other, status: "accepted" }), mail.id);
    const [entry] = await history();
    assert.ok(entry.created_at);
    const { previous_id, materials, estimate_updated_at, ...expected } = mail;
    assert.equal(previous_id, null);
    assert.equal(materials.length, 3);
    assert.ok(estimate_updated_at);
    assert.deepEqual(entry, { ...expected, owner_id: owner, status: "sending", created_at: entry.created_at, finished_at: null });
    for (const invalid of ["sending", "delivered", null]) {
      await assert.rejects(finish(invalid), { code: "22023" });
    }
    assert.equal(await finish("accepted"), mail.id);
    await assert.rejects(finish("failed"), { code: "40001" });
    await assert.rejects(claim({ ...mail, previous_id: mail.id }), { code: "40001" });
    await assert.rejects(claim({ ...mail, id: randomUUID() }), { code: "40001" });
    const [done] = await history();
    assert.ok(done.finished_at);
    assert.deepEqual(done, { ...entry, status: "accepted", finished_at: done.finished_at });
  });

  it("見積の削除後も結果を確定でき、再作成後は直前の履歴を確認してから再送できる", async () => {
    await claim();
    await rows("delete from estimates where id=$1", [mail.estimate_id]);
    await assert.rejects(claim(), { code: "P0002" });
    await finish("failed");
    const [failed] = await history();
    assert.equal(failed.status, "failed");
    const replacement = await saveAndPreview(key, []);
    assert.notEqual(replacement.estimate_id, mail.estimate_id);
    await assert.rejects(claim(replacement), { code: "40001" });
    assert.equal(await claim({ ...replacement, previous_id: mail.id }), replacement.id);
    await finish("accepted", replacement.id);
    const [newest, old] = await history();
    assert.equal(newest.status, "accepted");
    assert.deepEqual(old, failed);
    const resend = { ...replacement, id: randomUUID(), previous_id: replacement.id };
    assert.equal(await claim(resend), resend.id);
  });

  it("送信中・結果不明では再確認や見積再作成をしても再送不可、別相談の送信は可能", async () => {
    await claim();
    const retry = { ...mail, id: randomUUID(), previous_id: mail.id };
    await assert.rejects(claim(retry), { code: "40001" });
    await finish("unknown");
    await assert.rejects(finish("accepted"), { code: "40001" });
    await assert.rejects(claim(retry), { code: "40001" });
    await rows("delete from estimates where id=$1", [mail.estimate_id]);
    const replacement = await saveAndPreview();
    await assert.rejects(claim({ ...replacement, previous_id: mail.id }), { code: "40001" });
    assert.equal((await history())[0].status, "unknown");
    const another = await saveAndPreview(second);
    assert.equal(await claim(another), another.id);
  });
});
