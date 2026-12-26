import Link from "next/link";
import { loadCase } from "../server";
import { Progress } from "../Forms";
import { linkedEstimate, channels, origins, stages, steps, dateLabel, jst } from "@/lib/repair-cases";
import s from "../desk.module.css";

export default async function Receipt({params}) {
  const {c,db,uid}=await loadCase((await params).id);
  const quote=c.estimate_id ? await linkedEstimate(db,uid,c.estimate_id).catch(()=>null) : null;
  const closed=["done","lost","declined"].includes(c.state);
  const list="/estimates/repairs?month="+jst(c.received_at).slice(0,7);
  const details=[
    ["初回の受付",dateLabel(c.received_at)+"　"+channels[c.channel]+" ／ "+origins[c.source]],
    ["担当者",c.handler],["お名前・会社名",c.customer],["折り返し先",c.contact],
    ["使いたい時期",c.use_by||"未定"],["返事の希望",dateLabel(c.reply_by)],
    ["当初の約束",dateLabel(c.promised_at)],["次の連絡",dateLabel(c.next_at)],
  ];
  return <main className={s.shell}>
    <Link className={s.back} href={list}>← 受付一覧と受注率</Link>
    <div className={s.head}><span className={s.mono}>{c.case_no}</span><b className={s.chip}>{stages[c.state]}</b></div>
    <h1>{c.machine}</h1><p className={s.symptom}>{c.symptom}</p>
    <dl className={s.details}>{details.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    <section className={s.panel}>
      <div className={s.head}><h2>見積もり</h2>
        {c.state==="open" && <Link className={s.primary} href={"/estimates/repairs/"+c.id+"/estimate"}>見積もりを作成</Link>}
        {quote && <Link className={s.secondary} href={"/estimates/"+quote.id}>見積の詳細・印刷へ →</Link>}
      </div>
      {quote && <p>{quote.estimate_no}　税込 <b>{quote.total_with_tax.toLocaleString("ja-JP")}円</b></p>}
      {c.estimate_id && !quote && <p className={s.warn}>関連する見積を取得できません。再表示してください。</p>}
      {c.issued_at && !c.estimate_id && <p>見積削除済み　{c.estimate_no}　受付と履歴は保持しています。</p>}
      {c.presented_at ? <p>初回提示 {dateLabel(c.presented_at)}　直近の提示額 {c.presented_amount.toLocaleString("ja-JP")}円</p> :
        <p>未提示です。作成や印刷だけでは提示に数えません。</p>}
      {quote && c.state==="presented" && c.presented_amount!==quote.total_with_tax &&
        <p className={s.warn}>前回の提示から金額が変わりました。受注前に最新の見積書を渡し、再提示を記録してください。</p>}
    </section>
    {!closed && (!c.estimate_id || quote) && <Progress key={c.version} id={c.id} stage={c.state} version={c.version} amount={quote?.total_with_tax}/>}
    <section className={s.list}>
      <h2>経過　<span>日本時間・新しい順</span></h2>
      {c.events.slice().reverse().map((event,i)=><div className={s.entry} key={c.events.length-i}>
        <small>{dateLabel(event.at)}</small><b>{steps[event.step]}</b>
        <div>{event.recipient && <p>{event.recipient}　{event.amount.toLocaleString("ja-JP")}円</p>}
          {event.note && <p>{event.note}</p>}{event.next_at && <p>次回 {dateLabel(event.next_at)}</p>}</div>
      </div>)}
      {c.issued_at && <p>見積作成　{dateLabel(c.issued_at)}　{c.estimate_no}</p>}
      <p>初回受付　{dateLabel(c.received_at)}　{channels[c.channel]}</p>
    </section>
  </main>;
}
