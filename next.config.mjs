/** @type {import('next').NextConfig} */
const nextConfig = {
  // dev 起動時に AGENTS.md / CLAUDE.md を自動生成しない
  agentRules: false,
  // ビルド時のディスク使用量を抑え、前回の変換キャッシュに依存しない。
  experimental: { turbopackFileSystemCacheForBuild: false },
  serverExternalPackages: ["@react-pdf/renderer", "nodemailer"],
  // 公開作例だけに適用し、台帳や顧客情報への通信を防ぐ。
  async headers() {
    return [{
      source: "/estimate/head.html",
      headers: [
        { key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" },
        { key: "Cache-Control", value: "private, no-store" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      ],
    }];
  },
  // PDF ルートは実行時に日本語フォントを読むため、Vercel の関数バンドルに含める
  outputFileTracingIncludes: {
    "/office": ["./public/estimate/head.html"],
    "/office/cad": ["./assets/office/cad.html"],
    "/hagaki": ["./assets/hagaki/**"],
    "/estimates/[id]/pdf": ["./assets/fonts/**"],
    "/estimates/[id]/delivery": ["./assets/fonts/**"],
  },
};

export default nextConfig;
