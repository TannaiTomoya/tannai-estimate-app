import Link from "next/link";
import { requireOperator } from "./server";
import { overdue, channels, origins, stages, monthCases, caseTotals, ratio, jst, dateLabel } from "@/lib/repair-cases";
import s from "./desk.module.css";

export const metadata={title:"電話・来店の修理受付 | 見積もりアプリ"};

function Rate({title,wins,base}) {
  return <div>
    <span>{title}（確定分）</span>
    <strong>{ratio(wins,base)}</strong>
    <small>受注 {wins}件 ／ 確定 {base}件</small>
  </div>;
}

export default async function Desk({searchParams}) {
  const {db,uid}=await requireOperator();
  const now=new Date();
  const month=(await searchParams).month ?? jst(now).slice(0,7);
  const rows=await monthCases(db,uid,month).catch(()=>null);
  const c=rows && caseTotals(rows);
  const due=await overdue(db,uid,now);
  return <main className={s.shell}>
    <Link href="/estimates" className={s.back}>← 見積もり一覧</Link>
    <header className={s.head}>
      <h1>電話・来店の修理受付</h1>
      <Link className={s.primary} href="/estimates/repairs/new">＋ 新しく受け付ける</Link>
    </header>
    <p>同じ相談への追加連絡は元の受付へ。HPの相談は従来の「修理相談」で扱います。</p>
    {due.error ? <p className={s.warn}>折り返しの予定を取得できません。</p> : due.data.length>0 &&
      <section className={s.alert}><h2>折り返し時刻を過ぎた受付　<span>全月の古い順・最大10件</span></h2>
        {due.data.map(a=><Link key={a.id} href={"/estimates/repairs/"+a.id}>{dateLabel(a.next_at)}　{a.handler}　{a.machine}　{a.case_no} →</Link>)}
      </section>}
    <section className={s.panel}>
      <div className={s.head}><h2>初回受付月の集計</h2>
        <form className={s.inline}>
          <input aria-label="受付月" type="month" name="month" min="2000-01" max="2099-12" defaultValue={typeof month==="string"?month:""} required/>
          <button className={s.secondary}>表示</button>
        </form>
      </div>
      {!c ? <p className={s.warn}>受付を取得できません。対象月と接続を確認して再表示してください。</p> : <>
        <div className={s.metrics}>
          <div><span>新規相談</span><strong>{c.total}件</strong><small>電話 {c.phone}件 ／ 来店 {c.visit}件</small></div>
          <Rate title="相談からの受注率" wins={c.won} base={c.decided}/>
          <Rate title="提示後の受注率" wins={c.afterWon} base={c.afterDecided}/>
          <div><span>未決</span><strong>{c.pending}件</strong><small>見積作成 {c.issued}件 ／ 提示 {c.presented}件</small></div>
        </div>
        <p>受注（完了含む）{c.won}件　失注 {c.lost}件　当社辞退 {c.declined}件</p>
        <p className={s.hint}>確定は受注・失注・当社辞退。提示後は紙で渡した分のみ。未決を分母に含めません。{dateLabel(now)} 時点（日本時間）</p>
      </>}
    </section>
    {rows && <section className={s.list}>
      <h2>受付一覧　<span>初回日時の新しい順</span></h2>
      {rows.length===0 && <p>この月の電話・来店受付はありません。</p>}
      {rows.map(r=><Link key={r.id} className={s.row} href={"/estimates/repairs/"+r.id}>
        <div><b>{r.case_no}</b><small>{dateLabel(r.received_at)}</small></div>
        <div><b>{r.machine}</b><small>{r.customer}　{channels[r.channel]} ／ {origins[r.source]}</small></div>
        <div><b>{stages[r.state]}</b><small>{r.presented_amount ? "提示 "+r.presented_amount.toLocaleString("ja-JP")+"円" : r.estimate_no || "提示前"}</small></div>
        <div><b>{r.handler}</b><small>{r.next_at ? "次回 "+dateLabel(r.next_at) : "連絡予定なし"}</small></div>
      </Link>)}
    </section>}
  </main>;
}
