"use client";
import { useActionState, useState } from "react";
import { register, logStep } from "./actions";
import { allowedSteps, origins, steps } from "@/lib/repair-cases";
import s from "./desk.module.css";

function Submit({state,pending,label}) {
  return <>
    {state?.error && <p role="alert" className={s.warn}>{state.error}</p>}
    <button type="submit" className={s.primary} disabled={pending}>{pending ? "記録中…" : label}</button>
  </>;
}

export function Reception({token}) {
  const [state,action,pending]=useActionState(register.bind(null,token),null);
  return <form action={action} className={s.panel}>
    <div className={s.grid}>
      <fieldset className={s.options}><legend>最初の窓口</legend>
        <label><input required type="radio" name="channel" value="phone" />電話</label>
        <label><input required type="radio" name="channel" value="visit" />来店</label>
      </fieldset>
      <label>知ったきっかけ<select name="source" defaultValue="unknown">
        {Object.entries(origins).map(([v,t])=><option key={v} value={v}>{t}</option>)}
      </select></label>
      <label>お名前・会社名<input name="customer" required maxLength={100} autoComplete="off"/></label>
      <label>折り返し先・連絡方法<input name="contact" required maxLength={120} placeholder="電話番号、または来店予定など" autoComplete="off"/></label>
      <label>機械・部品<input name="machine" required maxLength={100} placeholder="例　田植機のフレーム"/></label>
      <label>担当者<input name="handler" required maxLength={50} autoComplete="off"/></label>
      <label className={s.full}>症状・相談内容<textarea rows={2} name="symptom" required maxLength={800} placeholder="お客様の言葉をそのまま記録"/></label>
      <label>使いたい時期（任意）<input name="use_by" maxLength={100} placeholder="例　明日の朝"/></label>
      <label>返事の希望日時（任意）<input type="datetime-local" name="reply_by"/></label>
      <label>次に連絡する約束<input type="datetime-local" required name="next_at"/></label>
      <p className={s.hint}>日時は日本時間です。修理の納期とは別に、途中経過を伝える時刻を決めてください。</p>
    </div>
    <Submit state={state} pending={pending} label="受付番号を発行"/>
  </form>;
}

export function Progress({id,version,stage,amount}) {
  const [state,action,pending]=useActionState(logStep.bind(null,id,version),null);
  const [type,setType]=useState("");
  const options=allowedSteps(stage,amount);
  const present=type==="presented";
  return <form action={action} className={s.panel}>
    <h2>対応を記録</h2>
    <div className={s.grid}>
      <label>実際に行ったこと<select name="step" required value={type} onChange={e=>setType(e.target.value)}>
        <option value="">選んでください</option>
        {options.map(k=><option key={k} value={k}>{k==="presented"&&stage==="presented" ? "紙で再提示" : steps[k]}</option>)}
      </select></label>
      {["contacted","missed","presented"].includes(type) &&
        <label>次回連絡（{type==="missed"?"必須":"空欄なら予定なし"}）<input name="next_at" type="datetime-local" required={type==="missed"}/></label>}
      {present && <>
        <label>確認済みの受取人<input required name="recipient" maxLength={100}/></label>
        <input type="hidden" name="amount" value={amount}/>
        <label className={s.inline}><input type="checkbox" name="confirmed" required/>受取権限を確認し、税込{amount.toLocaleString("ja-JP")}円の見積書を手渡しました</label>
      </>}
      {type && <label className={s.full}>経過・理由（任意）<input name="note" maxLength={500}/></label>}
    </div>
    <p className={s.hint}>記録時刻が履歴に残ります。受注は発注が確認できた時だけ選んでください。外部への送信はありません。</p>
    <Submit state={state} pending={pending} label={type ? steps[type]+"を記録" : "対応を記録"}/>
  </form>;
}
