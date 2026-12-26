import { loadTemplate } from "../../../lib/head-public.js";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

// Always serve a fresh, standard example. Never read a draft, account or rate.
// The sandbox also applies if someone opens the frame address directly.
export async function GET() {
  // A sandbox has an opaque origin. Include the two trusted scripts in the
  // response so the exercise needs no subrequests, even on a local network.
  const read = name => readFile(path.join(process.cwd(), "public/estimate", name), "utf8");
  const [template, editor, guide] = await Promise.all([loadTemplate(), read("head.js"), read("head-help.js")]);
  if (!template.includes('<html lang="ja" data-public>') || /<\/script/i.test(editor + guide)) {
    return new Response("練習画面を準備できませんでした。", {status: 503});
  }
  const nonce = randomBytes(24).toString("base64");
  const html = template
    .replace('<html lang="ja" data-public>', '<html lang="ja" data-practice>')
    .replace("<title>", "<title>【練習モード】")
    .replace("試算用</span>", "練習用</span>")
    .replaceAll("入力するとこのブラウザに自動保存", "練習用の作例です。変更は保存されません。")
    .replace("内訳・問い合わせ", "内訳を見る")
    .replace(/<script src="\.\/head\.js[^"]*"><\/script>/, () => '<script nonce="' + nonce + '">' + editor + '</script>')
    .replace(/<script src="\.\/head-help\.js[^"]*" defer><\/script>/, () => '<script nonce="' + nonce + '">' + guide + '</script>');
  return new Response(html, {headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'nonce-" + nonce + "'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'",
  }});
}
