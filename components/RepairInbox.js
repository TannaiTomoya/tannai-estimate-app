import Link from "next/link";
import { STATUS_LABELS } from "@/lib/constants";
import styles from "./repair-inbox.module.css";

const receivedTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function ReplyAddress({ email }) {
  // リンクは宛先が1件と分かる場合だけ。ほかは原文を表示する。
  if (!/^[a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email)) {
    return <p>{email}</p>;
  }

  return (
    <a className={styles.reply} href={`mailto:${email}`}>
      <span>メールで返信</span>
      <bdi>{email}</bdi>
    </a>
  );
}

function Message({ text, full }) {
  const preview = Array.from(text.replace(/\s+/g, " ").trim());
  if (full || (preview.length <= 64 && text.split("\n").length <= 3)) {
    return <p className={styles.message}>{text}</p>;
  }

  return (
    <details className={styles.details}>
      <summary>
        <span className={styles.preview}>
          {preview.slice(0, 64).join("")}{preview.length > 64 ? "…" : ""}
        </span>
        <span className={styles.expand}>全文を読む</span>
        <span className={styles.collapse}>本文を閉じる</span>
      </summary>
      <p className={styles.message}>{text}</p>
    </details>
  );
}

function Inquiry({ item, reference = false }) {
  const { estimate, classification, head } = item;
  const { kindLabel, time, gross, basisLabel } = head ? {
    kindLabel: "改良ヘッドの作例",
    time: `${head.quantity}台`,
    gross: head.gross,
    basisLabel: "お客様の試算額です。正式な見積もりには反映されません。",
  } : classification;
  const status = estimate && STATUS_LABELS[estimate.status];

  return (
    <article className={styles.inquiry}>
      <div>
        <div className={styles.receipt}>
          {!reference && (
            <strong className={estimate ? styles.created : styles.pending}>
              {estimate ? "見積作成済み" : "見積未作成"}
              {status ? `（${status}）` : ""}
            </strong>
          )}
          <time dateTime={item.received_at}>
            {receivedTime.format(new Date(item.received_at))} 受付
          </time>
        </div>
        <h3 className={styles.customer}>
          {item.company && <bdi>{item.company}</bdi>}
          <span><bdi>{item.name}</bdi> 様</span>
        </h3>
        <ReplyAddress email={item.email} />
        <Message text={head ? head.body : item.message} full={reference} />
        {head && (
          <div className={styles.comparison}>
            <p>{head.size}</p>
            <p>{head.plates}</p>
            {head.shaft && <p>{head.shaft}</p>}
            <div className={styles.drawings}>
              <a className={styles.reply} href={head.cadUrl} target="_blank" rel="noopener noreferrer">
                CAD図面を開く <span aria-hidden="true">↗</span>
              </a>
              <a className={styles.reply} href={head.estimateUrl} target="_blank" rel="noopener noreferrer">
                {head.shaft ? "訂正後の材料明細・試算条件と図面を確認" : "試算条件と図面を確認"} <span aria-hidden="true">↗</span>
              </a>
            </div>
            <p className={styles.basis}>図面は相談用です。製作には使用できません。</p>
          </div>
        )}
      </div>
      <div className={styles.quote}>
        <p>{[kindLabel, time].filter(Boolean).join(" ・ ")}</p>
        <p className={styles.amount}>
          {gross.endsWith("円") && <span>{head ? "参考概算（税込）" : "概算（税込）"}</span>}
          <strong>{gross}</strong>
        </p>
        {basisLabel !== gross && <p className={styles.basis}>{basisLabel}</p>}
        {!reference && estimate && (
          <p className={styles.comparison}>
            見積書（税込） <strong>{Number(estimate.total_with_tax).toLocaleString("ja-JP")}円</strong>
            {estimate.estimate_no && <small>見積番号 {estimate.estimate_no}</small>}
          </p>
        )}
        {!reference && (
          <Link
            className={estimate ? styles.open : styles.create}
            href={estimate
              ? `/estimates/${encodeURIComponent(estimate.id)}`
              : `/estimates/new?inquiry=${encodeURIComponent(item.request_key)}`}
            aria-label={`${item.name}様の見積書を${estimate ? "見る" : "作成"}`}
          >
            {estimate ? "見積書を見る" : "見積書を作成"}
          </Link>
        )}
      </div>
    </article>
  );
}

export function RepairInbox({ items = [], error, page = 1, hasNext }) {
  return (
    <section id="inquiries" className={`${styles.panel} no-print`}>
      <header className={styles.heading}>
        <h2>ホームページからの修理相談</h2>
        {!error && (items.length ? "新しい順" : "修理相談はありません")}
      </header>
      {error ? (
        <p role="alert" className={styles.error}>
          修理相談を読み込めませんでした。時間をおいて再読み込みしてください。
        </p>
      ) : (
        items.map((item) => <Inquiry key={item.request_key} item={item} />)
      )}
      {(page > 1 || hasNext) && (
        <nav className={styles.pages} aria-label="修理相談のページ">
          {page > 1 && (
            <Link href={`/estimates?inbox=${page - 1}#inquiries`}>新しい相談へ</Link>
          )}
          <span aria-current="page">{page}ページ</span>
          {hasNext && (
            <Link href={`/estimates?inbox=${page + 1}#inquiries`}>以前の相談へ</Link>
          )}
        </nav>
      )}
    </section>
  );
}

function pricingGuidance({ basis, time }) {
  if (basis === "history") {
    return "過去の見積もりから出した概算は参考額です。今回の工賃と材料費を確認してください。";
  }
  if (basis === "standard") {
    return "標準料金を入力済みです。作業時間を確認し、必要に応じて材料費を追加してください。";
  }
  if (basis === "manual" && time?.includes("50")) {
    return "50分前後は「単価と工賃」で「40〜50分」か「50〜60分」を選んでください。";
  }
  return "「見積の種類」を選び、「単価と工賃」で料金を設定してください。";
}

export function InquiryReference({ item }) {
  if (!item) return null;

  return (
    <section className={`${styles.panel} no-print`}>
      <header className={styles.heading}>
        <h2>元の修理相談</h2>
        <span>社内用・印刷対象外</span>
      </header>
      <Inquiry item={item} reference />
      {!item.estimate && (
        <p className={styles.guidance}>
          {pricingGuidance(item.classification)}
          保存してもお客様には送信されません。
        </p>
      )}
    </section>
  );
}
