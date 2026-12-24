import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCompany } from "@/lib/company";
import { hagakiClient } from "@/lib/hagaki-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Only immutable UI assets are cached. A workspace never enters this template.
let assets;
async function shell() {
  const folder = path.join(process.cwd(), "assets", "hagaki");
  const read = (name) => readFile(path.join(folder, name), "utf8");
  const [html, style, codecs, editor] = await Promise.all([
    read("shell.html"), read("style.css"), read("codecs.js"), read("editor.js"),
  ]);
  return html.replace("/*STYLE*/", () => style)
    .replace("/*SCRIPTS*/", () => codecs + "\n;\n" + editor);
}

export async function GET() {
  const auth = await hagakiClient();
  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  };
  // Middleware normally redirects signed-out visitors to /login?next=/hagaki.
  // An authenticated account outside the company must not enter a redirect loop.
  if (!auth) return new Response("アクセス権を確認できません。", { status: 403, headers });
  const nonce = randomBytes(24).toString("base64");
  headers["Content-Type"] = "text/html; charset=utf-8";
  headers["Content-Security-Policy"] = [
    "default-src 'none'", "connect-src 'self'", "script-src 'nonce-" + nonce + "'",
    "img-src data: blob:", "style-src 'unsafe-inline'", "font-src data:",
    "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'",
  ].join("; ");
  assets ??= shell();
  // Keep company data out of the cached template and the public demo.
  const tel = getCompany().tel.normalize("NFKC").replace(/^(?:tel|電話)\s*[:：]?\s*/i, "").trim();
  const officePhone = /^[0-9()+ .ー−–-]{1,32}$/.test(tel) ? tel : "";
  const page = (await assets).replaceAll("__NONCE__", nonce)
    .replace('"business":true,"book":[', () => '"business":true,"officePhone":' + JSON.stringify(officePhone) + ',"book":[');
  return new Response(page, { headers });
}
