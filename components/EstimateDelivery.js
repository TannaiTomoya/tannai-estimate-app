"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatCustomerAddress } from "@/lib/company";
import form from "./estimate-form.module.css";
import styles from "./estimate-delivery.module.css";

const dateTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo", dateStyle: "short", timeStyle: "medium",
});
const statusLabel = {
  sending: "送信中",
  accepted: "送信受付済み",
  failed: "送信失敗",
  unknown: "結果不明",
};
const unknownNotice =
  "送信結果が不明のため、再送を停止しています。Gmailの「送信済み」フォルダと、この相談の送信履歴を確認してください。";

function initialBody(customerName, customerHonorific) {
  const name = customerName?.trim().replace(/\s+/g, " ");
  const greeting = name ? `${formatCustomerAddress(name, customerHonorific)}\n\n` : "";
  return greeting + `このたびは修理のご相談をいただき、ありがとうございます。
丹内建機サービスです。

お見積書をPDFで添付いたしました。ご確認をお願いいたします。
ご不明な点がございましたら、このメールにご返信ください。

丹内建機サービス`;
}

function Addresses({ recipient, sender }) {
  return (
    <dl className={styles.addresses}>
      <dt>宛先</dt>
      <dd><strong><bdi>{recipient || "未登録"}</bdi></strong></dd>
      <dt>送信元</dt>
      <dd><bdi>{sender || "未設定"}</bdi></dd>
    </dl>
  );
}

function Message({ subject, body }) {
  return (
    <div className={styles.message}>
      <p><strong>{subject}</strong></p>
      <p>{body}</p>
    </div>
  );
}

function Quote({ estimateNo, amount }) {
  return (
    <span className={styles.quote}>
      <span>見積番号 {estimateNo || "未採番"}</span>
      <strong>{Number(amount).toLocaleString("ja-JP")}円（税込）</strong>
    </span>
  );
}

export function DeliveryHistory({ history }) {
  if (!Array.isArray(history)) {
    return <p className={`${styles.warning} no-print`} role="alert">送信履歴を確認できません。ページを再読み込みしてください。</p>;
  }
  if (!history.length) return null;

  return (
    <section className={`${styles.history} no-print`}>
      <h3>この相談の送信履歴（{history.length}件）</h3>
      {history.map((entry) => (
        <details key={entry.id}>
          <summary>
            <strong className={entry.status === "accepted" ? styles.success : styles.caution}>
              {statusLabel[entry.status] || statusLabel.unknown}
            </strong>{" "}
            <time dateTime={entry.created_at}>{dateTime.format(new Date(entry.created_at))}</time>
            <Quote estimateNo={entry.estimate_no} amount={entry.total_with_tax} />
          </summary>
          <Addresses recipient={entry.recipient} sender={entry.sender} />
          <Message subject={entry.subject} body={entry.body} />
          {entry.finished_at && (
            <p>処理完了 <time dateTime={entry.finished_at}>{dateTime.format(new Date(entry.finished_at))}</time></p>
          )}
          <p>PDFの識別用ハッシュ（SHA-256） <code>{entry.pdf_sha256}</code></p>
          {entry.status === "unknown" && <p className={styles.caution}>{unknownNotice}</p>}
        </details>
      ))}
    </section>
  );
}

async function deliveryRequest(estimateId, payload, signal) {
  const response = await fetch(`/estimates/${encodeURIComponent(estimateId)}/delivery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "error",
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    return {
      status: response.status >= 500 ? "unknown" : "failed",
      error: result.error || "処理できませんでした。ページを再読み込みしてください。",
    };
  }
  return result;
}

function MailComposer({ estimateId, customerName, customerHonorific, recipient, sender, amount, estimateNo, title, configured, history }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState("【丹内建機サービス】お見積書をお送りします");
  const [body, setBody] = useState(() => initialBody(customerName, customerHonorific));
  const [preview, setPreview] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [sentHere, setSentHere] = useState(false);
  const previewRequest = useRef(null);
  const heading = useRef(null);

  useEffect(() => () => previewRequest.current?.abort(), []);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.pdfUrl);
  }, [preview]);
  useEffect(() => {
    if (preview || result) heading.current?.focus();
  }, [preview, result]);

  const statuses = Array.isArray(history) ? history.map((row) => row.status) : [];
  const sent = preview?.resend || sentHere || statuses.includes("accepted");
  const unknown = result?.status === "unknown" ||
    statuses.some((status) => !["accepted", "failed", "sending"].includes(status));
  const sending = statuses.includes("sending");
  const ready = configured && sender && recipient && Array.isArray(history) && !unknown && !sending;

  async function openPreview(event) {
    event.preventDefault();
    if (!ready || busy || preview) return;
    setBusy(true);
    setConfirmed(false);
    setResult(null);
    const controller = new AbortController();
    previewRequest.current = controller;
    try {
      const data = await deliveryRequest(estimateId, { action: "preview", subject, body }, controller.signal);
      if (controller.signal.aborted) return;
      if (data.error) {
        setResult({ status: "failed", message: data.error });
        return;
      }
      const { pdfBase64, ...mail } = data;
      const bytes = atob(pdfBase64);
      if (!mail.previewId || !mail.recipient || !mail.sender || !mail.subject || !mail.body ||
          mail.amount == null || !Number.isFinite(Number(mail.amount)) || !bytes.startsWith("%PDF-")) {
        throw new Error();
      }
      const pdf = new Blob([Uint8Array.from(bytes, (char) => char.charCodeAt(0))], { type: "application/pdf" });
      setPreview({ ...mail, pdfUrl: URL.createObjectURL(pdf) });
    } catch {
      setResult({ status: "failed", message: "送信内容を取得できませんでした。メールは送信されていません。" });
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!ready || !preview || !confirmed || busy) return;
    setBusy(true);
    try {
      const data = await deliveryRequest(estimateId, {
        action: "send", previewId: preview.previewId, confirmed: true,
      });
      const status = ["accepted", "failed"].includes(data.status) ? data.status : "unknown";
      if (status === "accepted") setSentHere(true);
      setResult({ status, message: data.error || data.message || statusLabel[status] });
      setEditing(status === "failed");
    } catch {
      setResult({ status: "unknown", message: "通信が途切れました。" });
    } finally {
      setPreview(null);
      setConfirmed(false);
      setBusy(false);
      router.refresh();
    }
  }

  const reviewing = ready && preview;
  const mail = reviewing ? preview : { recipient, sender, amount, estimateNo };
  return (
    <>
      <header className={styles.heading}>
        <h2 ref={heading} tabIndex={-1}>{reviewing ? "送信前の確認" : "見積書のメール送信"}</h2>
        <span>社内用・印刷対象外</span>
      </header>
      <div className={styles.content}>
        {result && (
          <p className={result.status === "accepted" ? styles.success : styles.warning} role="status">
            {result.message}
          </p>
        )}
        {unknown ? (
          <p className={styles.warning} role="alert">{unknownNotice}</p>
        ) : sending ? (
          <p className={styles.warning}>送信中のメールがあります。再送せず、時間をおいて履歴を確認してください。</p>
        ) : sent && (
          <p className={styles.caution}>この相談にはすでに見積書を送信しています。次の送信は<strong>再送</strong>になります。</p>
        )}
        {!reviewing && title && <p>{title}</p>}
        <Quote estimateNo={mail.estimateNo} amount={mail.amount} />
        <Addresses recipient={mail.recipient} sender={mail.sender} />
        {(!configured || !sender) && (
          <p className={styles.warning}>
            {sender ? "画面上部でGmailのアプリパスワードを設定すると、送信できます。" : "メールを送るには、送信元のGmailアドレスを設定してください。"}
          </p>
        )}
        {!recipient && <p className={styles.warning}>元の相談にメールアドレスがないため送信できません。</p>}
        {reviewing ? (
          <>
            <Message subject={preview.subject} body={preview.body} />
            <a href={preview.pdfUrl} target="_blank" rel="noopener noreferrer">
              添付PDFを別タブで開く（{preview.filename}）
            </a>
            <iframe className={styles.pdf} src={preview.pdfUrl} title="送信する見積書のPDF" />
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={busy}
              />
              宛先、件名、本文、見積金額、添付PDFを確認しました
            </label>
            <div className={styles.actions}>
              <button type="button" className={form.buttonSecondary} disabled={busy} onClick={() => setPreview(null)}>
                編集に戻る
              </button>
              <button type="button" className={form.button} disabled={!confirmed || busy} onClick={send}>
                {busy ? "送信中…" : sent ? "見積書を再送する" : "見積書を送信する"}
              </button>
            </div>
          </>
        ) : ready && editing ? (
          <form onSubmit={openPreview}>
            <div className={form.field}>
              <label htmlFor="delivery-subject">件名</label>
              <input id="delivery-subject" value={subject} maxLength={120} disabled={busy} required
                onChange={(event) => setSubject(event.target.value)} />
            </div>
            <div className={form.field}>
              <label htmlFor="delivery-body">本文</label>
              <textarea id="delivery-body" value={body} rows={10} maxLength={3000} disabled={busy} required
                onChange={(event) => setBody(event.target.value)} />
            </div>
            <div className={styles.actions}>
              <button type="button" className={form.buttonSecondary} disabled={busy} onClick={() => setEditing(false)}>
                閉じる
              </button>
              <button type="submit" className={form.button} disabled={busy || !subject.trim() || !body.trim()}>
                {busy ? "PDFを準備中…" : "メールと添付PDFを確認する"}
              </button>
            </div>
          </form>
        ) : (
          <div className={styles.actions}>
            <a href={`/estimates/${encodeURIComponent(estimateId)}/pdf`} target="_blank" rel="noopener noreferrer">
              見積書のPDFを開く
            </a>
            {ready && (
              <button type="button" className={form.buttonSecondary} onClick={() => setEditing(true)}>
                {sent ? "再送メールを作成" : "メールを作成"}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export function EstimateDelivery(props) {
  return (
    <section className={`${styles.panel} no-print`}>
      <MailComposer key={props.estimateId} {...props} />
      <DeliveryHistory history={props.history} />
    </section>
  );
}
