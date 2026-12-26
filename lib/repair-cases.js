// この窓口ではHPの原票、宛先、送信履歴には触れない。
export const channels = { phone: "電話", visit: "来店" };
export const origins = { referral: "紹介", repeat: "以前利用", search: "検索", other: "その他", unknown: "不明" };
export const stages = {
  open: "受付済み", draft: "見積作成済み", presented: "返事待ち", won: "受注",
  done: "完了", lost: "失注", declined: "当社辞退",
};
export const steps = { contacted: "連絡済み", missed: "不通", presented: "紙で提示", won: "受注", done: "完了", lost: "失注", declined: "当社辞退" };
const uuid = v => typeof v === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
const absent = "受付が見つかりません。";
const failure = "保存を確認できません。一覧で状態を確認してください。";
const invalid = "入力内容と日時を確認してください。";
const plus9 = 9 * 3600000;
export function jst(value) {
  return new Date(new Date(value).getTime() + plus9).toISOString().slice(0,16);
}
export function dateLabel(value) {
  return value ? jst(value).replace("T"," ").replaceAll("-","/") : "未設定";
}
export function monthWindow(month) {
  if (!/^20\d\d-(?:0[1-9]|1[012])$/.test(month)) return null;
  const [y,m] = month.split("-").map(Number);
  return [m-1,m].map(i=>new Date(Date.UTC(y,i,1)-plus9).toISOString());
}
function toTime(raw) {
  if (!raw) return null;
  if (!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(raw)) return false;
  const d = new Date(raw+":00+09:00");
  return Number.isFinite(d.getTime()) && jst(d)===raw ? d.toISOString() : false;
}
export function ratio(n,d) {
  return d ? String(Math.round(n*1000/d)/10)+"%" : "算出なし";
}
export function caseTotals(rows) {
  const counts = { total: rows.length, phone: 0, visit: 0, issued: 0, presented: 0,
    won: 0, lost: 0, declined: 0, pending: 0, decided: 0, afterWon: 0, afterDecided: 0 };
  for (const c of rows) {
    counts[c.channel]++;
    if (c.issued_at) counts.issued++;
    if (c.presented_at) counts.presented++;
    const win = c.state==="won" || c.state==="done";
    if (!win && c.state!=="lost" && c.state!=="declined") {
      counts.pending++;
      continue;
    }
    counts.decided++;
    counts[win ? "won" : c.state]++;
    if (c.presented_at) {
      counts.afterDecided++;
      if (win) counts.afterWon++;
    }
  }
  return counts;
}

const summary = "id,case_no,received_at,customer,machine,handler,channel,source,next_at,issued_at,presented_at,state,estimate_id,estimate_no,presented_amount";
function own(db,uid,fields,options) {
  if (!uid) throw new Error(absent);
  return db.from("repair_cases").select(fields,options).eq("owner_id",uid);
}
export function overdue(db,uid,now) {
  return own(db,uid,"id,case_no,handler,next_at,machine").lt("next_at",now.toISOString()).order("next_at").limit(10);
}
export async function linkedEstimate(db,uid,id) {
  if (!uid || !uuid(id)) return null;
  const {data,error}=await db.from("estimates").select("id,estimate_no,total_with_tax,status")
    .eq("user_id",uid).eq("id",id).maybeSingle();
  if (error) throw new Error("関連見積を確認できません。");
  return data;
}
export function allowedSteps(state,amount) {
  if (state==="won") return ["done"];
  if (!["open","draft","presented"].includes(state)) return [];
  return ["contacted","missed",...(state!=="open" && amount>0 ? ["presented"] : []),
    ...(state==="presented" ? ["won","lost"] : []),"declined"];
}
export async function readCase(db,uid,id) {
  if (!uid || !uuid(id)) return null;
  const {data,error}=await own(db,uid,"*").eq("id",id).maybeSingle();
  if (error) throw new Error("受付を確認できません。");
  return data;
}
export async function forEstimate(db,uid,id) {
  if (!uid || !uuid(id)) return null;
  const {data,error}=await own(db,uid,"id,case_no,state").eq("estimate_id",id).maybeSingle();
  if (error) throw new Error("受付との関連を確認できません。");
  return data;
}
export async function checkCaseEdit(db,uid,id,status) {
  if (!uid || !uuid(id)) return false;
  const receipt=await forEstimate(db,uid,id);
  return !receipt || status===(receipt.state==="declined" ? "lost" : receipt.state);
}
export async function monthCases(db,uid,month) {
  const bounds = typeof month==="string" && monthWindow(month);
  if (!bounds || !uid) throw new Error(invalid);
  // 月の全件を取得。取得中の新規登録でページがずれた場合だけ最初から読み直す。
  for (let attempt=0;attempt<2;attempt++) {
    const rows=[], seen=new Set();
    let total;
    for (;;) {
      const {data,error,count}=await own(db,uid,summary,{count:"exact"})
        .gte("received_at",bounds[0]).lt("received_at",bounds[1])
        .order("received_at",{ascending:false}).order("id").range(rows.length,rows.length+199);
      if (error || !data) throw new Error("集計を取得できません。");
      total ??= count;
      if (total!==count) break;
      for (const r of data) seen.add(r.id);
      rows.push(...data);
      if (seen.size!==rows.length) break;
      if (total!=null ? rows.length===total : !data.length) return rows;
      if (!data.length || (total!=null && rows.length>total)) break;
    }
  }
  throw new Error("集計中に受付が変わりました。再表示してください。");
}

function result({data,error}) {
  if (!error && uuid(data)) return {id:data};
  if (error?.code==="P0002") return {error:absent};
  if (error?.code==="P0001") return {error:"状態または見積金額が変わりました。再表示し、最新の提示と結果を確認してください。"};
  if (["23514","22023","23502"].includes(error?.code)) return {error:invalid};
  return {error:failure};
}
function fields(data,limits) {
  const values={};
  for (const [name,max] of Object.entries(limits)) {
    const v=data.get(name)??"";
    if(typeof v!=="string" || v.trim().length>max) return null;
    values[name]=v.trim();
  }
  return values;
}
export async function openCase(db,uid,token,form) {
  if (!uid || !uuid(token)) return {error:absent};
  const v=fields(form,{customer:100,contact:120,machine:100,symptom:800,handler:50,use_by:100,channel:8,source:12});
  if (!v || !Object.hasOwn(channels,v.channel) || !Object.hasOwn(origins,v.source) ||
    !v.customer || !v.machine || !v.contact || !v.symptom || !v.handler) return {error:invalid};
  v.next_at=toTime(form.get("next_at"));
  v.reply_by=toTime(form.get("reply_by"));
  if (!v.next_at || v.reply_by===false) return {error:invalid};
  return result(await db.rpc("open_repair_case",{p_token:token,p_data:v}));
}
export async function caseStep(db,uid,id,version,form) {
  if (!uid || !uuid(id) || !Number.isInteger(version)) return {error:absent};
  const step=form.get("step");
  const data=fields(form,{note:500,recipient:100});
  if (!data || !Object.hasOwn(steps,step)) return {error:invalid};
  data.next_at=toTime(form.get("next_at"));
  if (data.next_at===false || (step==="missed" && !data.next_at)) return {error:"不通の場合は次の連絡日時を指定してください。"};
  if (step==="presented") {
    data.amount=Number(form.get("amount"));
    data.confirmed=form.get("confirmed")==="on";
    if(!data.recipient || !data.confirmed || !(data.amount>0)) return {error:"受取人と提示金額を確認してください。"};
  }
  const c=await readCase(db,uid,id);
  if(!c) return {error:absent};
  if(c.version!==version) return {error:"受付の内容が更新されました。再表示してください。"};
  const quote=c.estimate_id ? await linkedEstimate(db,uid,c.estimate_id) : null;
  if (c.estimate_id && !quote) return {error:absent};
  if (!allowedSteps(c.state,quote?.total_with_tax).includes(step)) return {error:invalid};
  if ((step==="presented" && quote.total_with_tax!==data.amount) ||
      (step==="won" && quote && quote.total_with_tax!==c.presented_amount)) {
    return {error:"見積額が変わりました。最新の金額で提示を確認してください。"};
  }
  return result(await db.rpc("record_case_step",{p_case:id,p_version:version,p_step:step,p_data:data}));
}
export async function saveCaseEstimate(db,uid,payload,row,materials) {
  const {caseId:id,confirmed}=payload;
  if (!uid || !uuid(id) || payload.id!=null || Object.hasOwn(payload,"inquiryKey")) return {error:absent};
  if(confirmed!==true || row.status!=="draft" || !(row.labor_cost>0 && row.total_with_tax>0) ||
     payload.confirmedAmount!==row.total_with_tax) return {error:"確認時の金額と明細を見直してください。"};
  const c=await readCase(db,uid,id);
  if(!c) return {error:absent};
  if(c.estimate_id || c.issued_at || c.state!=="open") return {error:"処理済みです。受付に戻って確認してください。"};
  return result(await db.rpc("save_case_estimate",{p_case:id,p_estimate:row,p_materials:materials,p_confirmed:true}));
}
