import { daysBetween, normalizeLaborLabel } from "./company.js";
import {
  PRICING_MODE_SHORT,
  SHORT_WORK_OPTIONS,
} from "./constants.js";

/** 2026-09-04 → 2026年9月4日 */
export function formatJaDate(value) {
  if (!value) return "";
  const [y, m, d] = String(value).split("-").map(Number);
  if (!y || !m || !d) return String(value);
  return `${y}年${m}月${d}日`;
}

export function formatYenPlain(value) {
  return Math.round(Number(value) || 0).toLocaleString("ja-JP");
}

/**
 * 材料行を「販売価格（掛け率適用後）」に変換する。
 * 行ごとに丸めると合計が estimates.material_cost とズレることがあるため、
 * 最終行で差額を吸収して合計を必ず一致させる。
 */
export function buildMaterialLines(materials, markupRate, materialCost) {
  const rate = Number(markupRate) || 1;
  // 品名があり、仕入金額が正の行だけ印刷対象（0円行は出さない）
  const rows = (materials || []).filter((m) => {
    if ((m.name || "").trim() === "") return false;
    const lineTotal = Number(m.line_total);
    if (Number.isFinite(lineTotal) && lineTotal > 0) return true;
    const purchase =
      Math.round((Number(m.unit_purchase_price) || 0) * (Number(m.quantity) || 0));
    return purchase > 0;
  });
  if (rows.length === 0) return [];

  const lines = rows.map((m) => ({
    name: m.name,
    quantity: Number(m.quantity) || 0,
    unit: m.unit || "個",
    unitPrice: Math.round((Number(m.unit_purchase_price) || 0) * rate),
    amount: Math.round((Number(m.line_total) || 0) * rate),
  }));

  const sum = lines.reduce((s, l) => s + l.amount, 0);
  const target = Math.round(Number(materialCost) || 0);
  const diff = target - sum;
  if (diff !== 0) {
    lines[lines.length - 1].amount += diff;
  }
  return lines.filter((l) => (Number(l.amount) || 0) > 0);
}

/**
 * 見積書の明細行（作業費 → 材料 → その他費用）。
 * 金額が 0 円の行は出さない（選択・入力された項目だけ印刷）。
 */
export function buildQuoteLines(estimate, materials, { showLaborDetail = false } = {}) {
  const lines = [];

  const laborAmount = Number(estimate.labor_cost) || 0;
  if (laborAmount > 0) {
    const isShort = estimate.pricing_mode === PRICING_MODE_SHORT;
    const shortOpt = SHORT_WORK_OPTIONS.find(
      (o) => o.id === Number(estimate.short_work_option_id),
    );
    let detail = "";
    if (showLaborDetail) {
      detail = isShort
        ? `（${shortOpt?.label || "短時間"}・農家・個人向け）`
        : `（${estimate.worker_count}人 × ${Number(estimate.planned_days)}日 × @¥${formatYenPlain(estimate.unit_price)}）`;
    } else if (isShort && shortOpt) {
      detail = `（${shortOpt.label}）`;
    }
    lines.push({
      name: normalizeLaborLabel(estimate.labor_label),
      detail,
      quantity: 1,
      unit: "式",
      unitPrice: null,
      amount: laborAmount,
    });
  }

  for (const m of buildMaterialLines(
    materials,
    estimate.material_markup_rate,
    estimate.material_cost,
  )) {
    lines.push({ ...m, detail: "" });
  }

  const extras = [
    ["消耗品費", estimate.consumables_cost],
    ["技術料", estimate.tech_fee],
    ["諸経費", estimate.misc_cost],
  ];
  for (const [name, value] of extras) {
    const amount = Number(value) || 0;
    if (amount > 0) {
      lines.push({ name, detail: "", quantity: 1, unit: "式", unitPrice: null, amount });
    }
  }

  return lines;
}

/** 印刷ページと PDF で共通の表示用データ */
export function buildQuoteView(estimate, materials, company, { showLaborDetail = false } = {}) {
  return {
    lines: buildQuoteLines(estimate, materials || [], { showLaborDetail }),
    note: estimate.customer_note || company.defaultNote || "",
    taxPercent: Math.round((Number(estimate.tax_rate) || 0.1) * 100),
    validDays: daysBetween(estimate.estimate_date, estimate.valid_until),
    staffName: estimate.staff_name || company.defaultStaff || "",
  };
}
