# 見積もりアプリ Version 1 データベース設計

前提: `docs/requirements.md`、`docs/screens.md`、`docs/routes.md` を反映する。  
DB: Supabase（PostgreSQL）  
下書き保存の運用は末尾の「社内クラウド下書き」を参照。

## 1. 設計方針

- 見積もりと判断理由はあとから検証できる形で保存する（合計だけでなく入力値も残す）
- 推奨単価と採用単価を両方保存し、どれだけ調整したかを追えるようにする
- 見積もりと実績は別テーブルとし、見積もりIDで紐づける
- 材料明細は複数行あるため、見積もり本体とは別テーブルにする
- 利用者は1〜2名。すべての業務テーブルに `user_id` または `owner_id` を持ち、`auth.users` と紐づける
- RLSを有効にし、本人のデータのみ読み書きできるようにする
- Version 1では顧客マスタ、設定マスタ、作業パターン、画像テーブルは作らない

## 2. テーブル一覧

| テーブル名 | 役割 | なぜ必要か |
|---|---|---|
| `estimates` | 見積もりの本体（案件情報・作業条件・単価・費用・合計・判断理由・ステータス） | `/estimates/new`・詳細・編集の中心データ |
| `estimate_materials` | 見積もりの材料明細（1見積もりに複数行） | 材料名ごとの仕入れ単価・数量を残すため |
| `estimate_results` | 作業後の実績と差分メモ（1見積もりに0または1件） | 事業検証・学習材料として見積もりと比較するため |
| `office_cad_drafts` | 社内の通常見積・改良ヘッド・CAD の作業途中の入力 | 他の端末でも同じ社内アカウントで編集を再開する |

補足: Supabase組み込みの `auth.users` はログインユーザー管理用。アプリ側でユーザーテーブルは新規作成しない。

## 3. ER関係（概要）

```
auth.users (1)
  └─ estimates (多)           … user_id
       ├─ estimate_materials (多) … estimate_id
       └─ estimate_results (0..1) … estimate_id（ユニーク）
```

## 4. テーブル詳細

### 4-1. `estimates`（見積もり本体）

#### 役割
1件の見積もりを表す。一覧・詳細・編集・保存の主テーブル。

#### なぜこのテーブルが必要か
案件情報から合計・判断理由まで、画面上のほとんどの項目を1レコードで扱えるようにするため。計算結果も保存し、後から「当時いくらと出したか」を再現できるようにする。

#### カラム

| カラム名 | データ型 | NULL | 説明 |
|---|---|---|---|
| `id` | `uuid` | NO | 主キー。デフォルト `gen_random_uuid()` |
| `user_id` | `uuid` | NO | 作成者。`auth.users.id` への外部キー |
| `title` | `text` | NO | 案件名 |
| `customer_name` | `text` | NO | 顧客名 |
| `customer_honorific` | `text` | NO | 見積書の宛名敬称。`様`（個人）または `御中`（会社・団体）。既定 `御中` |
| `work_location` | `text` | YES | 作業場所 |
| `estimate_date` | `date` | NO | 見積もり日 |
| `delivery_date` | `date` | YES | 顧客提示予定納期 |
| `worker_count` | `integer` | NO | 作業人数 |
| `planned_days` | `numeric(6,1)` | NO | 想定日数（半日など小数を許容） |
| `workload` | `text` | NO | 作業負荷。`low` / `medium` / `high` |
| `includes_consumables` | `boolean` | NO | 消耗品を含むか。デフォルト `false` |
| `includes_tech_fee` | `boolean` | NO | 技術料を含むか。デフォルト `false` |
| `work_description` | `text` | YES | 作業内容の簡単な説明 |
| `recommended_unit_price` | `integer` | NO | 推奨1人1日単価（円） |
| `recommended_price_label` | `text` | YES | 推奨の根拠ライン名（例: 会社維持ライン） |
| `unit_price` | `integer` | NO | 採用単価（円） |
| `labor_cost` | `integer` | NO | 工賃（円） |
| `labor_label` | `text` | NO | 見積書の作業費品名。既定「作業代」。候補: 作業代／修理費／塗装費／整備費／溶接費／加工費 |
| `pricing_mode` | `text` | NO | `standard`（通常）または `short`（短時間・農家個人向け） |
| `short_work_option_id` | `integer` | YES | 短時間料金帯。`10/20/30/45/60`（分帯のID）。`short` のとき必須 |
| `material_markup_rate` | `numeric(6,2)` | NO | 材料の掛け率。デフォルト `1.00` |
| `material_purchase_total` | `integer` | NO | 材料仕入れ合計（円）。デフォルト `0` |
| `material_cost` | `integer` | NO | 材料費（仕入れ合計 × 掛け率）（円）。デフォルト `0` |
| `consumables_cost` | `integer` | NO | 消耗品費（円）。デフォルト `0` |
| `tech_fee` | `integer` | NO | 技術料（円）。デフォルト `0` |
| `misc_cost` | `integer` | NO | 諸経費（円）。デフォルト `0` |
| `subtotal` | `integer` | NO | 小計・税抜（円） |
| `tax_rate` | `numeric(4,2)` | NO | 消費税率。Version 1は `0.10` 固定 |
| `tax_amount` | `integer` | NO | 消費税額（円） |
| `total_with_tax` | `integer` | NO | 合計・税込（円） |
| `reason_unit_price` | `text` | YES | 単価を決めた理由 |
| `reason_manpower` | `text` | YES | 人数・日数を決めた理由 |
| `reason_delivery` | `text` | YES | 納期を決めた理由 |
| `risk_alerts` | `jsonb` | NO | 保存時点のアラート文言配列。デフォルト `[]` |
| `status` | `text` | NO | `draft` / `presented` / `won` / `lost` / `done`。デフォルト `draft` |
| `created_at` | `timestamptz` | NO | 作成日時。デフォルト `now()` |
| `updated_at` | `timestamptz` | NO | 更新日時。デフォルト `now()` |
| `estimate_no` | `text` | YES | 見積番号 `YYYYMMDD-NN`。新規保存時に `save_estimate()` が同日連番で採番（Version 1.1） |
| `valid_until` | `date` | YES | 見積書の有効期限。既定は見積日＋30日（Version 1.1） |
| `customer_note` | `text` | YES | 顧客向け備考。判断理由メモとは別（Version 1.1） |
| `staff_name` | `text` | YES | 担当者名。見積書に印字（押印は手押し）（Version 1.1） |

#### 主キー
- `id`

#### 外部キー
- `user_id` → `auth.users(id)`（ON DELETE CASCADE）

#### チェック制約（推奨）
- `workload IN ('low', 'medium', 'high')`
- `status IN ('draft', 'presented', 'won', 'lost', 'done')`
- `worker_count >= 0`
- `planned_days >= 0`
- `unit_price >= 0`
- `material_markup_rate >= 0`

#### ユニーク制約
- なし（同じ案件名の再見積もりを許容する）

#### インデックス候補
- `estimates_user_id_idx` … `(user_id)`
- `estimates_user_estimate_date_idx` … `(user_id, estimate_date DESC)`（一覧の新しい順）
- `estimates_user_status_idx` … `(user_id, status)`（将来の絞り込み用）

#### 補足
- 延べ人日・推奨との差額・1人日あたり実質単価は、表示時に計算してよい。Version 1では必須カラムにしない
- `risk_alerts` は画面表示用に再計算もできるが、保存時点の警告を残すためにJSONBで保持する

---

### 4-2. `estimate_materials`（材料明細）

#### 役割
見積もり1件に紐づく材料の行データ。

#### なぜこのテーブルが必要か
材料は「ボルト」「ホース」など複数行になる。本体テーブルに押し込むと後から検証しづらいため、行ごとに分ける。

#### カラム

| カラム名 | データ型 | NULL | 説明 |
|---|---|---|---|
| `id` | `uuid` | NO | 主キー。デフォルト `gen_random_uuid()` |
| `estimate_id` | `uuid` | NO | 親見積もり。`estimates.id` への外部キー |
| `user_id` | `uuid` | NO | 所有者。RLS用。`auth.users.id` への外部キー |
| `name` | `text` | NO | 材料名 |
| `unit_purchase_price` | `integer` | NO | 仕入れ単価（円） |
| `quantity` | `numeric(10,2)` | NO | 数量 |
| `unit` | `text` | NO | 数量の単位（個・枚・本など）。デフォルト `'個'`（Version 1.1） |
| `line_total` | `integer` | NO | 行合計（仕入れ単価 × 数量）（円） |
| `sort_order` | `integer` | NO | 表示順。デフォルト `0` |
| `created_at` | `timestamptz` | NO | 作成日時。デフォルト `now()` |

#### 主キー
- `id`

#### 外部キー
- `estimate_id` → `estimates(id)`（ON DELETE CASCADE）
- `user_id` → `auth.users(id)`（ON DELETE CASCADE）

#### ユニーク制約
- なし

#### インデックス候補
- `estimate_materials_estimate_id_idx` … `(estimate_id, sort_order)`
- `estimate_materials_user_id_idx` … `(user_id)`

#### 補足
- 掛け率は見積もり全体で1つ（`estimates.material_markup_rate`）とする。行ごとの掛け率は Version 1では持たない
- 編集時は「親見積もりの明細を削除して入れ直す」か「差分更新」のどちらかでよい。初学者向けには入れ直しが簡単

---

### 4-3. `estimate_results`（実績）

#### 役割
見積もり1件に対する作業後の実績と差分メモ。

#### なぜこのテーブルが必要か
見積もり判断を学習材料として残すため。本体を上書きすると「当時の見積もり」が消えるので、別テーブルにする。1見積もりにつき実績は1件までとする。

#### カラム

| カラム名 | データ型 | NULL | 説明 |
|---|---|---|---|
| `id` | `uuid` | NO | 主キー。デフォルト `gen_random_uuid()` |
| `estimate_id` | `uuid` | NO | 対象見積もり。`estimates.id` への外部キー |
| `user_id` | `uuid` | NO | 所有者。RLS用。`auth.users.id` への外部キー |
| `actual_worker_count` | `integer` | NO | 実際の作業人数 |
| `actual_days` | `numeric(6,1)` | NO | 実際の作業日数 |
| `actual_material_purchase_total` | `integer` | NO | 実際の材料仕入れ合計（円）。デフォルト `0` |
| `actual_consumables_cost` | `integer` | NO | 実際の消耗品費（円）。デフォルト `0` |
| `actual_tech_fee` | `integer` | NO | 実際の技術料（円）。デフォルト `0` |
| `actual_misc_cost` | `integer` | NO | 実際の諸経費（円）。デフォルト `0` |
| `actual_order_amount` | `integer` | NO | 実際の受注金額・税抜（円） |
| `completed_on` | `date` | NO | 作業完了日 |
| `diff_reason` | `text` | YES | 差分の理由 |
| `next_insight` | `text` | YES | 次回に向けた気づき |
| `created_at` | `timestamptz` | NO | 作成日時。デフォルト `now()` |
| `updated_at` | `timestamptz` | NO | 更新日時。デフォルト `now()` |

#### 主キー
- `id`

#### 外部キー
- `estimate_id` → `estimates(id)`（ON DELETE CASCADE）
- `user_id` → `auth.users(id)`（ON DELETE CASCADE）

#### ユニーク制約
- `estimate_results_estimate_id_key` … `estimate_id`（1見積もりに実績は1件）

#### インデックス候補
- `estimate_results_user_id_idx` … `(user_id)`
- `estimate_results_estimate_id_idx` … `(estimate_id)`（ユニーク制約で実質カバー）

#### 補足
- 人日差・金額差・実質単価差は、見積もり側の値と突き合わせてアプリ側で計算してよい
- 「実績入力済みか」は一覧で `estimate_results` の有無（LEFT JOIN または存在確認）で判定する

## 5. auth.users との関係

| アプリテーブル | 関係 | 意味 |
|---|---|---|
| `estimates.user_id` | → `auth.users.id` | 見積もりの所有者 |
| `estimate_materials.user_id` | → `auth.users.id` | 明細の所有者（親と同じユーザー） |
| `estimate_results.user_id` | → `auth.users.id` | 実績の所有者（親と同じユーザー） |

- ログインは Supabase Auth を使う前提
- Version 1ではプロフィール用の `profiles` テーブルは作らない（必要になったら後続）
- `estimate_materials` / `estimate_results` にも `user_id` を持たせる理由: RLSを各テーブルでシンプルに書けるため。親経由だけにするとポリシーが複雑になりやすい

## 6. RLS（Row Level Security）

すべての業務テーブルで RLS を有効にする。

### 共通ルール（Version 1 確定）
- 認証済みユーザー（父・本人）なら、見積もり関連テーブルの全行を読み書きできる
- 未ログインでは何も見えない・触れない
- `user_id` は作成者記録として残す（INSERT 時は自分の ID を入れる）
- 公開サインアップはしない前提のため、ログインできるのは手動作成した2アカウントのみ

### テーブル別
- `estimates` / `estimate_materials` / `estimate_results`
  - SELECT / UPDATE / DELETE: 認証済みなら全件
  - INSERT: 認証済み、かつ `user_id = auth.uid()`

### Version 1でやらないRLS
- ロール別権限（管理者・一般）
- 会社IDによる共有テーブル
- 匿名公開用ポリシー
- `profiles` / `posts` はハンズオン用。見積もりアプリでは未使用

## 7. 画面との対応

| 画面 | 主な読み書き |
|---|---|
| `/estimates/new` | `estimates` INSERT、`estimate_materials` INSERT |
| `/estimates/[id]` | `estimates` SELECT、`estimate_materials` SELECT、`estimate_results` SELECT |
| `/estimates` | `estimates` SELECT（必要なら results の有無も） |
| `/estimates/[id]/edit` | `estimates` UPDATE、材料明細の入れ直し |
| `/estimates/[id]/result` | `estimate_results` INSERT または UPDATE |

## 8. Version 1で作らないテーブル

- `customers`（顧客マスタ）
- `settings` / `unit_price_options`（単価候補はアプリ定数で持つ）
- `work_patterns`（作業パターン）
- `estimate_images` / Storage連携テーブル
- 安全マップ・3D関連テーブル
- `profiles`（当面は `auth.users` のみ）

## 9. 実装時の注意

- SQL・マイグレーション・Supabase接続コードはこの文書では書かない
- `.env.local` に URL / Anon Key を置き、Git管理しない
- 金額は円単位の整数（`integer`）で扱い、小数誤差を避ける
- 日数だけ小数（半日）を許容する
- `updated_at` はトリガーで自動更新すると安全（実装ステップで追加）
- まずはローカル計算が動く画面を作り、その後にこの設計で保存・読込を接続する

## 10. 社内クラウド下書き

`public.office_cad_drafts` では、認証済みの社内管理者アカウントが複数の下書きを持てる。正式な見積や請求書の作成・変更は行わない。公開作例のブラウザ保存とは独立している。

| 列 | 用途 |
|---|---|
| `owner_id`, `id` | 所有者と下書きの UUID。組み合わせを主キーとする。 |
| `kind`, `title` | `estimate` は新規の通常見積、`head` は改良ヘッド、`cad` は図面。タイトルは100文字まで。 |
| `revision`, `updated_at` | 版を区別する UUID と最終保存日時。更新のたびに API が採番する。 |
| `deleted_at` | ごみ箱へ移した日時。作業中または復元した下書きでは NULL。 |
| `source_id`, `source_kind`, `geometry` | 図面に対応する改良ヘッドの下書き ID、固定値 `head` の生成列、作図寸法。所有者を含む外部キーで他人の下書きとの関連付けを防ぐ。 |
| `data` | 入力を保持する JSONB。通常見積は新規フォーム、改良ヘッドは空欄を含む作図条件・明細・削除履歴、図面は CAD 案件と操作記録。 |

- 社内管理者の確認はサーバーで `auth.getUser()` を使う。RLS でも署名された JWT のメール、非匿名フラグ、本人の UID を確認する。管理者の認証情報を共有する端末間では同じ下書きを参照できる。
- `GET /api/office-drafts` は更新日時の降順で最大100件のメタデータを返す。`offset` は開始位置、`kind` は種類、`source_id` は紐づく図面の絞り込みに使う。本文は `?id=対象UUID` で取得する。
- `PUT` は同一オリジンの JSON で、リクエスト全体を3,700,000バイトまでに制限する。新規は `revision: null`、更新は取得した版を渡す。同じ ID の新規登録や版の不一致は HTTP 409 で既存の内容を保持する。古い画面の内容を残すには新しい ID で別の下書きとして保存する。
- 通常見積の下書きは `form.id` が null、材料は最大500行、DB の JSONB テキスト表現は300,000バイト未満。正式な見積の保存は従来の `save_estimate` の権限確認と集計を通す。
- クライアントに物理削除、所有者・ID・種類の書き換え権限は付与しない。認証済みの JWT や本文、顧客情報はログに残さない。

### 削除・復元

- 社内クラウド一覧で「削除」から対象の名前、種類、日時を確認して「ごみ箱に移す」を選ぶ。共有アカウントの全端末に反映される。未保存の作業がある場合は、先にその下書きを保存する。
- 削除は対象の下書き1件のみ。「ごみ箱」で「復元」を押すと元の ID と内容で「下書き」に戻る。図面と見積の関連付けは残す。見積を削除しても図面は編集できる。図面から元の見積を開きたいときは、見積を復元して一覧を更新する。物理削除や自動消去は行わない。
- `GET /api/office-drafts?trash=1` はごみ箱のメタデータだけを返す。通常の一覧、本文取得、寸法からの図面再開、既存下書きの更新ではごみ箱を除外する。
- 同一オリジンで `DELETE` に `{id, revision}` を送るとごみ箱へ移す。`PATCH` に `{id, revision, action: "restore"}` を送ると復元する。どちらも所有者、ID、版、ごみ箱の状態を1回の UPDATE で照合し、版と更新日時を更新する。競合は HTTP 409。通信途中で結果が不明になったときは一覧を更新してから確認する。
- 古いタブでの編集は削除・復元後に自動で上書きされない。「別の下書きに保存」で残せる。通常の見積書の登録や発行済み書類に変更は加えない。
