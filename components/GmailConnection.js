"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import styles from "./estimate-form.module.css";

export default function GmailConnection({ estimateId, connected, sender }) {
  const [busy, pending] = useState(false);
  const [error, setError] = useState("");
  const password = useRef(null);
  const router = useRouter();
  if (!sender) return null;
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    pending(true);
    const form = event.currentTarget;
    const payload = connected ? { action: "disconnect" }
      : { action: "connect", password: password.current.value };
    form.reset();
    try {
      const response = await fetch("/estimates/" + estimateId + "/delivery", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), redirect: "error",
      });
      const data = await response.json();
      if (response.ok && data.connected === !connected) router.refresh();
      else setError(data.error || "設定を確認してください。");
    } catch { setError("接続を確認できませんでした。再読み込みしてください。"); }
    finally { pending(false); }
  }
  return (
    <section className={styles.section + " no-print"}>
      <h2>{connected ? "Gmail 接続中" : "Gmail の送信設定"}</h2>
      <form method="post" onSubmit={submit} autoComplete="off">
        <p>{sender}</p>
        {!connected && <>
          <p className={styles.hint}>
            送信元のGoogleアカウントで2段階認証を有効にし、
            <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">アプリパスワードを発行</a>
            してください。通常のGoogleパスワードは入力しないでください。
          </p>
          <div className={styles.field}>
            <label htmlFor="smtp-code">アプリパスワード（16文字）</label>
            <input id="smtp-code" ref={password} type="password" autoComplete="off" maxLength={32} required />
          </div>
          <p className={styles.hint}>接続時にメールは送信しません。接続情報はこのブラウザに暗号化して最長8時間保持し、ログアウトすると解除します。</p>
        </>}
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button type="submit" disabled={busy} className={styles.buttonSecondary}>
          {busy ? "確認中…" : connected ? "このブラウザの接続を解除" : "Gmail に接続する"}
        </button>
      </form>
    </section>
  );
}
