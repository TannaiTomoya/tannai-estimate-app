import assert from "node:assert/strict";
import { it } from "node:test";
import { randomUUID } from "node:crypto";
import { readCase, linkedEstimate, forEstimate, checkCaseEdit, monthCases, overdue,
  openCase, caseStep, saveCaseEstimate, jst, monthWindow, caseTotals, ratio } from "./repair-cases.js";

const uid=randomUUID(), other=randomUUID(), id=randomUUID(), quote=randomUUID();
const initial={owner_id:uid,id,received_at:"2026-12-01T01:00:00.000Z",version:1,
  channel:"visit",state:"open",next_at:"2026-12-02T00:00:00.000Z"};
const foreign={...initial,id:randomUUID(),owner_id:other,estimate_id:randomUUID()};
const draft={...initial,state:"draft",estimate_id:quote,issued_at:initial.received_at};
const row={status:"draft",labor_cost:2000,total_with_tax:2200};
const payload={caseId:id,confirmed:true,confirmedAmount:2200};
const intake={customer:" 架空 ",contact:"店頭",machine:"金具",handler:"担当",channel:"phone",
  source:"unknown",symptom:"摩耗",next_at:"2027-01-01T08:00"};
const shown={step:"presented",amount:"2200",confirmed:"on",recipient:"架空の発注者"};
const form=o=>new Map(Object.entries(o));

// RLSをあえて持たないテストダブル。絞り込みと書き込み要求をDBから独立して確認。
function mock(first=initial) {
  const db={
    repair_cases:[first,foreign],
    estimates:[{id:quote,user_id:uid,...row},{id:foreign.estimate_id,user_id:other,...row}],
    calls:[], reads:0, pages:0,
    from(table) {
      db.reads++;
      let rows=db[table];
      return {
        select(){return this;},
        eq(k,v){rows=rows.filter(r=>r[k]===v);return this;},
        lt(k,v){rows=rows.filter(r=>r[k]<v);return this;},
        gte(k,v){rows=rows.filter(r=>r[k]>=v);return this;},
        order(){return this;},
        limit(n){return {data:rows.slice(0,n)};},
        range(a,b){
          const data=rows.slice(a,b+1);
          const count=rows.length;
          db.onPage?.(++db.pages);
          return {data,count,error:db.error};
        },
        maybeSingle(){assert.ok(rows.length<2);return {data:rows[0]??null,error:db.error};},
      };
    },
    rpc(name,params){db.calls.push([name,params]);return db.response??{data:id};},
  };
  return db;
}

it("未認証なら受付・見積・結果・月次・期限超過・逆引きをDB照会前に止める",async()=>{
  const db=mock();
  assert.equal(await readCase(db,null,id),null);
  assert.equal(await linkedEstimate(db,null,quote),null);
  assert.equal(await forEstimate(db,null,quote),null);
  assert.equal(await checkCaseEdit(db,null,quote,"draft"),false);
  await assert.rejects(monthCases(db,null,"2026-12"));
  assert.throws(()=>overdue(db,null,new Date()));
  assert.ok((await openCase(db,null,id,form(intake))).error);
  assert.ok((await caseStep(db,null,id,1,form({step:"contacted"}))).error);
  assert.ok((await saveCaseEstimate(db,null,payload,row,[])).error);
  assert.deepEqual(db.calls,[]);
  assert.equal(db.reads,0);
});

it("本人のIDでも形式不正や無効な版・月は照会せず、画面操作を受け付けない",async()=>{
  const db=mock();
  const bad="abc";
  assert.equal(await readCase(db,uid,bad),null);
  assert.equal(await linkedEstimate(db,uid,bad),null);
  assert.equal(await forEstimate(db,uid,bad),null);
  assert.equal(await checkCaseEdit(db,uid,bad,"draft"),false);
  await assert.rejects(monthCases(db,uid,"2026-13"));
  assert.ok((await openCase(db,uid,bad,form(intake))).error);
  assert.ok((await caseStep(db,uid,bad,1,form({step:"contacted"}))).error);
  assert.ok((await caseStep(db,uid,id,null,form({step:"contacted"}))).error);
  assert.ok((await saveCaseEstimate(db,uid,{...payload,caseId:bad},row,[])).error);
  assert.equal(db.reads,0);
  assert.deepEqual(db.calls,[]);
});

it("他人の詳細・逆引き・期限超過・月別一覧を除外し、別の本人の見積も混同しない",async()=>{
  const db=mock(draft);
  const another=randomUUID();
  db.estimates.push({...db.estimates[0],id:another});
  db.repair_cases.push({...initial,id:randomUUID(),estimate_id:another,received_at:"2025-01-01",next_at:"2030-01-01"});
  assert.equal(await readCase(db,uid,id),draft);
  assert.equal(await forEstimate(db,uid,quote),draft);
  assert.equal((await linkedEstimate(db,uid,quote)).id,quote);
  assert.equal(await readCase(db,uid,foreign.id),null);
  assert.equal(await forEstimate(db,uid,foreign.estimate_id),null);
  assert.equal(await linkedEstimate(db,uid,foreign.estimate_id),null);
  assert.deepEqual((await overdue(db,uid,new Date("2026-12-03"))).data,[draft]);
  assert.deepEqual(await monthCases(db,uid,"2026-12"),[draft]);
});

it("画面表示後に本人が変わった場合、他人の受付は不存在と同じ拒否で見積・経過は不変",async()=>{
  const db=mock(), c=await readCase(db,uid,id);
  const before=structuredClone(db.repair_cases);
  const f=form({step:"contacted",owner_id:uid});
  const absent=await caseStep(db,other,randomUUID(),1,f);
  assert.ok(absent.error);
  assert.deepEqual(await caseStep(db,other,c.id,c.version,f),absent);
  assert.deepEqual(await saveCaseEstimate(db,other,payload,row,[]),absent);
  assert.deepEqual(db.calls,[]);
  assert.deepEqual(db.repair_cases,before);
});

it("本人の受付は指定した項目だけで登録し、日時を日本時間から変換する",async()=>{
  const db=mock();
  assert.deepEqual(await openCase(db,uid,id,form({...intake,owner_id:other,state:"won",id,role:"admin"})),{id});
  assert.deepEqual(db.calls,[["open_repair_case",{p_token:id,p_data:{...intake,customer:"架空",use_by:"",
    reply_by:null,next_at:"2026-12-31T23:00:00.000Z"}}]]);
  for (const invalid of [{channel:"web"},{source:"constructor"},{customer:" "},{contact:""},
    {machine:""},{handler:""},{symptom:""},{symptom:"a".repeat(801)},{reply_by:"2026-02-29T10:00"},{next_at:""}]) {
    assert.ok((await openCase(db,uid,id,form({...intake,...invalid}))).error);
  }
  assert.equal(db.calls.length,1);
});

it("金額を確認した新しい下書き1通だけ許可し、既存見積・HP・発行済み・状態の混入を拒否",async()=>{
  const db=mock();
  for(const patch of [{id:quote},{inquiryKey:quote},{confirmed:false},{confirmedAmount:2199}]) {
    assert.ok((await saveCaseEstimate(db,uid,{...payload,...patch},row,[])).error);
  }
  for (const patch of [{status:"won"},{labor_cost:0},{total_with_tax:0}]) {
    const r={...row,...patch};
    assert.ok((await saveCaseEstimate(db,uid,{...payload,confirmedAmount:r.total_with_tax},r,[])).error);
  }
  for(const patch of [{estimate_id:quote},{issued_at:initial.received_at},{state:"declined"}]) {
    db.repair_cases[0]={...initial,...patch};
    assert.ok((await saveCaseEstimate(db,uid,payload,row,[])).error);
  }
  db.repair_cases[0]=initial;
  assert.deepEqual(await saveCaseEstimate(db,uid,payload,row,[]),{id});
  assert.deepEqual(db.calls,[["save_case_estimate",{p_case:id,p_estimate:row,p_materials:[],p_confirmed:true}]]);
});

it("版・受取人・金額・提示確認・不通時の次回連絡が揃わなければ経過を記録しない",async()=>{
  const db=mock(draft);
  for (const patch of [{confirmed:""},{recipient:"  "},{amount:"0"},{amount:"2400"},{step:"won"},{step:"missed"},{step:"other"}]) {
    assert.ok((await caseStep(db,uid,id,1,form({...shown,...patch}))).error);
  }
  assert.ok((await caseStep(db,uid,id,0,form(shown))).error);
  assert.deepEqual(await caseStep(db,uid,id,1,form({...shown,user_id:other,state:"won"})),{id});
  assert.deepEqual(db.calls,[["record_case_step",{p_case:id,p_version:1,p_step:"presented",
    p_data:{note:"",next_at:null,recipient:shown.recipient,confirmed:true,amount:2200}}]]);
});

it("別担当の関連見積・金額改定・確定済みの再操作を拒否し、現行額での受注と完了は許可",async()=>{
  const c={...draft,state:"presented",presented_amount:2200};
  const db=mock({...c,estimate_id:foreign.estimate_id});
  const act=step=>caseStep(db,uid,id,1,form({step}));
  assert.ok((await act("contacted")).error);
  db.repair_cases[0]={...c,presented_amount:1100};
  assert.ok((await act("won")).error);
  db.repair_cases[0]={...c,state:"lost"};
  assert.ok((await act("done")).error);
  assert.deepEqual(db.calls,[]);
  db.repair_cases[0]=c;
  assert.deepEqual(await act("won"),{id});
  db.repair_cases[0]={...c,state:"won"};
  assert.ok((await act("contacted")).error);
  assert.deepEqual(await act("done"),{id});
});

it("既存見積の状態は通常分のみ直接変更でき、受付連動分の金額編集は許可",async()=>{
  const db=mock(draft);
  assert.equal(await checkCaseEdit(db,uid,randomUUID(),"won"),true);
  assert.equal(await checkCaseEdit(db,uid,quote,"won"),false);
  assert.equal(await checkCaseEdit(db,uid,quote,"draft"),true);
  db.repair_cases[0]={...draft,state:"declined"};
  assert.equal(await checkCaseEdit(db,uid,quote,"lost"),true);
  assert.equal(await checkCaseEdit(db,uid,quote,"declined"),false);
  db.error={code:"offline"};
  await assert.rejects(checkCaseEdit(db,uid,quote,"lost"));
  await assert.rejects(linkedEstimate(db,uid,quote));
  await assert.rejects(readCase(db,uid,id));
  await assert.rejects(monthCases(db,uid,"2026-12"));
});

it("通信結果が不明な時は成功扱いや自動再送をしない。DBの拒否は内部詳細を返さない",async()=>{
  const db=mock();
  for(const code of ["P0001","P0002","22023","offline"]) {
    db.response={error:{code,message:"private"}};
    const v=await openCase(db,uid,id,form(intake));
    assert.ok(v.error && !v.error.includes("private"));
  }
  assert.equal(db.calls.length,4);
});

it("初回受付月は日本時間で判定し、年越しの両側を混ぜない",async()=>{
  const db=mock();
  assert.deepEqual(monthWindow("2026-12"),["2026-11-30T15:00:00.000Z","2026-12-31T15:00:00.000Z"]);
  const times=["2026-11-30T14:59:59.999Z","2026-11-30T15:00:00.000Z","2026-12-31T14:59:59.999Z","2026-12-31T15:00:00.000Z"];
  db.repair_cases=times.map(received_at=>({...initial,received_at,id:randomUUID()}));
  assert.equal(jst(times[3]),"2027-01-01T00:00");
  assert.deepEqual(await monthCases(db,uid,"2026-12"),db.repair_cases.slice(1,3));
});

it("201件の月で取得中に新しい受付が増えても重複しない。不整合が続けば集計を止める",async()=>{
  const db=mock();
  db.repair_cases=Array.from({length:201},()=>({...initial,id:randomUUID()}));
  db.onPage=n=>{if(n===1) db.repair_cases.unshift({...initial,id:randomUUID()});};
  const all=await monthCases(db,uid,"2026-12");
  assert.equal(all.length,202);
  assert.equal(new Set(all.map(r=>r.id)).size,202);
  db.repair_cases[201]=db.repair_cases[1];
  await assert.rejects(monthCases(db,uid,"2026-12"));
});

it("架空3件は完了を重複せず未決1件を除外。提示前辞退があれば2指標は異なる",()=>{
  const sample=["done","lost","presented"].map((state,i)=>({...draft,state,channel:i?"phone":"visit",presented_at:draft.issued_at}));
  assert.deepEqual(caseTotals(sample),{total:3,phone:2,visit:1,issued:3,presented:3,won:1,lost:1,
    declined:0,pending:1,decided:2,afterWon:1,afterDecided:2});
  const more=caseTotals([...sample,{...initial,state:"declined"}]);
  assert.equal(ratio(more.won,more.decided),"33.3%");
  assert.equal(ratio(more.afterWon,more.afterDecided),"50%");
  assert.equal(ratio(0,caseTotals([]).decided),"算出なし");
});

it("未認証やID不正時は明細の入力エラーに先立って一律に拒否する",async()=>{
  const db=mock();
  const missing=await caseStep(db,other,id,1,form({step:"contacted"}));
  for(const [actor,key] of [[null,id],[uid,"bad"]]) {
    assert.deepEqual(await caseStep(db,actor,key,1,form({step:"won't send"})),missing);
    assert.deepEqual(await saveCaseEstimate(db,actor,{caseId:key,confirmed:false},row,[]),missing);
  }
  await assert.rejects(monthCases(db,null,"2026-12"),/入力内容と日時/);
  assert.deepEqual(db.calls,[]);
});
