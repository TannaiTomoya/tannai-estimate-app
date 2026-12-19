# 見積書印刷 設計（Version 1.2）

## 目的
`/estimates/[id]` の内容から、顧客に渡せる見積書を A4 で印刷・PDF 保存する。
社内情報（推奨単価・仕入れ単価・判断理由など）は一切印字しない。

## ルート
| パス | 内容 |
|---|---|
| `/estimates/[id]/print` | 見積書レイアウト。`?detail=1` で作業費の内訳（人数×日数×単価）を表示 |
| `/estimates/[id]/pdf` | 同じ内容の PDF をサーバーで生成して返す（`inline`）。`?detail=1` 対応 |

- 詳細画面の操作ボタンに「見積書を印刷」を追加
- 認証は既存 middleware で保護。未ログイン時は `/login?next=<元のパス>` に飛ばし、ログイン後に元のページへ戻す
- 表示データは `buildQuoteView()`（`lib/estimate-print.js`）を印刷ページと PDF で共用

## 印刷 / PDF の導線（Version 1.2）
LINE など**アプリ内ブラウザは `window.print()` が動かない**ため、次の2本立てにする。

| 環境 | 表示するボタン |
|---|---|
| 通常ブラウザ（Safari / Chrome / PC） | 「PDFを開く（保存・印刷）」＋「この画面を印刷」 |
| アプリ内ブラウザ（LINE / Instagram / Facebook / X / TikTok） | 「PDFを開く」＋ 案内。LINE は「Safari / Chrome で開く」（URL に `openExternalBrowser=1`） |

- 判定はサーバー側でリクエストの User-Agent から行う（`lib/in-app-browser.js`）
- 「この画面を印刷」を押した後は、印刷画面が出ない端末向けに共有メニューからの手順を表示
- PDF 生成: `@react-pdf/renderer`（`lib/pdf/EstimatePdf.js`）。フォントは BIZ UDPゴシック（OFL、`assets/fonts/`）を埋め込み（サブセット化され 1 ページ約 40KB）
- フォントは `next.config.mjs` の `outputFileTracingIncludes` で Vercel の関数に同梱
- 外部ブラウザではログインが別になるため、最初に一度ログインが必要

## 自社情報
- `lib/company.js` の `getCompany()` が環境変数 `COMPANY_*` から読む（`docs/env-setup.md`）
- リポジトリが公開のため、コードに住所・電話・登録番号は書かない
- 空欄の項目は行ごと非表示

## 印字する項目
| 欄 | 元データ | ルール |
|---|---|---|
| 見積番号 | `estimates.estimate_no` | `YYYYMMDD-NN`。新規保存時に RPC が同日連番で採番。更新では不変 |
| 見積日 | `estimate_date` | `2026年9月4日` 形式 |
| 有効期限 | `valid_until` | 既定 = 見積日 + `COMPANY_VALID_DAYS`（30）。フォームで変更可。印字は `2026年10月11日（見積日より30日間）` と日数を併記 |
| 担当者 | `staff_name`（無ければ `COMPANY_DEFAULT_STAFF`） | 発行者欄の下に `担当者 ____ ◯` 。◯は点線の押印枠（12mm、11mm 径のシャチハタが収まる）。印影は印字せず、印刷後にシャチハタを手押しする |
| 宛名 | `customer_name` + `customer_honorific` | `様`（個人）または `御中`（会社・団体）。フォームで選択 |
| 件名 | `title` | |
| 作業内容 | `work_description` | 空なら非表示 |
| 作業場所 | `work_location` | 空なら非表示 |
| 納期 | `delivery_date` | 空なら「別途ご相談」 |
| 作業代（など） | `labor_cost` + `labor_label` | `labor_cost` が 0 円なら省略。品名は `labor_label`（作業代／修理費／塗装費／整備費／溶接費／加工費）。数量1・単位「式」・単価「—」。`?detail=1` で `（2人 × 3日 × @¥50,000）` を補記 |
| 材料 | `estimate_materials` 全行 | 品名・数量・単位（`unit`）・単価・金額 |
| 材料の単価 | `round(unit_purchase_price × material_markup_rate)` | 仕入れ単価・掛け率は非表示 |
| 材料の金額 | `round(line_total × material_markup_rate)` | 最終行で丸め差を吸収し、材料合計 = `material_cost` |
| 消耗品費 / 技術料 / 諸経費 | 各列 | 0円は行ごと省略。数量1・式 |
| 小計 / 消費税(10%) / 合計（税込） | `subtotal` / `tax_amount` / `total_with_tax` | 明細表の直下に右寄せ。合計行は強調。上部の「お見積金額」欄は置かない（明細を主役にするため） |
| 備考 | `customer_note`（無ければ `COMPANY_DEFAULT_NOTE`） | 両方空なら欄ごと非表示 |
| 発行者 | `COMPANY_*` | 社名・〒・住所・TEL/FAX・登録番号 |

## 印字しない項目
推奨単価・推奨ライン・差額 / 作業負荷 / 人数・日数・単価（detail OFF 時）/ 仕入れ単価・掛け率 /
消耗品込み・技術料込みフラグ / リスクアラート / 判断理由メモ / 実績・差分 / ステータス / 実質単価

## DB 変更（`supabase/migrations/0004_print_fields.sql`）
- `estimates.estimate_no text` / `valid_until date` / `customer_note text`（NULL 許容）
- `estimate_materials.unit text not null default '個'`
- `save_estimate()` を差し替え（採番・新列・単位対応）

## DB 変更（`supabase/migrations/0005_staff_name.sql`）
- `estimates.staff_name text`（NULL 許容）
- `save_estimate()` を再差し替え（`staff_name` 対応）

## DB 変更（`supabase/migrations/0006_labor_label.sql`）
- `estimates.labor_label text not null default '作業代'`（候補: 作業代／修理費／塗装費／整備費／溶接費／加工費）
- `save_estimate()` を再差し替え（`labor_label` 対応）

## DB 変更（`supabase/migrations/0011_customer_honorific.sql`）
- `estimates.customer_honorific text not null default '御中'`（候補: 様／御中）
- `save_estimate()` を再差し替え（`customer_honorific` 対応）

## フォーム変更
- 材料行に「単位」欄（候補: 個・枚・本・m・kg・式・セット、自由入力可）
- 新セクション「顧客向け情報」: 有効期限（date）・担当者（text、既定 `COMPANY_DEFAULT_STAFF`）・顧客向け備考（textarea）

## 印刷 CSS
- `@page { size: A4 portrait; margin: 15mm }`
- 白背景・黒文字・ゴシック
- ツールバー（印刷ボタン・内訳トグル・戻る）は `@media print` で非表示
- Three.js 背景は印刷時 `display: none`
- 明細表: 列幅固定（品名44% / 数量10% / 単位8% / 単価18% / 金額20%）、ヘッダー上罫と最終行下罫は太線、金額は 11pt
- 背景色（ヘッダー・合計行）は `print-color-adjust: exact` で印刷にも反映
