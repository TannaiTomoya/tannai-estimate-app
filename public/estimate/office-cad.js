// The private editor uses the CAD project's own serialization and validation.
// The editable source and user commands stay separate from the preview SVG.
(() => {
  "use strict";
  if (document.documentElement.dataset.office !== "cad") return;
  const app = globalThis.CadApp;
  const byId = id => document.getElementById(id);
  const estimate = byId("estimateExample");
  let applying = false, pending = false;

  let sourceInTrash = false;
  function returnLink(id, deleted) {
    if (!id || typeof deleted === "boolean") sourceInTrash = !!deleted;
    if (sourceInTrash) {
      estimate.href = "/office?list=1&trash=1";
      estimate.textContent = "元の見積はごみ箱";
      estimate.title = "ごみ箱を開き、元の見積を復元できます。";
      return;
    }
    estimate.href = id ? "/office?draft=" + encodeURIComponent(id) : "/office";
    estimate.textContent = id ? "見積に戻る" : "見積を開く";
    estimate.title = "見積を別タブで開きます。手描きの変更は図面に保存されます。";
  }
  returnLink(new URLSearchParams(location.search).get("estimate"));

  // Keep the original local file menus. Make the different destination of
  // automatic saves explicit before opening an existing drawing.
  const content = byId("content");
  new MutationObserver(() => {
    if (byId("officeFileHint") || !content.querySelector("#srcDrop,#projectFile,#openFile")) return;
    const hint = document.createElement("p");
    hint.id = "officeFileHint";
    hint.textContent = byId("projectFile")
      ? "この画面は端末用の保存先です。クラウドの保存状況は画面上部で確認できます。"
      : "ここで開いた図面を編集すると、原図と追記を新しい図面としてクラウドに自動保存します。";
    content.prepend(hint);
  }).observe(content, { childList: true });

  function capture() {
    const project = app.read();
    if (!app.model?.entities.length) throw new Error("図形を作成してから保存してください。");
    return { title: project.title, data: { project, steps: globalThis.CadRecord.steps() } };
  }

  function apply(item) {
    applying = true;
    try {
      const { project, steps } = item.data;
      if (!app.fill(project, null, null, steps)) throw new Error("図面の切り替えを取り消しました。");
    } finally {
      applying = false;
    }
  }

  const sync = globalThis.OfficeSync.mount({
    kind: "cad", capture, apply,
    onOpen(item) { returnLink(item.source_id, item.source_deleted); },
    onNew() { returnLink(null); },
    onSourceChange(id, deleted) { returnLink(id, deleted); },
    hasUnsaved() { return app.dirty; },
    onSaved(item) {
      returnLink(item.source_id, item.source_deleted);
      // A later edit may have arrived while the server was saving this version.
      if (!app.dirty) return;
      try {
        if (JSON.stringify(capture().data) !== JSON.stringify(item.data)) return;
        app.setDirty(false);
        app.refresh();
      } catch {
        // An unfinished command still needs the editor's unsaved-change warning.
      }
    },
  });

  // A render precedes recording the command. Read after both events have run.
  function changed() {
    if (applying || sync.loading || pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (!sync.loading && app.dirty) sync.changed();
    });
  }
  document.addEventListener("cadmodel", changed);
  document.addEventListener("cadrecord", changed);
  for (const id of ["title", "material", "quantity", "unitPrice", "rule", "reason", "checked"]) {
    byId(id).addEventListener("input", changed);
  }
  byId("save").addEventListener("click", changed); // Includes a committed technical memo.
  document.addEventListener("cadload", () => {
    if (applying) return;
    // Opening a local file or starting a blank drawing must not replace the
    // previous cloud drawing. A local file remains local until edited or saved.
    sync.detach();
    returnLink(null);
  });
})();
