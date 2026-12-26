import { loadTemplate, readPublicRate, withRates } from "@/lib/head-public";

export const dynamic = "force-dynamic";
export async function GET() {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  };
  try {
    const [html, rate] = await Promise.all([loadTemplate(), readPublicRate()]);
    return new Response(withRates(html, rate), { headers });
  } catch {
    return new Response('<!doctype html><html lang="ja"><meta name="viewport" content="width=device-width,initial-scale=1"><title>改良ヘッドの見積もり</title><p>公開用の試算条件を確認できません。保存済みの下書きはそのままです。</p><a href="">もう一度読み込む</a></html>', { status:503, headers });
  }
}
