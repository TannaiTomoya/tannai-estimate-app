"use client";

import { useEffect, useState } from "react";
import styles from "./estimate-form.module.css";

const endpoint = "/api/office-drafts";
const format = "office-estimate-1";
const isUuid = (s) => typeof s === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const scalar = (v) => typeof v === "string" || Number.isFinite(v);

// Only restore fields owned by the new-estimate form. In particular, a draft
// must never supply an ID for an existing estimate or an inquiry.
function readForm(item, id, initial) {
  const form = item?.data?.form;
  if (item?.kind !== "estimate" || item.id !== id || !isUuid(item.revision) ||
    item.data?.format !== format || form?.id !== null || !Array.isArray(form.materials) ||
    form.materials.length > 500) throw Error();
  const clean = { id: null };
  for (const [key, sample] of Object.entries(initial)) {
    if (key === "id" || key === "materials") continue;
    const v = form[key];
    if (typeof sample === "number" ? !scalar(v) : typeof v !== typeof sample) throw Error();
    clean[key] = v;
  }
  clean.materials = form.materials.map(({ name, quantity, unitPurchasePrice, unit }) => {
    if (typeof name !== "string" || typeof unit !== "string" ||
      !scalar(quantity) || !scalar(unitPurchasePrice)) throw Error();
    return { name, quantity, unitPurchasePrice, unit };
  });
  return clean;
}

function makeSync(initialId, initial, restore, report) {
  let id = initialId, revision = null, saved = initial, latest = initial;
  let timer, sending = false, conflict = false, connected = false;
  const notify = (status) => { if (connected) report(status); };

  async function load(signal) {
    try {
      const res = await fetch(endpoint + "?id=" + id, { cache: "no-store", signal });
      if (!res.ok) throw Error();
      const { item } = await res.json();
      const clean = readForm(item, id, initial);
      if (signal.aborted) return;
      revision = item.revision;
      latest = saved = clean;
      restore(clean);
      notify("restored");
    } catch {
      if (!signal.aborted) notify("loadError");
    }
  }

  async function save() {
    clearTimeout(timer);
    if (!connected || sending || conflict || latest === saved) return;
    const snapshot = latest;
    sending = true;
    notify("saving");
    const abort = new AbortController();
    const limit = setTimeout(() => abort.abort(), 20000);
    try {
      id ??= crypto.randomUUID();
      const label = snapshot.title.replace(/\p{Cc}/gu, " ").trim() || "新規見積もり";
      const title = label.slice(0, 100).replace(/[\uD800-\uDBFF]$/, "");
      const res = await fetch(endpoint, {
        method: "PUT",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        signal: abort.signal,
        body: JSON.stringify({ id, revision, kind: "estimate", title, data: { format, form: snapshot } }),
      });
      if (res.status === 409) {
        conflict = true;
        notify("conflict");
        return;
      }
      if (res.status === 401 || res.redirected) return notify("login");
      if (res.status === 400 || res.status === 413) return notify("invalid");
      if (!res.ok) throw Error();
      const { item } = await res.json();
      if (item?.id !== id || !isUuid(item.revision)) throw Error();
      revision = item.revision;
      saved = snapshot;
      if (!connected) return;
      const url = new URL(window.location.href);
      if (url.pathname === "/estimates/new" && url.searchParams.get("draft") !== id) {
        url.searchParams.set("draft", id);
        window.history.replaceState(window.history.state, "", url);
      }
      if (saved === latest) notify("saved");
      else timer = setTimeout(save, 100);
    } catch {
      notify("retry");
      if (connected && navigator.onLine) timer = setTimeout(save, 15000);
    } finally {
      clearTimeout(limit);
      sending = false;
    }
  }

  function unload(e) {
    if (latest === saved) return;
    e.preventDefault();
    e.returnValue = true;
  }
  function hide() { if (document.hidden) save(); }
  return {
    connect() {
      connected = true;
      const controller = new AbortController();
      if (initialId) load(controller.signal);
      window.addEventListener("online", save);
      window.addEventListener("beforeunload", unload);
      document.addEventListener("visibilitychange", hide);
      return () => {
        connected = false;
        controller.abort();
        clearTimeout(timer);
        window.removeEventListener("online", save);
        window.removeEventListener("beforeunload", unload);
        document.removeEventListener("visibilitychange", hide);
      };
    },
    edit(form) {
      if (form === latest) return;
      latest = form;
      if (conflict || sending) return;
      clearTimeout(timer);
      notify("pending");
      timer = setTimeout(save, 650);
    },
    save,
    saveCopy() {
      if (!conflict || sending) return;
      conflict = false;
      revision = id = null;
      save();
    },
  };
}

const messages = {
  idle: "入力すると社内クラウドに下書きを自動保存します。",
  loading: "下書きを読み込んでいます…",
  restored: "社内クラウドの下書きを開きました。続きから編集できます。",
  pending: "下書きの保存待ちです。画面を閉じずにお待ちください。",
  saving: "下書きをクラウドに保存中…",
  saved: "下書きをクラウドに保存済み",
  loadError: "下書きを開けません。ログイン・通信状況と「クラウド一覧」のごみ箱を確認してください。",
  conflict: "別の画面で更新または削除されました。この画面の内容は別の下書きに保存できます。",
  login: "未保存です。別タブでログインし、この画面に戻って再試行してください。",
  invalid: "保存できません。材料の件数や入力内容を確認してください。",
  retry: "未保存です。画面を閉じずに通信の回復をお待ちください。",
};

export default function OfficeEstimateDraft({ draftId, form, restore }) {
  const [status, report] = useState(draftId ? "loading" : "idle");
  const [sync] = useState(() => makeSync(draftId, form, restore, report));
  useEffect(() => sync.connect(), [sync]);
  useEffect(() => { sync.edit(form); }, [sync, form]);
  const warning = ["loadError", "retry", "invalid", "login", "conflict"].includes(status);
  return (
    <aside className={styles.officeDraft}>
      <div>
        <strong id="estimateDraftStatus" role="status" data-warning={warning}>{messages[status]}</strong>
        <small>下書きは見積書の一覧には登録されません。登録するときは画面下の「保存する」を押してください。</small>
      </div>
      <a id="estimateDraftList" href="/office?list=1" target="_blank" rel="noopener noreferrer">クラウド一覧 ↗</a>
      {status === "loadError" && <button type="button" onClick={() => window.location.reload()}>再読み込み</button>}
      {status === "login" && <a href="/login" target="_blank" rel="noopener noreferrer">ログイン ↗</a>}
      {status === "conflict" && <button type="button" id="estimateDraftCopy" onClick={sync.saveCopy}>別の下書きに保存</button>}
      {!["loadError", "loading", "conflict"].includes(status) && (
        <button type="button" id="estimateDraftSave" onClick={sync.save}
          disabled={["idle", "saving", "saved", "restored"].includes(status)}>
          {warning ? "再試行" : "下書きを保存"}
        </button>
      )}
    </aside>
  );
}
