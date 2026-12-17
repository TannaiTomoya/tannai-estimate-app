import "@fontsource/orbitron/500.css";
import "@fontsource/orbitron/600.css";
import "@fontsource/orbitron/700.css";
import "@fontsource/ibm-plex-sans-jp/400.css";
import "@fontsource/ibm-plex-sans-jp/500.css";
import "@fontsource/ibm-plex-sans-jp/600.css";
import "@fontsource/ibm-plex-sans-jp/700.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import FuturisticBackdrop from "@/components/FuturisticBackdrop";
import "./globals.css";

export const metadata = {
  title: "見積もりアプリ | 丹内建機サービス",
  description: "丹内建機サービス向け見積もり作成アプリ",
};

export default function RootLayout({ children }) {
  return (
    <html lang="ja">
      <body>
        <FuturisticBackdrop />
        <div style={{ position: "relative", zIndex: 1, minHeight: "100vh" }}>
          {children}
        </div>
      </body>
    </html>
  );
}
