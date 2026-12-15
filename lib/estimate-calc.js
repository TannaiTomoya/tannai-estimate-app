import {
  LABOR_LINES,
  PRICING_MODE_SHORT,
  PRICING_MODE_STANDARD,
  SHORT_WORK_OPTIONS,
  TAX_RATE,
} from "./constants.js";

export function getShortWorkOption(optionId) {
  const id = Number(optionId);
  return SHORT_WORK_OPTIONS.find((o) => o.id === id) || null;
}

export function normalizePricingMode(value) {
  return value === PRICING_MODE_SHORT ? PRICING_MODE_SHORT : PRICING_MODE_STANDARD;
}

export function getRecommendedUnitPrice({
  workload,
  includesConsumables,
  includesTechFee,
}) {
  const isHighLoad =
    workload === "high" || includesConsumables || includesTechFee;

  if (isHighLoad) {
    return {
      price: LABOR_LINES.highLoadMin.price,
      maxPrice: LABOR_LINES.highLoadMax.price,
      label: LABOR_LINES.highLoadMin.label,
    };
  }

  // 手間代のみ・負荷低 → 最低ライン / 通常案件（負荷中） → 会社維持ライン
  if (workload === "low") {
    return {
      price: LABOR_LINES.minimum.price,
      maxPrice: null,
      label: LABOR_LINES.minimum.label,
    };
  }

  return {
    price: LABOR_LINES.maintain.price,
    maxPrice: null,
    label: LABOR_LINES.maintain.label,
  };
}

export function calcPersonDays(workerCount, plannedDays) {
  const workers = Number(workerCount) || 0;
  const days = Number(plannedDays) || 0;
  return Math.round(workers * days * 10) / 10;
}

export function calcLaborCost(workerCount, plannedDays, unitPrice) {
  const personDays = calcPersonDays(workerCount, plannedDays);
  const price = Number(unitPrice) || 0;
  return Math.round(personDays * price);
}

export function calcMaterialPurchaseTotal(materials) {
  return (materials || []).reduce((sum, row) => {
    const price = Number(row.unitPurchasePrice) || 0;
    const qty = Number(row.quantity) || 0;
    return sum + Math.round(price * qty);
  }, 0);
}

export function calcMaterialCost(purchaseTotal, markupRate) {
  const rate = Number(markupRate) || 0;
  return Math.round((Number(purchaseTotal) || 0) * rate);
}

export function calcSubtotal({
  laborCost,
  materialCost,
  consumablesCost,
  techFee,
  miscCost,
}) {
  return (
    (Number(laborCost) || 0) +
    (Number(materialCost) || 0) +
    (Number(consumablesCost) || 0) +
    (Number(techFee) || 0) +
    (Number(miscCost) || 0)
  );
}

/** 消費税は小数点以下を切り捨てる（例: 19,847.3 → 19,847） */
export function calcTax(subtotal, taxRate = TAX_RATE) {
  const value = (Number(subtotal) || 0) * taxRate;
  // 浮動小数点の誤差でちょうどの整数が1円下になるのを防ぐ
  return Math.floor(value + 1e-9);
}

export function calcTotalWithTax(subtotal, taxAmount) {
  return (Number(subtotal) || 0) + (Number(taxAmount) || 0);
}

export function calcEffectiveUnitPrice(subtotal, personDays) {
  if (!personDays) return null;
  return Math.round((Number(subtotal) || 0) / personDays);
}

export function buildRiskAlerts({
  unitPrice,
  includesConsumables,
  includesTechFee,
  consumablesCost,
  techFee,
  materials,
  markupRate,
  workerCount,
  plannedDays,
  pricingMode,
  shortWorkOptionId,
}) {
  const alerts = [];
  const price = Number(unitPrice) || 0;
  const hasMaterials = (materials || []).some(
    (row) => (row.name || "").trim() !== "",
  );
  const isShort = normalizePricingMode(pricingMode) === PRICING_MODE_SHORT;

  if (isShort) {
    if (!getShortWorkOption(shortWorkOptionId)) {
      alerts.push("短時間作業の時間帯を選んでください。");
    }
  } else if (price < LABOR_LINES.minimum.price) {
    alerts.push("採用単価が手間代最低ライン（30,000円）を下回っています。");
  } else if (price < LABOR_LINES.maintain.price) {
    alerts.push("採用単価が会社維持ライン（50,000円）を下回っています。");
  }

  if (includesConsumables && (Number(consumablesCost) || 0) === 0) {
    alerts.push("消耗品込みですが、消耗品費が0円です。");
  }

  if (includesTechFee && (Number(techFee) || 0) === 0) {
    alerts.push("技術料込みですが、技術料が0円です。");
  }

  if (hasMaterials && (Number(markupRate) || 0) <= 1) {
    alerts.push("材料明細がありますが、掛け率が1.0以下です。");
  }

  if (
    !isShort &&
    ((Number(workerCount) || 0) === 0 || (Number(plannedDays) || 0) === 0)
  ) {
    alerts.push("作業人数または想定日数が0です。");
  }

  return alerts;
}

export function computeEstimateTotals(input) {
  const pricingMode = normalizePricingMode(input.pricingMode);
  const shortOption = getShortWorkOption(input.shortWorkOptionId);
  const recommended = getRecommendedUnitPrice(input);
  const personDays =
    pricingMode === PRICING_MODE_SHORT
      ? 0
      : calcPersonDays(input.workerCount, input.plannedDays);
  const laborCost =
    pricingMode === PRICING_MODE_SHORT
      ? shortOption
        ? shortOption.priceExcl
        : 0
      : calcLaborCost(input.workerCount, input.plannedDays, input.unitPrice);
  const materialPurchaseTotal = calcMaterialPurchaseTotal(input.materials);
  const materialCost = calcMaterialCost(
    materialPurchaseTotal,
    input.markupRate,
  );
  const subtotal = calcSubtotal({
    laborCost,
    materialCost,
    consumablesCost: input.consumablesCost,
    techFee: input.techFee,
    miscCost: input.miscCost,
  });
  const taxAmount = calcTax(subtotal);
  const totalWithTax = calcTotalWithTax(subtotal, taxAmount);
  const effectiveUnitPrice = calcEffectiveUnitPrice(subtotal, personDays);
  const riskAlerts = buildRiskAlerts({
    ...input,
    pricingMode,
    shortWorkOptionId: input.shortWorkOptionId,
    markupRate: input.markupRate,
  });

  return {
    recommended:
      pricingMode === PRICING_MODE_SHORT
        ? {
            price: shortOption?.priceExcl || 0,
            maxPrice: null,
            label: shortOption
              ? `短時間（${shortOption.label}・農家・個人向け）`
              : "短時間（農家・個人向け）",
          }
        : recommended,
    personDays,
    laborCost,
    materialPurchaseTotal,
    materialCost,
    subtotal,
    taxRate: TAX_RATE,
    taxAmount,
    totalWithTax,
    effectiveUnitPrice,
    riskAlerts,
    pricingMode,
    shortWorkOptionId: shortOption?.id || null,
    shortWorkLabel: shortOption?.label || null,
  };
}

export function calcResultDiff(estimate, result) {
  const estimatePersonDays = calcPersonDays(
    estimate.worker_count,
    estimate.planned_days,
  );
  const actualPersonDays = calcPersonDays(
    result.actual_worker_count,
    result.actual_days,
  );
  const estimateOther =
    (estimate.consumables_cost || 0) +
    (estimate.tech_fee || 0) +
    (estimate.misc_cost || 0);
  const actualOther =
    (result.actual_consumables_cost || 0) +
    (result.actual_tech_fee || 0) +
    (result.actual_misc_cost || 0);

  return {
    personDaysDiff: Math.round((actualPersonDays - estimatePersonDays) * 10) / 10,
    materialPurchaseDiff:
      (result.actual_material_purchase_total || 0) -
      (estimate.material_purchase_total || 0),
    otherCostDiff: actualOther - estimateOther,
    amountDiff:
      (result.actual_order_amount || 0) - (estimate.subtotal || 0),
    estimateEffective: calcEffectiveUnitPrice(
      estimate.subtotal,
      estimatePersonDays,
    ),
    actualEffective: calcEffectiveUnitPrice(
      result.actual_order_amount,
      actualPersonDays,
    ),
  };
}
