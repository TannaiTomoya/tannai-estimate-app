/** @type {import('next').NextConfig} */
const nextConfig = {
  // dev 起動時に AGENTS.md / CLAUDE.md を自動生成しない
  agentRules: false,
  // ビルド時のディスク使用量を抑え、前回の変換キャッシュに依存しない。
  experimental: { turbopackFileSystemCacheForBuild: false },
  serverExternalPackages: ["@react-pdf/renderer", "nodemailer"],
  // Keep existing bookmarks and the original offline template. Only the
  // public pricing is injected on the server, before the app restores a draft.
  async rewrites() {
    return { beforeFiles: [{ source: "/estimate/head.html", destination: "/estimate/public-head.html" }] };
  },
  async headers() {
    return [{
      source: "/estimate/head.js",
      headers: [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate" }],
    }];
  },
  // PDF ルートは実行時に日本語フォントを読むため、Vercel の関数バンドルに含める
  outputFileTracingIncludes: {
    "/estimate/public-head.html": ["./public/estimate/head.html"],
    "/estimate/practice.html": ["./public/estimate/head.html", "./public/estimate/head.js", "./public/estimate/head-help.js"],
    "/estimate/head-model.json": ["./public/estimate/head.html", "./public/estimate/head.js"],
    "/office": ["./public/estimate/head.html"],
    "/office/cad": ["./assets/office/cad.html"],
    "/hagaki": ["./assets/hagaki/**"],
    "/estimates/[id]/pdf": ["./assets/fonts/**"],
    "/estimates/[id]/delivery": ["./assets/fonts/**"],
  },
};

export default nextConfig;
