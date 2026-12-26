(() => {
  "use strict";
  const get = id => document.getElementById("rate" + id);
  const dialog = get("Dialog");
  const base = JSON.parse(dialog.dataset.base);
  const inputs = Array.from(get("Fields").querySelectorAll("[data-cost]"));
  const keys = inputs.map(el => el.dataset.cost);
  const yen = value => "¥" + value.toLocaleString("ja-JP");
  const setting = (row, k) => row[k] ?? base[k];
  const valueOf = id => Number(document.getElementById(id).defaultValue);
  const dimensions = {
    diameter: valueOf("diameter"), length: valueOf("length"), shaftThickness: valueOf("shaftThickness"),
  };
  get("Sample").textContent = "標準作例  φ" + dimensions.diameter + " × " + dimensions.length +
    " mm・肉厚" + dimensions.shaftThickness + " mm（1台・税込）";
  let current, pending, mode, attempt = 0, resetting = false;
  function state(next, text) {
    mode = next;
    get("Message").textContent = text;
    get("Message").dataset.alert = String(mode === "error");
    for (const id of ["Fields", "Review"]) get(id).hidden = mode !== "edit";
    for (const id of ["Changes", "Back", "Publish"]) get(id).hidden = mode !== "confirm";
    get("Retry").hidden = mode !== "error";
    get("Cancel").disabled = mode === "saving";
    get("Preview").hidden = !["edit", "confirm"].includes(mode);
    dialog.scrollTop = 0;
  }
  // Calculate only the public sample. Never read the open document's overrides,
  // names, materials or customer information, even when previewing changes.
  function total(row) {
    const amounts = Object.fromEntries(keys.map(k => [k,setting(row,k)]));
    const quote = globalThis.priceHeadEstimate({...base,...dimensions,...amounts});
    if (!Number.isSafeInteger(quote.totalWithTax)) throw Error();
    return quote.totalWithTax;
  }
  function preview(next) {
    const before = total(current), after = total(next), diff = after - before;
    get("Before").textContent = yen(before);
    get("After").textContent = yen(after);
    get("Diff").textContent = diff === 0 ? "金額の変更なし" :
      "現在の公開額から " + (diff > 0 ? "＋" : "−") + yen(Math.abs(diff));
    get("Preview").hidden = false;
  }
  function values() {
    return Object.fromEntries(inputs.map(el => {
      const k = el.dataset.cost, v = el.valueAsNumber;
      // Preserve untouched overrides, including explicit zero. Returning to
      // a template default releases the override for future deployments.
      return [k, !resetting && v === setting(current,k) ? current[k] : v === base[k] ? null : v];
    }));
  }
  function editPreview() {
    if (mode !== "edit") return;
    get("Preview").hidden = true;
    if (inputs.some(el => !el.validity.valid)) return;
    try { preview(values()); } catch { state("error","試算できません。ページを再読み込みしてください。"); }
  }
  function edit() {
    state("edit", "金額は税抜です。下の試算で税込額の変化を確認できます。");
    get("Default").disabled = keys.every(k => current[k] === null);
    editPreview();
  }
  function review(next) {
    if (keys.every(k => next[k] === current[k])) {
      get("Message").textContent = "公開中の条件と同じです。変更する項目を入力してください。";
      return;
    }
    pending = {...next, revision:current.revision};
    const body = get("Rows");
    body.replaceChildren();
    for (const el of inputs) {
      const k = el.dataset.cost, tr = document.createElement("tr");
      const label = document.createElement("th");
      label.scope = "row";
      label.textContent = el.labels[0].textContent;
      tr.append(label);
      if (current[k] !== next[k]) tr.className = "changed";
      for (const row of [current, next]) {
        const td = document.createElement("td");
        td.textContent = setting(row,k).toLocaleString("ja-JP") + " " + el.nextElementSibling.textContent;
        tr.append(td);
      }
      body.append(tr);
    }
    state("confirm", keys.every(k => next[k] === null) ? "6項目を初期値に戻して公開しますか？" : "変更後の条件を一般公開しますか？");
    try { preview(next); } catch { state("error","試算できません。ページを再読み込みしてください。"); }
    get("Back").focus({preventScroll:true});
  }

  async function request(write) {
    if (write && mode !== "confirm") return;
    const seq = ++attempt;
    state(write ? "saving" : "loading", write ? "公開しています…" : "公開中の条件を確認しています…");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("/api/office-head-rate", {
        cache:"no-store", credentials:"same-origin", redirect:"manual", signal:controller.signal,
        ...(write ? {
          method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify(pending),
        } : {}),
      });
      if (seq !== attempt) return;
      if (response.status === 409) {
        state("error", "別の画面で条件が更新されました。最新の条件を確認してから変更してください。");
        return;
      }
      if (response.type === "opaqueredirect" || [401,403].includes(response.status)) {
        state("error", "社内アカウントで再ログインしてください。");
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (seq !== attempt) return;
      if (!data.revision || !keys.every(k => data[k] === null || Number.isFinite(data[k]))) throw Error();
      if (write && (data.revision === pending.revision || keys.some(k => data[k] !== pending[k]))) throw Error();
      current = data;
      if (write) {
        get("Status").textContent = "試算条件を公開しました。標準作例は税込 " + yen(total(data)) + " です。";
        dialog.close();
      } else {
        resetting = false;
        for (const el of inputs) el.value = setting(current,el.dataset.cost);
        if (inputs.some(el => !el.validity.valid)) throw Error();
        edit();
      }
    } catch {
      if (seq === attempt) state("error", write
        ? "公開結果を確認できません。最新の条件を確認してください。"
        : "公開条件を読み込めません。通信状況を確認して再試行してください。");
    } finally { clearTimeout(timer); }
  }

  get("Open").onclick = () => { dialog.showModal(); request(false); };
  get("Retry").onclick = () => request(false);
  get("Fields").addEventListener("input", () => {
    get("Message").textContent = "変更を確認してから公開してください。金額は税抜です。";
    editPreview();
  });
  get("Review").onclick = () => {
    if (inputs.every(el => el.reportValidity())) review(values());
  };
  get("Default").onclick = () => {
    resetting = true;
    for (const el of inputs) el.value = base[el.dataset.cost];
    review(values());
  };
  get("Back").onclick = edit;
  get("Cancel").onclick = () => dialog.close();
  get("Publish").onclick = () => request(true);
  dialog.addEventListener("cancel", event => { if (mode === "saving") event.preventDefault(); });
  dialog.addEventListener("close", () => { ++attempt; });
})();
