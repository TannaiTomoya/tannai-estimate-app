/** @type {import('next').NextConfig} */
const nextConfig = {
  // dev 起動時に AGENTS.md / CLAUDE.md を自動生成しない
  agentRules: false,
  // ビルド時のディスク使用量を抑え、前回の変換キャッシュに依存しない。
  experimental: { turbopackFileSystemCacheForBuild: false },
  serverExternalPackages: ["@react-pdf/renderer", "nodemailer"],
  // PDF ルートは実行時に日本語フォントを読むため、Vercel の関数バンドルに含める
  outputFileTracingIncludes: {
    "/hagaki": ["./assets/hagaki/**"],
    "/estimates/[id]/pdf": ["./assets/fonts/**"],
    "/estimates/[id]/delivery": ["./assets/fonts/**"],
  },
};

export default nextConfig;
