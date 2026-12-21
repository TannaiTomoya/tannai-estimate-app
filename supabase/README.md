# Supabase マイグレーション

`migrations/` の SQL を **番号順** に Supabase ダッシュボードの SQL Editor で実行する。
既存 DB では適用済みの SQL は再実行しない。`0009` は会社サイト側の相談テーブルが前提。

| ファイル | 内容 | 既存 DB への適用 |
|---|---|---|
| `0001_schema.sql` | 3テーブル・制約・インデックス・`updated_at` トリガー | 実行推奨（トリガーが追加される） |
| `0002_rls_and_grants.sql` | GRANT・RLS・ポリシー | 実行推奨（GRANT 漏れを防ぐ） |
| `0003_save_estimate_rpc.sql` | `save_estimate()` 関数（本体＋明細を1トランザクション保存） | **必須**（アプリがこの関数を呼ぶ） |
| `0004_print_fields.sql` | 見積書用の列（見積番号・有効期限・顧客備考・材料単位）＋採番＋`save_estimate()` 差し替え | **必須** |
| `0005_staff_name.sql` | 担当者列 `staff_name` ＋ `save_estimate()` 差し替え | **必須** |
| `0006_labor_label.sql` | 作業費品名 `labor_label` ＋ `save_estimate()` 差し替え | **必須** |
| `0007_rls_owner_only.sql` | RLS を所有者のみに変更（削除の抜けを塞ぐ） | **必須**（削除機能） |
| `0008_short_work_pricing.sql` | 短時間作業モード列 ＋ `save_estimate()` 差し替え | **必須**（農家・個人向け） |
| `0009_repair_inquiry_estimates.sql` | 修理相談と見積の関連付け | **必須**（相談から見積作成） |
| `0010_estimate_mail.sql` | 見積書メール送信履歴 | **必須**（メール送信） |
| `0011_customer_honorific.sql` | 宛名敬称 `customer_honorific` ＋ `save_estimate()` 差し替え | 任意。適用前は `customer_name` に敬称込みで保存。適用時に分離する |
| `20261220063153_hagaki_workspaces.sql` | はがき作業内容の保存 | はがき機能を使う場合は必須 |
| `20261221060625_office_cad_drafts.sql` | 通常見積・改良ヘッド・CAD の社内下書きと本人用 RLS | 社内クラウド保存を使う場合は必須 |
| `20261221110050_office_draft_trash.sql` | 下書きのごみ箱と復元用の列・更新権限 | 上の下書きテーブル作成後、新版の公開前に適用 |

## 新しい Supabase プロジェクトに構築する場合

1. `0001` → `0002` → `0003` → `0004` → `0005` → `0006` → `0007` → `0008` → `0009` → `0010` → `0011` を順に実行し、続いて上表のタイムスタンプ付き SQL を古い順に実行
2. Authentication → Users で `admin@tannai-estimate.local` を作成（`docs/supabase-changes.md` 参照）
3. `.env.local` / Vercel に環境変数を設定（`docs/env-setup.md` 参照）

## スキーマを変更するとき

- Supabase CLI の `supabase migration new 名前` で SQL ファイルを作り、変更を記録してから適用する
- `docs/database.md` も同時に更新する

## 社内クラウド下書きの確認

同じ管理者アカウントを両端末で利用する。公開作例の下書きは自動でアップロードされない。
`node --test lib/office-db.test.js lib/office-api.test.js` はローカルの一時 DB とテスト用データだけを使い、本人の権限、競合時の扱い、API の入力と保存対象を確認する。
