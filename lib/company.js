/**
 * 見積書に印字する自社情報。
 * リポジトリは公開されているため、住所・電話・登録番号などはコードに書かず
 * 環境変数（.env.local / Vercel）から読む。サーバーコンポーネント専用。
 *
 * 空の項目は見積書に印字しない（行ごと非表示）。
 */
function env(name) {
  return String(process.env[name] || "").trim();
}

export function getCompany() {
  const validDays = Number(env("COMPANY_VALID_DAYS"));
  return {
    name: env("COMPANY_NAME"),
    representative: env("COMPANY_REPRESENTATIVE"),
    postalCode: env("COMPANY_POSTAL_CODE"),
    address: env("COMPANY_ADDRESS"),
    tel: env("COMPANY_TEL"),
    fax: env("COMPANY_FAX"),
    invoiceNumber: env("COMPANY_INVOICE_NUMBER"),
    validDays: Number.isFinite(validDays) && validDays > 0 ? validDays : 30,
    defaultNote: env("COMPANY_DEFAULT_NOTE"),
    defaultStaff: env("COMPANY_DEFAULT_STAFF"),
  };
}

/** 見積日から有効期限までの日数（見積書の「見積日より○日間」用）。不正なら null */
export function daysBetween(fromDate, toDate) {
  const parse = (s) => {
    const [y, m, d] = String(s || "").split("-").map(Number);
    return y && m && d ? Date.UTC(y, m - 1, d) : null;
  };
  const a = parse(fromDate);
  const b = parse(toDate);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
}

/** 見積書の宛名敬称。個人は様、会社・団体は御中 */
export const CUSTOMER_HONORIFIC_OPTIONS = ["様", "御中"];

/** 既存の印字が御中固定だったため、未指定時は御中に寄せる */
export const DEFAULT_CUSTOMER_HONORIFIC = "御中";

export function normalizeCustomerHonorific(value, name = "") {
  // 0011 未適用のDBでは顧客名末尾の敬称を復元する。
  const honorific = String(value || "").trim() || name?.trim().match(/(様|御中)$/u)?.[1];
  return CUSTOMER_HONORIFIC_OPTIONS.includes(honorific)
    ? honorific
    : DEFAULT_CUSTOMER_HONORIFIC;
}

/** 顧客名末尾の「様」「御中」を除き、印字の二重付けを防ぐ */
export function stripCustomerHonorific(name) {
  return String(name || "")
    .trim()
    .replace(/(?:(?:様|御中)\s*)+$/u, "")
    .trim();
}

export function formatCustomerAddress(name, honorific) {
  const customer = stripCustomerHonorific(name);
  const suffix = normalizeCustomerHonorific(honorific, name);
  return customer ? `${customer} ${suffix}` : "";
}

/** 見積書の作業費行の品名候補（件名に合わせて選択） */
export const LABOR_LABEL_OPTIONS = [
  "作業代",
  "修理費",
  "塗装費",
  "整備費",
  "溶接費",
  "加工費",
];

/** 既定の作業費品名（旧「工事費」から移行） */
export const LABOR_LABEL = "作業代";

/** 候補外・空は既定値に寄せる */
export function normalizeLaborLabel(value) {
  const label = String(value || "").trim();
  return LABOR_LABEL_OPTIONS.includes(label) ? label : LABOR_LABEL;
}

/** 材料の単位候補（フォームの datalist 用。自由入力も可） */
export const MATERIAL_UNIT_OPTIONS = ["個", "枚", "本", "m", "kg", "式", "セット"];
export const DEFAULT_MATERIAL_UNIT = "個";

/** 有効期限の既定値 = 見積日 + validDays */
export function defaultValidUntil(estimateDate, validDays = 30) {
  const [y, m, day] = String(estimateDate || "").split("-").map(Number);
  if (!y || !m || !day) return "";
  // UTC で日付計算し、タイムゾーンによるズレを避ける
  const d = new Date(Date.UTC(y, m - 1, day + validDays));
  return d.toISOString().slice(0, 10);
}
