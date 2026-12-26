import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { costFields, costKeys } from "@/lib/head-costs";
import { publicDefaults, readPublicRate, withRates } from "@/lib/head-public";
import { hagakiClient } from "@/lib/hagaki-server";

const bar = `<section id="officeBar" aria-label="社内クラウド">
  <a href="/estimates" id="officeHome">見積一覧へ</a>
  <strong id="officeStatus" role="status">社内の作業画面を準備中…</strong>
  <a id="officeLogin" href="/login?next=/office" target="_blank" rel="noopener noreferrer" hidden>再ログイン</a>
  <button type="button" id="officeReconnect" hidden>再試行</button>
  <button type="button" id="officeCopy" hidden>別の下書きに保存</button>
  <button type="button" id="officeList">クラウド一覧</button>
  <button type="button" id="officeSave">今すぐ保存</button>
</section>
<dialog id="officeDialog" aria-labelledby="officeTitle">
  <div class="officeLine"><strong id="officeTitle">社内クラウドの下書き</strong><button id="officeClose" type="button">閉じる</button></div>
  <div class="officeLine officeNew"><a href="/office">新規の改良ヘッド</a><a href="/office/cad">新規の図面</a><a href="/estimates/new">新規の見積書</a></div>
  <div class="officeLine officeTabs" role="group" aria-label="下書きの表示">
    <button type="button" id="officeActive" aria-pressed="true">下書き</button>
    <button type="button" id="officeTrash" aria-pressed="false">ごみ箱</button>
    <button type="button" id="officeRefresh">一覧を更新</button>
  </div>
  <p id="officeHint"></p>
  <div id="officeFeedback" role="status" hidden></div>
  <div id="officeItems"></div><button type="button" id="officeMore" hidden>さらに表示</button>
</dialog>
<dialog id="officeConfirm" aria-labelledby="officeConfirmTitle" aria-describedby="officeTarget officeImpact">
  <strong id="officeConfirmTitle">この下書きを削除しますか？</strong>
  <div id="officeTarget"></div>
  <p id="officeImpact"></p>
  <p role="alert" id="officeActionError" hidden></p>
  <div class="officeLine">
    <button type="button" id="officeCancelDelete" autofocus>キャンセル</button>
    <button type="button" id="officeDoDelete">ごみ箱に移す</button>
  </div>
</dialog>`;

// This editor is separate from the individual estimate and its autosave.
function rateEditor(base, rate) {
  const inputs = costKeys.map(key => {
    const {label, unit, min, max, step} = costFields[key];
    const hint = min.toLocaleString("ja-JP") + "〜" + max.toLocaleString("ja-JP") +
      (step === 1 ? "" : "（" + step + "刻み）");
    return `<div class="rateCell">
      <label for="rateValue-${key}">${label}</label>
      <div class="field"><input id="rateValue-${key}" data-cost="${key}" type="number" required
        min="${min}" max="${max}" step="${step}" inputmode="${step === 1 ? "numeric" : "decimal"}"
        aria-describedby="rateHint-${key}" autocomplete="off"><span>${unit}</span></div>
      <small id="rateHint-${key}">${hint}</small>
    </div>`;
  }).join("");
  return `<section id="officeRate">
    <button type="button" id="rateOpen" aria-haspopup="dialog">公開作例の試算条件を変更</button>
    <p id="rateStatus" role="status">${rate
      ? "鋼材単価・掛け率・人数・日数・工賃・諸経費をまとめて設定します。"
      : "公開条件を取得できません。新規の見積もりには初期値を使用しています。"}</p>
    <dialog id="rateDialog" aria-labelledby="rateTitle" aria-describedby="rateNotice" data-base='${JSON.stringify(base)}'>
      <div class="helpBar">
        <h3 id="rateTitle">公開作例の試算条件</h3>
        <button type="button" class="helpHint" id="rateHelp" aria-haspopup="dialog" aria-controls="headHelp" hidden>6項目の説明</button>
      </div>
      <p id="rateNotice">6項目の数値は tannai.works と改良ヘッドの公開作例で一般に公開されます。社内では次の新規作成から使います。編集中の見積もりと保存済みの下書きは変わりません。</p>
      <p id="rateMessage" role="status"></p>
      <div id="rateFields" hidden>
        <div class="rateGrid">${inputs}</div>
        <button type="button" id="rateDefault">6項目を初期値に戻す</button>
      </div>
      <div id="rateChanges" hidden>
        <table><thead><tr><th>項目</th><th>公開中</th><th>変更後</th></tr></thead><tbody id="rateRows"></tbody></table>
      </div>
      <div id="ratePreview" hidden>
        <p id="rateSample"></p>
        <div><span id="rateBefore"></span><span aria-hidden="true">→</span><strong id="rateAfter"></strong></div>
        <small id="rateDiff"></small>
      </div>
      <div class="rateActions">
        <button type="button" id="rateCancel">キャンセル</button>
        <button type="button" id="rateRetry" hidden>最新の条件を確認</button>
        <button type="button" id="rateBack" hidden>修正する</button>
        <button type="button" id="rateReview" class="primary" hidden>変更を確認</button>
        <button type="button" id="ratePublish" class="primary" hidden>公開する</button>
      </div>
    </dialog>
  </section>`;
}

async function headTemplate(html) {
  const base = publicDefaults(html);
  const rate = await readPublicRate().catch(() => null);
  return withRates(html, rate)
    .replace('<div class="hint" id="ratesInfo"></div>', match => match + rateEditor(base, rate))
    .replace("</head>", '<link rel="stylesheet" href="/estimate/office-rate.css?v=3"></head>')
    .replace("</body>", '<script src="/estimate/office-rate.js?v=2"></script></body>')
    .replace("data-public>", 'data-office="head">')
    .replace('src="./head-help.js', 'src="/estimate/head-help.js')
    .replace("試算用</span>", "社内試算</span>")
    .replace('class="simple" href="/"', 'class="simple" href="/estimates"')
    .replace("見積もりアプリへ ↗", "見積一覧へ ↗")
    .replace("入力するとこのブラウザに自動保存", "社内クラウドに自動保存")
    .replace("別の端末で続けるときは、見積ファイルを保存してお持ちください。", "以前の見積ファイルは「見積を開く」で取り込めます。")
    .replace(/<a class="officeSignIn"[^>]*>[^<]*<\/a>/, "")
    .replace('id="draftHistory"', 'id="draftHistory" hidden')
    .replace('id="inquire"', 'id="inquire" hidden')
    .replace('id="transferNote"', 'id="transferNote" hidden')
    .replace("内訳・問い合わせ", "内訳を見る")
    .replace("入力内容は端末内で計算します。見積書の登録や自動送信は行いません。", "社内の下書きとして保存します。正式な見積書の発行や外部への送信は行いません。")
    .replace(/<script src="\.\/head\.js[^"]*"><\/script>/, "");
}

// No user documents, identities or credentials are embedded in these assets.
export async function officePage(kind) {
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  };
  if (!(await hagakiClient())) return new Response("社内アカウントでログインしてください。", { status: 403, headers });
  const cad = kind === "cad";
  const source = cad ? path.join(process.cwd(), "assets/office/cad.html") : path.join(process.cwd(), "public/estimate/head.html");
  const html = await readFile(source, "utf8");
  const nonce = randomBytes(24).toString("base64");
  const css = cad ? " https://tannai-cad-prototype.vercel.app/office-assets-v1/" : "";
  headers["Content-Type"] = "text/html; charset=utf-8";
  headers["Content-Security-Policy"] = [
    "default-src 'none'", "connect-src 'self'", "script-src 'nonce-" + nonce + "'",
    "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'" + css,
    "font-src 'self' data:", "worker-src 'self' blob:", "frame-src 'self' blob: data:",
    "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'", "object-src 'none'",
  ].join("; ");
  const htmlPage = (cad ? html : await headTemplate(html))
    .replace("</head>", '<link rel="stylesheet" href="/estimate/office.css?v=2"></head>')
    .replace(/<body[^>]*>/, (tag) => tag + bar)
    .replace("</body>", '<script src="/estimate/office-sync.js?v=2"></script>' +
      '<script src="/estimate/' + (cad ? "office-cad.js?v=office-3" : "head.js?v=practice-1") + '"></script></body>')
    .replaceAll("<script src=", '<script nonce="' + nonce + '" src=');
  return new Response(htmlPage, { headers });
}
