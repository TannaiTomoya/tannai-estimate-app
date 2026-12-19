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

## 新しい Supabase プロジェクトに構築する場合

1. `0001` → `0002` → `0003` → `0004` → `0005` → `0006` → `0007` → `0008` → `0009` → `0010` → `0011` を順に実行
2. Authentication → Users で `admin@tannai-estimate.local` を作成（`docs/supabase-changes.md` 参照）
3. `.env.local` / Vercel に環境変数を設定（`docs/env-setup.md` 参照）

## スキーマを変更するとき

- 直接ダッシュボードで列を足さず、`000N_*.sql` を追加してから実行する
- `docs/database.md` も同時に更新する
