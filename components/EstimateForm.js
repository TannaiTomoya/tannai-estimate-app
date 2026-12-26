"use client";

import { useCallback, useMemo, useState } from "react";
import {
  MARKUP_RATE_OPTIONS,
  PRICING_MODE_SHORT,
  PRICING_MODE_STANDARD,
  SHORT_WORK_OPTIONS,
  STATUS_OPTIONS,
  UNIT_PRICE_OPTIONS,
  WORKLOAD_OPTIONS,
} from "@/lib/constants";
import {
  computeEstimateTotals,
  getRecommendedUnitPrice,
  normalizePricingMode,
} from "@/lib/estimate-calc";
import { saveEstimateAction } from "@/app/actions";
import {
  formatYen,
  formatYenInclTax,
  validateMoneyInput,
} from "@/lib/money-input";
import {
  CUSTOMER_HONORIFIC_OPTIONS,
  DEFAULT_CUSTOMER_HONORIFIC,
  DEFAULT_MATERIAL_UNIT,
  LABOR_LABEL,
  LABOR_LABEL_OPTIONS,
  MATERIAL_UNIT_OPTIONS,
  daysBetween,
  defaultValidUntil,
  formatCustomerAddress,
  normalizeCustomerHonorific,
  normalizeLaborLabel,
  stripCustomerHonorific,
} from "@/lib/company";
import MoneyField from "./MoneyField";
import OfficeEstimateDraft from "./OfficeEstimateDraft";
import styles from "./estimate-form.module.css";

/** 端末のローカル日付で YYYY-MM-DD（UTC 基準だと 21 時以降に前日になるため） */
function todayString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function emptyMaterial() {
  return { name: "", unitPurchasePrice: "", quantity: "", unit: DEFAULT_MATERIAL_UNIT };
}

function mapInitial(initial, validDays, defaultStaff, fromInquiry) {
  const defaultShortOption = fromInquiry ? null : 30;
  if (!initial) {
    const defaultCondition = {
      workload: "medium",
      includesConsumables: false,
      includesTechFee: false,
    };
    const today = todayString();
    return {
      id: null,
      title: "",
      customerName: "",
      customerHonorific: DEFAULT_CUSTOMER_HONORIFIC,
      workLocation: "",
      estimateDate: today,
      deliveryDate: "",
      validUntil: defaultValidUntil(today, validDays),
      customerNote: "",
      staffName: defaultStaff || "",
      laborLabel: LABOR_LABEL,
      pricingMode: PRICING_MODE_STANDARD,
      shortWorkOptionId: defaultShortOption,
      workerCount: 1,
      plannedDays: 1,
      workload: "medium",
      includesConsumables: false,
      includesTechFee: false,
      workDescription: "",
      unitPrice: fromInquiry ? 0 : getRecommendedUnitPrice(defaultCondition).price,
      materials: [emptyMaterial()],
      markupRate: 1.2,
      consumablesCost: 0,
      techFee: 0,
      miscCost: 0,
      reasonUnitPrice: "",
      reasonManpower: "",
      reasonDelivery: "",
      status: "draft",
    };
  }

  return {
    id: fromInquiry ? null : initial.id,
    title: initial.title || "",
    customerName: stripCustomerHonorific(initial.customer_name),
    customerHonorific: normalizeCustomerHonorific(initial.customer_honorific, initial.customer_name),
    workLocation: initial.work_location || "",
    estimateDate: initial.estimate_date || todayString(),
    deliveryDate: initial.delivery_date || "",
    validUntil:
      initial.valid_until ||
      defaultValidUntil(initial.estimate_date || todayString(), validDays),
    customerNote: initial.customer_note || "",
    staffName: initial.staff_name || defaultStaff || "",
    laborLabel: normalizeLaborLabel(initial.labor_label),
    pricingMode: normalizePricingMode(initial.pricing_mode),
    shortWorkOptionId: Number(initial.short_work_option_id) || defaultShortOption,
    workerCount: initial.worker_count ?? 1,
    plannedDays: initial.planned_days ?? 1,
    workload: initial.workload || "medium",
    includesConsumables: Boolean(initial.includes_consumables),
    includesTechFee: Boolean(initial.includes_tech_fee),
    workDescription: initial.work_description || "",
    unitPrice: initial.unit_price ?? (fromInquiry ? 0 : 50000),
    materials:
      initial.materials?.length > 0
        ? initial.materials.map((row) => ({
            name: row.name || "",
            unitPurchasePrice: row.unit_purchase_price ?? "",
            quantity: row.quantity ?? "",
            unit: row.unit || DEFAULT_MATERIAL_UNIT,
          }))
        : [emptyMaterial()],
    markupRate: Number(initial.material_markup_rate) || 1.2,
    consumablesCost: initial.consumables_cost || 0,
    techFee: initial.tech_fee || 0,
    miscCost: initial.misc_cost || 0,
    reasonUnitPrice: initial.reason_unit_price || "",
    reasonManpower: initial.reason_manpower || "",
    reasonDelivery: initial.reason_delivery || "",
    status: initial.status || "draft",
  };
}

export default function EstimateForm({
  draftId = null,
  initialEstimate = null,
  inquiryKey: hpKey = null,
  caseId = null,
  managedCase = false,
  authSkipped = false,
  validDays = 30,
  defaultStaff = "",
}) {
  const inquiryKey = caseId ?? hpKey;
  const [form, setForm] = useState(() =>
    mapInitial(initialEstimate, validDays, defaultStaff, Boolean(inquiryKey)),
  );
  // Never autosave changes to an issued estimate or an inquiry.
  const withDraft = !authSkipped && !initialEstimate && !inquiryKey;
  const [ready, setReady] = useState(!withDraft || !draftId);
  const restore = useCallback((data) => {
    setForm(data);
    setReady(true);
  }, []);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  // 内容が変わると form は新しいオブジェクトになる。確認はその時点の入力だけに有効。
  const [confirmedForm, setConfirmedForm] = useState(null);
  const confirmed = confirmedForm === form;

  // 金額欄は整数のみ。小数点などが入っている欄は計算では 0 扱いにし、保存を止める。
  const money = useMemo(() => {
    const fields = {
      unitPrice: validateMoneyInput(form.unitPrice),
      consumablesCost: validateMoneyInput(form.consumablesCost),
      techFee: validateMoneyInput(form.techFee),
      miscCost: validateMoneyInput(form.miscCost),
    };
    const materialErrors = form.materials.map(
      (row) => validateMoneyInput(row.unitPurchasePrice).error,
    );
    const hasError =
      Object.values(fields).some((f) => f.error) ||
      materialErrors.some((e) => e);
    return { fields, materialErrors, hasError };
  }, [form]);

  const isShortMode = form.pricingMode === PRICING_MODE_SHORT;

  const totals = useMemo(
    () =>
      computeEstimateTotals({
        pricingMode: form.pricingMode,
        shortWorkOptionId: form.shortWorkOptionId,
        workload: form.workload,
        includesConsumables: form.includesConsumables,
        includesTechFee: form.includesTechFee,
        workerCount: form.workerCount,
        plannedDays: form.plannedDays,
        unitPrice: money.fields.unitPrice.value ?? 0,
        materials: form.materials.map((row) => ({
          ...row,
          unitPurchasePrice: validateMoneyInput(row.unitPurchasePrice).value ?? 0,
        })),
        markupRate: form.markupRate,
        consumablesCost: money.fields.consumablesCost.value ?? 0,
        techFee: money.fields.techFee.value ?? 0,
        miscCost: money.fields.miscCost.value ?? 0,
      }),
    [form, money],
  );

  let inquiryIssue = null;
  if (inquiryKey && !money.hasError) {
    if (isShortMode && !totals.shortWorkOptionId) {
      inquiryIssue = { href: "#estimate-pricing", text: "作業時間を選んでください。" };
    } else if (!isShortMode && !totals.personDays) {
      inquiryIssue = { href: "#estimate-conditions", text: "作業人数と想定日数を入力してください。" };
    } else if (!(totals.laborCost > 0)) {
      inquiryIssue = { href: "#estimate-pricing", text: "単価を選ぶか、金額を入力してください。" };
    } else {
      // 保存時に材料名が空の行は除外される。確認した合計と保存額がずれるのを防ぐ。
      const unnamed = form.materials.findIndex(
        (row) => !row.name.trim() && row.quantity > 0 && validateMoneyInput(row.unitPurchasePrice).value > 0,
      );
      if (unnamed !== -1) {
        inquiryIssue = { href: `#material-name-${unnamed}`, text: `材料 ${unnamed + 1} の材料名を入力してください。` };
      }
    }
  }

  function updateField(key, value) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function updateMaterial(index, key, value) {
    setForm((prev) => {
      const materials = prev.materials.map((row, i) =>
        i === index ? { ...row, [key]: value } : row,
      );
      return { ...prev, materials };
    });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!ready) return;
    if (money.hasError) {
      setError(
        "金額欄に小数点や数字以外が入っています。赤く表示された欄を直してから保存してください。",
      );
      return;
    }
    if (inquiryKey && (inquiryIssue || !confirmed || pending)) return;
    setPending(true);
    setError("");

    const cleanMaterials = form.materials.map((row) => ({
      ...row,
      unitPurchasePrice: validateMoneyInput(row.unitPurchasePrice).value ?? 0,
    }));

    // 送るのは入力値のみ。金額・合計・推奨単価・アラートはサーバ側で再計算する。
    const result = await saveEstimateAction({
      ...(hpKey ? { inquiryKey: hpKey, confirmed } : {}),
      ...(caseId ? { caseId, confirmed, confirmedAmount: totals.totalWithTax } : {}),
      id: form.id,
      title: form.title,
      customerName: form.customerName,
      customerHonorific: form.customerHonorific,
      workLocation: form.workLocation,
      estimateDate: form.estimateDate,
      deliveryDate: form.deliveryDate,
      validUntil: form.validUntil,
      customerNote: form.customerNote,
      staffName: form.staffName,
      laborLabel: form.laborLabel,
      pricingMode: form.pricingMode,
      shortWorkOptionId: form.shortWorkOptionId,
      workerCount: form.workerCount,
      plannedDays: form.plannedDays,
      workload: form.workload,
      includesConsumables: form.includesConsumables,
      includesTechFee: form.includesTechFee,
      workDescription: form.workDescription,
      unitPrice: money.fields.unitPrice.value ?? 0,
      markupRate: form.markupRate,
      consumablesCost: money.fields.consumablesCost.value ?? 0,
      techFee: money.fields.techFee.value ?? 0,
      miscCost: money.fields.miscCost.value ?? 0,
      reasonUnitPrice: form.reasonUnitPrice,
      reasonManpower: form.reasonManpower,
      reasonDelivery: form.reasonDelivery,
      status: form.status,
      materials: cleanMaterials,
    });

    if (result?.error) {
      setError(result.error);
      setPending(false);
    }
  }

  const reasonMissing =
    !form.reasonUnitPrice.trim() || !form.reasonManpower.trim();

  return (
    <form className={styles.page} onSubmit={handleSubmit}>
      {withDraft && <OfficeEstimateDraft draftId={draftId} form={form} restore={restore} />}
      {ready && <>
      {authSkipped ? (
        <p className={styles.banner}>
          開発用スキップ中です。保存には通常ログインが必要です。
        </p>
      ) : null}

      {!inquiryKey && error ? <p className={styles.error}>{error}</p> : null}

      <section className={styles.section}>
        <h2>1. 案件情報</h2>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="title">案件名</label>
            <input
              id="title"
              required
              value={form.title}
              onChange={(e) => updateField("title", e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="customerName">顧客名</label>
            <input
              id="customerName"
              required
              value={form.customerName}
              onChange={(e) => updateField("customerName", e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="customerHonorific">宛名</label>
            <select
              id="customerHonorific"
              value={form.customerHonorific}
              onChange={(e) => updateField("customerHonorific", e.target.value)}
            >
              {CUSTOMER_HONORIFIC_OPTIONS.map((honorific) => (
                <option key={honorific} value={honorific}>
                  {honorific === "様" ? "様（個人）" : "御中（会社・団体）"}
                </option>
              ))}
            </select>
            <p className={styles.fieldHint}>
              見積書には「{formatCustomerAddress(form.customerName || "顧客名", form.customerHonorific)}」と印字します。
            </p>
          </div>
          <div className={`${styles.field} ${styles.fieldFull}`}>
            <label htmlFor="workLocation">作業場所（任意）</label>
            <input
              id="workLocation"
              value={form.workLocation}
              onChange={(e) => updateField("workLocation", e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="estimateDate">見積もり日</label>
            <input
              id="estimateDate"
              type="date"
              required
              value={form.estimateDate}
              onChange={(e) => updateField("estimateDate", e.target.value)}
            />
          </div>
          <div className={styles.field}>
            <label htmlFor="deliveryDate">顧客提示予定納期（任意）</label>
            <input
              id="deliveryDate"
              type="date"
              value={form.deliveryDate}
              onChange={(e) => updateField("deliveryDate", e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2>2. 見積の種類</h2>
        <p className={styles.explain}>
          農家さん・個人のお客様向けの短時間作業は「短時間」を選ぶと、時間帯の料金表から選べます。
          料金は税抜で計算し、ボタンには税込で表示します。
        </p>
        <div className={styles.chips}>
          <button
            type="button"
            className={
              !isShortMode ? styles.chipActive : styles.chip
            }
            aria-pressed={!isShortMode}
            onClick={() => updateField("pricingMode", PRICING_MODE_STANDARD)}
          >
            通常見積
          </button>
          <button
            type="button"
            className={
              isShortMode ? styles.chipActive : styles.chip
            }
            aria-pressed={isShortMode}
            onClick={() => {
              setForm((prev) => ({
                ...prev,
                pricingMode: PRICING_MODE_SHORT,
                shortWorkOptionId: prev.shortWorkOptionId || (inquiryKey ? null : 30),
                workerCount: 1,
                plannedDays: inquiryKey ? 1 : 0,
                unitPrice: 0,
              }));
            }}
          >
            短時間（農家・個人向け）
          </button>
        </div>
      </section>

      <section id="estimate-conditions" className={styles.section}>
        <h2>3. 作業条件</h2>
        <div className={styles.grid}>
          {!isShortMode ? (
            <>
              <div className={styles.field}>
                <label htmlFor="workerCount">作業人数</label>
                <input
                  id="workerCount"
                  type="number"
                  min="0"
                  step="1"
                  value={form.workerCount}
                  onChange={(e) => updateField("workerCount", e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="plannedDays">
                  想定日数 <span className={styles.unit}>（半日は 0.5）</span>
                </label>
                <input
                  id="plannedDays"
                  type="number"
                  min="0"
                  step="0.5"
                  value={form.plannedDays}
                  onChange={(e) => updateField("plannedDays", e.target.value)}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="workload">作業負荷</label>
                <select
                  id="workload"
                  value={form.workload}
                  onChange={(e) => updateField("workload", e.target.value)}
                >
                  {WORKLOAD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
          <div className={styles.field}>
            <label htmlFor="includesConsumables">消耗品を含むか</label>
            <select
              id="includesConsumables"
              value={form.includesConsumables ? "yes" : "no"}
              onChange={(e) =>
                updateField("includesConsumables", e.target.value === "yes")
              }
            >
              <option value="no">いいえ</option>
              <option value="yes">はい</option>
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="includesTechFee">技術料を含むか</label>
            <select
              id="includesTechFee"
              value={form.includesTechFee ? "yes" : "no"}
              onChange={(e) =>
                updateField("includesTechFee", e.target.value === "yes")
              }
            >
              <option value="no">いいえ</option>
              <option value="yes">はい</option>
            </select>
          </div>
          <div className={`${styles.field} ${styles.fieldFull}`}>
            <label htmlFor="workDescription">作業内容の簡単な説明（任意）</label>
            <textarea
              id="workDescription"
              value={form.workDescription}
              onChange={(e) => updateField("workDescription", e.target.value)}
            />
          </div>
        </div>
        {!isShortMode ? (
          <p className={styles.explain}>
            <strong>延べ人日（のべにんにち）</strong> = 作業人数 × 想定日数。
            「1人が1日働く」を1と数えた作業量です。
            <br />
            今回: {Number(form.workerCount) || 0}人 × {Number(form.plannedDays) || 0}日 ={" "}
            <strong>{totals.personDays} 人日</strong>
            。この数に1人1日単価をかけたものが工賃になります。
          </p>
        ) : (
          <p className={styles.explain}>
            短時間作業は時間帯の料金表で工賃を決めます。材料費・消耗品などは下の欄で追加できます。
          </p>
        )}
      </section>

      <section id="estimate-pricing" className={styles.section}>
        <h2>4. 単価と工賃</h2>
        {inquiryIssue?.href === "#estimate-pricing" ? (
          <p className={styles.notice}>{inquiryIssue.text}</p>
        ) : null}
        <div className={styles.field}>
          <label htmlFor="laborLabel">見積書の品名（件名に合わせて選択）</label>
          <select
            id="laborLabel"
            value={form.laborLabel}
            onChange={(e) => updateField("laborLabel", e.target.value)}
          >
            {LABOR_LABEL_OPTIONS.map((label) => (
              <option key={label} value={label}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {isShortMode ? (
          <>
            <p className={styles.hint}>作業時間を選ぶ（表示は税込・保存は税抜）</p>
            <div className={styles.chips}>
              {SHORT_WORK_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={Number(form.shortWorkOptionId) === opt.id}
                  className={
                    Number(form.shortWorkOptionId) === opt.id
                      ? styles.chipActive
                      : styles.chip
                  }
                  onClick={() => updateField("shortWorkOptionId", opt.id)}
                >
                  {opt.label}
                  <br />
                  {formatYenInclTax(opt.priceExcl)}
                </button>
              ))}
            </div>
            <p className={styles.hint}>
              工賃（税抜）: <strong>{formatYen(totals.laborCost)}</strong>
              {" / "}
              税込表示: <strong>{formatYenInclTax(totals.laborCost)}</strong>
            </p>
          </>
        ) : (
          <>
            <p className={styles.hint}>
              推奨単価（参考）: ¥{totals.recommended.price.toLocaleString("ja-JP")}
              {totals.recommended.maxPrice
                ? ` 〜 ¥${totals.recommended.maxPrice.toLocaleString("ja-JP")}`
                : ""}{" "}
              （{totals.recommended.label}）
            </p>
            <p className={styles.hint}>単価候補から選択</p>
            <div className={styles.chips}>
              {UNIT_PRICE_OPTIONS.map((price) => (
                <button
                  key={price}
                  type="button"
                  className={
                    Number(form.unitPrice) === price
                      ? styles.chipActive
                      : styles.chip
                  }
                  onClick={() => updateField("unitPrice", price)}
                >
                  {price === totals.recommended.price ? "★ " : ""}
                  ¥{price.toLocaleString("ja-JP")}
                </button>
              ))}
            </div>
            <MoneyField
              id="unitPrice"
              label="採用する1人1日単価（手動調整可）"
              value={form.unitPrice}
              onChange={(v) => updateField("unitPrice", v)}
              placeholder="例: 50000"
            />
            <p className={styles.hint}>
              推奨との差額:{" "}
              {formatYen((money.fields.unitPrice.value ?? 0) - totals.recommended.price)}
            </p>
            <p className={styles.hint}>
              工賃 = {totals.personDays} 人日 × {formatYen(money.fields.unitPrice.value ?? 0)} ={" "}
              <strong>{formatYen(totals.laborCost)}</strong>
            </p>
          </>
        )}
      </section>

      <section className={styles.section}>
        <h2>5. 材料費</h2>
        <p className={styles.explain}>
          使う材料を1つずつ書きます。材料が複数あるときは下の
          「＋ 材料をもう1つ追加」を押すと入力欄が増えます。
          材料を使わない場合は空欄のままで構いません。
        </p>
        {form.materials.map((row, index) => {
          const price = validateMoneyInput(row.unitPurchasePrice).value ?? 0;
          const qty = Number(row.quantity) || 0;
          return (
            <div className={styles.materialCard} key={index}>
              <div className={styles.materialHead}>
                <span>材料 {index + 1}</span>
                {form.materials.length > 1 ? (
                  <button
                    type="button"
                    className={styles.removeButton}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        materials: prev.materials.filter((_, i) => i !== index),
                      }))
                    }
                  >
                    この材料を消す
                  </button>
                ) : null}
              </div>
              <div className={styles.grid}>
                <div className={`${styles.field} ${styles.fieldFull}`}>
                  <label htmlFor={`material-name-${index}`}>材料名</label>
                  <input
                    id={`material-name-${index}`}
                    placeholder="例: 油圧ホース"
                    value={row.name}
                    onChange={(e) => updateMaterial(index, "name", e.target.value)}
                  />
                </div>
                <MoneyField
                  id={`material-price-${index}`}
                  label="仕入れ単価（1個あたり）"
                  value={row.unitPurchasePrice}
                  onChange={(v) => updateMaterial(index, "unitPurchasePrice", v)}
                  placeholder="例: 12000"
                  compact
                />
                <div className={`${styles.field} ${styles.fieldCompact}`}>
                  <label htmlFor={`material-qty-${index}`}>
                    数量 <span className={styles.unit}>（個数・小数可）</span>
                  </label>
                  <input
                    id={`material-qty-${index}`}
                    type="number"
                    min="0"
                    step="0.1"
                    inputMode="decimal"
                    placeholder="例: 2"
                    value={row.quantity}
                    onChange={(e) => updateMaterial(index, "quantity", e.target.value)}
                  />
                </div>
                <div className={`${styles.field} ${styles.fieldCompact}`}>
                  <label htmlFor={`material-unit-${index}`}>
                    単位 <span className={styles.unit}>（見積書に印字）</span>
                  </label>
                  <input
                    id={`material-unit-${index}`}
                    list="material-unit-options"
                    placeholder="個"
                    maxLength={10}
                    value={row.unit}
                    onChange={(e) => updateMaterial(index, "unit", e.target.value)}
                  />
                </div>
              </div>
              <p className={styles.materialTotal}>
                この材料の仕入れ額: {formatYen(price)} × {qty}
                {row.unit || DEFAULT_MATERIAL_UNIT} = {formatYen(price * qty)}
              </p>
            </div>
          );
        })}
        <datalist id="material-unit-options">
          {MATERIAL_UNIT_OPTIONS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() =>
              setForm((prev) => ({
                ...prev,
                materials: [...prev.materials, emptyMaterial()],
              }))
            }
          >
            ＋ 材料をもう1つ追加
          </button>
        </div>
        <div className={styles.field}>
          <label htmlFor="markupRate">掛け率</label>
          <select
            id="markupRate"
            value={form.markupRate}
            onChange={(e) => updateField("markupRate", e.target.value)}
          >
            {MARKUP_RATE_OPTIONS.map((rate) => (
              <option key={rate} value={rate}>
                {rate}
              </option>
            ))}
            {MARKUP_RATE_OPTIONS.some((r) => r === Number(form.markupRate)) ? null : (
              <option value={form.markupRate}>その他（下で調整）</option>
            )}
          </select>
        </div>
        <div className={styles.field}>
          <label htmlFor="markupRateManual">掛け率（自由入力）</label>
          <input
            id="markupRateManual"
            type="number"
            min="0"
            step="0.01"
            value={form.markupRate}
            onChange={(e) => updateField("markupRate", e.target.value)}
          />
        </div>
        <p className={styles.hint}>
          仕入れ合計 {formatYen(totals.materialPurchaseTotal)} × 掛け率{" "}
          {Number(form.markupRate) || 0} = 材料費{" "}
          <strong>{formatYen(totals.materialCost)}</strong>
        </p>
      </section>

      <section className={styles.section}>
        <h2>6. その他費用</h2>
        <p className={styles.explain}>
          金額は <strong>数字だけ</strong> で入力してください（例: 20000）。
          「20.000」のように小数点を入れると計算が合わなくなるため、入力できません。
        </p>
        <div className={styles.grid}>
          <MoneyField
            id="consumablesCost"
            label="消耗品費"
            value={form.consumablesCost}
            onChange={(v) => updateField("consumablesCost", v)}
          />
          <MoneyField
            id="techFee"
            label="技術料"
            value={form.techFee}
            onChange={(v) => updateField("techFee", v)}
          />
          <MoneyField
            id="miscCost"
            label="諸経費"
            value={form.miscCost}
            onChange={(v) => updateField("miscCost", v)}
          />
        </div>
      </section>

      <section className={styles.section}>
        <h2>7. 合計とアラート</h2>
        {money.hasError ? (
          <p className={styles.blockingNotice}>
            金額欄に小数点や数字以外が入っています。その欄は 0 として計算しています。
            直すまで保存できません。
          </p>
        ) : null}
        {totals.riskAlerts.length > 0 ? (
          <div className={styles.alerts}>
            <strong>注意</strong>
            <ul>
              {totals.riskAlerts.map((alert) => (
                <li key={alert}>{alert}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <ul className={styles.summaryList}>
          <li>
            <span>工賃</span>
            <span>¥{totals.laborCost.toLocaleString("ja-JP")}</span>
          </li>
          <li>
            <span>材料費</span>
            <span>¥{totals.materialCost.toLocaleString("ja-JP")}</span>
          </li>
          <li>
            <span>消耗品費</span>
            <span>{formatYen(money.fields.consumablesCost.value ?? 0)}</span>
          </li>
          <li>
            <span>技術料</span>
            <span>{formatYen(money.fields.techFee.value ?? 0)}</span>
          </li>
          <li>
            <span>諸経費</span>
            <span>{formatYen(money.fields.miscCost.value ?? 0)}</span>
          </li>
          <li>
            <span>小計（税抜）</span>
            <span>¥{totals.subtotal.toLocaleString("ja-JP")}</span>
          </li>
          <li>
            <span>消費税（10%）</span>
            <span>¥{totals.taxAmount.toLocaleString("ja-JP")}</span>
          </li>
        </ul>
        <p className={styles.total}>
          合計（税込）: ¥{totals.totalWithTax.toLocaleString("ja-JP")}
        </p>
        {!isShortMode ? (
          <p className={styles.hint}>
            1人日あたり実質単価:{" "}
            {totals.effectiveUnitPrice == null
              ? "—"
              : `¥${totals.effectiveUnitPrice.toLocaleString("ja-JP")}`}
          </p>
        ) : (
          <p className={styles.hint}>
            短時間料金の税込合計: {formatYenInclTax(totals.subtotal)}
            （小計税抜 ¥{totals.subtotal.toLocaleString("ja-JP")} ＋ 税 ¥
            {totals.taxAmount.toLocaleString("ja-JP")}）
          </p>
        )}
      </section>

      <section className={styles.section}>
        <h2>8. 顧客向け情報（見積書に印字）</h2>
        <p className={styles.explain}>
          ここに書いた内容は<strong>見積書に印字されます</strong>。
          社内向けの判断理由は下の「9. 判断理由メモ」に書いてください。
        </p>
        <div className={styles.grid}>
          <div className={styles.field}>
            <label htmlFor="validUntil">
              見積有効期限 <span className={styles.unit}>（既定: 見積日＋{validDays}日）</span>
            </label>
            <input
              id="validUntil"
              type="date"
              value={form.validUntil}
              onChange={(e) => updateField("validUntil", e.target.value)}
            />
            <p className={styles.fieldHint}>
              見積書には「有効期限: {form.validUntil || "—"}（見積日より
              {daysBetween(form.estimateDate, form.validUntil) ?? "—"}日間）」と印字されます。
            </p>
          </div>
          <div className={styles.field}>
            <label htmlFor="staffName">
              担当者 <span className={styles.unit}>（見積書に印字。印は印刷後に手押し）</span>
            </label>
            <input
              id="staffName"
              placeholder="例: 丹内"
              value={form.staffName}
              onChange={(e) => updateField("staffName", e.target.value)}
            />
          </div>
          <div className={`${styles.field} ${styles.fieldFull}`}>
            <label htmlFor="customerNote">顧客向け備考（任意）</label>
            <textarea
              id="customerNote"
              placeholder="例: 本見積は現地確認の結果により変更になる場合があります。"
              value={form.customerNote}
              onChange={(e) => updateField("customerNote", e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className={styles.section}>
        <h2>9. 判断理由メモ</h2>
        {reasonMissing ? (
          <p className={styles.notice}>
            単価・人数日数の理由が未入力です。保存はできますが、できるだけ記入してください。
          </p>
        ) : null}
        <div className={styles.field}>
          <label htmlFor="reasonUnitPrice">単価を決めた理由</label>
          <textarea
            id="reasonUnitPrice"
            value={form.reasonUnitPrice}
            onChange={(e) => updateField("reasonUnitPrice", e.target.value)}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="reasonManpower">人数・日数を決めた理由</label>
          <textarea
            id="reasonManpower"
            value={form.reasonManpower}
            onChange={(e) => updateField("reasonManpower", e.target.value)}
          />
        </div>
        <div className={styles.field}>
          <label htmlFor="reasonDelivery">納期を決めた理由（任意）</label>
          <textarea
            id="reasonDelivery"
            value={form.reasonDelivery}
            onChange={(e) => updateField("reasonDelivery", e.target.value)}
          />
        </div>
      </section>

      <section className={styles.section}>
        <h2>{inquiryKey ? "10. 見積書の確認と保存" : "10. 保存"}</h2>
        <div className={styles.field}>
          <label htmlFor="status">ステータス</label>
          <select
            id="status"
            disabled={Boolean(caseId || managedCase)}
            value={form.status}
            onChange={(e) => updateField("status", e.target.value)}
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        {(caseId || managedCase) && <p className={styles.notice}>提示・受注・完了は電話・来店の受付詳細で記録します。</p>}
        {inquiryKey ? (
          <div className={styles.confirmation}>
            <div className={styles.confirmationTotal} aria-live="polite">
              <span>見積金額（税込）</span>
              <strong>
                {inquiryIssue || money.hasError ? "未確定" : formatYen(totals.totalWithTax)}
              </strong>
            </div>
            {inquiryIssue ? (
              <a href={inquiryIssue.href}>{inquiryIssue.text}</a>
            ) : null}
            <label>
              <input
                type="checkbox"
                required
                checked={confirmed}
                disabled={pending || money.hasError || Boolean(inquiryIssue)}
                onChange={(event) => setConfirmedForm(event.target.checked ? form : null)}
              />
              <span>相談内容と見積金額を確認し、この金額で見積書を作成します。</span>
            </label>
            <p>保存してもお客様には自動送信されません。</p>
          </div>
        ) : null}
        {inquiryKey && error ? <p className={styles.error} role="alert">{error}</p> : null}
        <div className={styles.actions}>
          <button
            className={styles.button}
            type="submit"
            disabled={pending || money.hasError || Boolean(inquiryKey && (!confirmed || inquiryIssue))}
          >
            {pending
              ? "保存中..."
              : money.hasError
                ? "金額欄を直すと保存できます"
                : inquiryKey
                  ? "見積書を作成して保存"
                  : "保存する"}
          </button>
        </div>
      </section>
      </>}
    </form>
  );
}
