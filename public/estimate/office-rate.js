(() => {
  "use strict";
  const get = id => document.getElementById("rate" + id);
  const dialog = get("Dialog");
  const input = get("Value");
  const base = Number(dialog.dataset.base);
  const yen = price => (price ?? base).toLocaleString("ja-JP") + " 円/kg";
  let current, pending, saving = false;
  let attempt = 0;

  function state(mode, text) {
    get("Message").textContent = text;
    get("Fields").hidden = mode !== "edit";
    get("Retry").hidden = mode !== "error";
    get("Publish").hidden = mode !== "confirm";
    get("Cancel").disabled = mode === "saving";
  }

  async function request(write) {
    const seq = ++attempt;
    saving = write;
    state(write ? "saving" : "loading", write ? "公開しています…" : "公開中の単価を確認しています…");
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 12000);
    try {
      const response = await fetch("/api/office-head-rate", {
        cache: "no-store", credentials: "same-origin", redirect: "error", signal: timeout.signal,
        ...(write ? {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ price: pending, revision: current.revision }),
        } : {}),
      });
      if (seq !== attempt) return;
      if (response.status === 409) {
        state("error", "別の画面で単価が更新されました。最新の単価を確認してから変更してください。");
        return;
      }
      if ([401, 403].includes(response.status)) {
        state("error", "社内アカウントで再ログインしてください。");
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (seq !== attempt) return;
      if (!data.revision || !(data.price === null || Number.isInteger(data.price))) throw Error();
      current = data;
      const value = yen(current.price);
      get("Status").textContent = write ? value + "（税抜）を公開しました。" : "公開設定　" + value + "（税抜）";
      if (write) {
        dialog.close();
      } else {
        state("edit", "公開中　" + value + (current.price === null ? "（初期単価）" : ""));
        input.value = current.price ?? base;
        get("Default").disabled = current.price === null;
      }
    } catch {
      if (seq === attempt) state("error", write
        ? "公開結果を確認できません。最新の単価を確認してください。"
        : "公開単価を読み込めません。通信状況を確認して再試行してください。");
    } finally {
      clearTimeout(timer);
      if (seq === attempt) saving = false;
    }
  }

  function review(price) {
    pending = price;
    const to = price === null ? "初期単価 " + yen(base) : yen(price);
    state("confirm", yen(current.price) + " → " + to + "\nこの単価を一般公開しますか？");
    get("Cancel").focus();
  }

  get("Open").onclick = () => { dialog.showModal(); request(false); };
  get("Retry").onclick = () => request(false);
  get("Review").onclick = () => { if (input.reportValidity()) review(input.valueAsNumber); };
  get("Default").onclick = () => review(null);
  get("Cancel").onclick = () => dialog.close();
  get("Publish").onclick = () => { if (!saving) request(true); };
  dialog.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  dialog.addEventListener("close", () => { ++attempt; });
})();
