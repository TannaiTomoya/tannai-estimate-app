import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// 0011で敬称を分離する前のDBにも、既存データを変換せずに追加できることを確かめる。
test("従来形式の見積・材料・実績は受付導入と新規受注で不変。受付と無関係の見積も編集できる",async t=>{
  const db=new PGlite({extensions:{pgcrypto}});
  t.after(()=>db.close());
  const owner=randomUUID(), second=randomUUID();
  const path=new URL("../supabase/migrations/",import.meta.url);
  const load=async name=>db.exec(await readFile(new URL(name,path),"utf8"));
  const read=async (sql,args=[]) => (await db.query(sql,args)).rows;
  const login=async uid=>{
    await db.exec("set role authenticated");
    await read("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
  };
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema kenki_private;
    grant usage on schema auth, kenki_private to authenticated;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
  `);
  await read("insert into auth.users values ($1),($2)",[owner,second]);
  const base=(await readdir(path)).filter(n=>/^000[1-8]_/.test(n)).sort();
  assert.equal(base.length,8);
  for (const file of base) await load(file);
  await login(owner);
  const estimate={customer_name:"架空工場 御中",title:"以前の修理",estimate_date:"2026-08-26",
    labor_cost:2000,unit_price:2000,subtotal:2200,tax_amount:220,total_with_tax:2420};
  const materials=[{name:"試験材料",quantity:2,unit_purchase_price:100,line_total:200}];
  const [{id}]=await read("select save_estimate(null,$1,$2) as id",[JSON.stringify(estimate),JSON.stringify(materials)]);
  await read(`insert into estimate_results (estimate_id,user_id,actual_worker_count,actual_days,actual_order_amount,completed_on)
    values($1,$2,1,1,2420,'2026-08-27')`,[id,owner]);
  const snapshot=async()=>({
    estimate:await read("select * from estimates where id=$1",[id]),
    materials:await read("select * from estimate_materials where estimate_id=$1",[id]),
    results:await read("select * from estimate_results where estimate_id=$1",[id]),
  });
  const before=await snapshot();
  for(const rows of Object.values(before)) assert.equal(rows.length,1);
  await db.exec("reset role");
  await load("20261226093055_repair_cases.sql");
  await login(owner);
  assert.deepEqual(await snapshot(),before);
  const [{receipt}]=await read("select open_repair_case($1,$2) as receipt",[randomUUID(),JSON.stringify({
    channel:"visit",source:"repeat",customer:"架空農園",contact:"店頭",machine:"取付金具",
    symptom:"曲がり",handler:"試験係",next_at:"2026-12-27T10:00:00+09:00",
  })]);
  const draft={...estimate,customer_name:"架空農園 様",customer_honorific:"様",title:"別の修理",
    pricing_mode:"short",short_work_option_id:10};
  const [{new_id}]=await read("select save_case_estimate($1,$2,$3,true) as new_id",
    [receipt,JSON.stringify(draft),JSON.stringify(materials)]);
  assert.notEqual(new_id,id);
  await read("select record_case_step($1,1,'presented',$2)",[receipt,JSON.stringify({
    recipient:"架空の発注者",amount:2420,confirmed:true,
  })]);
  await read("select record_case_step($1,2,'won','{}')",[receipt]);
  assert.deepEqual(await read("select status,customer_name from estimates where id=$1",[new_id]),
    [{status:"won",customer_name:"架空農園 様"}]);
  assert.deepEqual(await snapshot(),before);
  await login(second);
  assert.deepEqual(await read("select id from repair_cases"),[]);
  await login(owner);
  await read("select save_estimate($1,$2,$3)",[id,JSON.stringify({...estimate,status:"won"}),JSON.stringify(materials)]);
  const after=await snapshot();
  assert.equal(after.estimate[0].status,"won");
  assert.equal(after.estimate[0].customer_name,estimate.customer_name);
  assert.deepEqual(after.results,before.results);
  assert.equal(after.materials.length,1);
  for (const key of ["name","quantity","unit_purchase_price","line_total","user_id","estimate_id"]) {
    assert.equal(after.materials[0][key],before.materials[0][key]);
  }
});
