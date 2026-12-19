const PAGE_SIZE = 5;
const INQUIRY_FIELDS = "request_key,received_at,name,company,email,message,quote";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MISSING = "修理相談が見つかりません。";
const FAILED = "修理相談から保存できませんでした。一覧を再読み込みしてください。";
const KINDS = new Map([
  ["weld", "溶接補修"], ["straighten", "曲がりの修正"], ["repair", "修理"],
]);
const SLOTS = new Map([
  ["10", 10], ["20", 20], ["30", 30], ["40", 45], ["60", 60],
]);

function validKey(key) {
  return typeof key === "string" && UUID.test(key);
}

// 受付時の税込総額は固定の参考情報。現在の単価で再計算したり、工賃に加算したりしない。
export function classifyQuote(quote) {
  const none = { kindLabel: "修理相談", time: "", gross: "概算なし", basisLabel: "概算なし", basis: "none" };
  if (!quote || !KINDS.has(quote.kind)) return none;
  const { kind, minutes, low, high, basis } = quote;
  const kindLabel = KINDS.get(kind);
  if (minutes === "other") {
    return { kindLabel, time: "", gross: "個別見積もり", basisLabel: "作業時間を要確認", basis: "manual" };
  }
  if (!SLOTS.has(minutes) && minutes !== "50") return none;
  const time = minutes === "50" ? "50分前後" : "約" + minutes + "分";
  const valid = Number.isSafeInteger(low) && low > 0 && Number.isSafeInteger(high) && high >= low;
  if (!valid || !["standard", "history", "manual"].includes(basis)) return none;
  const yen = n => n.toLocaleString("ja-JP") + "円";
  return {
    kindLabel, time, gross: low === high ? yen(low) : yen(low) + "〜" + yen(high),
    basis, basisLabel: { standard: "標準料金", history: "過去の見積実績", manual: "個別確認" }[basis],
  };
}

export function initialFromInquiry(item) {
  const { quote, classification } = item;
  const hasQuote = classification.basis !== "none";
  const slot = hasQuote ? SLOTS.get(quote.minutes) : null;
  return {
    customer_name: item.company.trim() || item.name,
    customer_honorific: item.company.trim() ? "御中" : "様",
    title: hasQuote ? "農機具の" + classification.kindLabel : "修理のご相談",
    labor_label: quote?.kind === "weld" ? "溶接費" : "修理費",
    status: "draft",
    pricing_mode: slot || (hasQuote && quote.minutes === "50") ? "short" : "standard",
    short_work_option_id: slot ?? null,
    worker_count: 1, planned_days: 1, unit_price: 0,
  };
}

function ownedInquiries(db, userId) {
  return db.from("repair_inquiries").select(INQUIRY_FIELDS).eq("owner_id", userId);
}

function ownedLinks(db, userId) {
  return db.from("repair_estimate_links").select("request_key,estimate_id").eq("owner_id", userId);
}

export async function ownsEstimate(db, userId, id) {
  if (!userId || typeof id !== "string" || !id) return false;
  const { data, error } = await db.from("estimates").select("id")
    .eq("id", id).eq("user_id", userId).maybeSingle();
  return !error && Boolean(data);
}

function present(row, estimate) {
  return { ...row, classification: classifyQuote(row.quote), estimate };
}

async function withEstimates(db, userId, rows) {
  if (!rows.length) return [];
  const links = await ownedLinks(db, userId).in("request_key", rows.map(r => r.request_key));
  if (links.error) throw new Error(FAILED);
  const ids = new Map(links.data.map(r => [r.request_key, r.estimate_id]));
  const estimates = new Map();
  if (ids.size) {
    const result = await db.from("estimates").select("id,estimate_no,total_with_tax,status")
      .eq("user_id", userId).in("id", [...ids.values()]);
    if (result.error || result.data.length !== ids.size) throw new Error(FAILED);
    for (const estimate of result.data) estimates.set(estimate.id, estimate);
  }
  return rows.map(row => present(row, estimates.get(ids.get(row.request_key)) ?? null));
}

export async function loadOwnedInbox(db, userId, query) {
  const page = typeof query === "string" && /^[1-9]\d{0,5}$/.test(query) ? Number(query) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const failed = { error: true, page, items: [], hasNext: false };
  if (!userId) return failed;
  try {
    const { data, error } = await ownedInquiries(db, userId)
      .order("received_at", { ascending: false }).order("request_key", { ascending: false })
      .range(offset, offset + PAGE_SIZE);
    if (error) return failed;
    const items = await withEstimates(db, userId, data.slice(0, PAGE_SIZE));
    return { items, page, hasNext: data.length > PAGE_SIZE };
  } catch {
    // 相談の障害で通常の見積一覧まで使えなくしない。
    return failed;
  }
}

export async function getOwnedInquiry(db, userId, key) {
  if (!userId || !validKey(key)) return null;
  const { data, error } = await ownedInquiries(db, userId).eq("request_key", key).maybeSingle();
  if (error) throw new Error(FAILED);
  if (!data) return null;
  const [item] = await withEstimates(db, userId, [data]);
  return item;
}

export async function getInquiryForEstimate(db, userId, estimate) {
  if (!userId || !estimate?.id || estimate.user_id !== userId) return null;
  const link = await ownedLinks(db, userId).eq("estimate_id", estimate.id).maybeSingle();
  if (link.error) throw new Error(FAILED);
  if (!link.data) return null;
  const { data, error } = await ownedInquiries(db, userId)
    .eq("request_key", link.data.request_key).maybeSingle();
  if (error) throw new Error(FAILED);
  return data ? present(data, estimate) : null;
}

// userId は保存時の auth.getUser() から取得。estimateRow は Server Action で再計算済み。
export async function saveForInquiry(db, userId, payload, estimateRow, materials) {
  const { inquiryKey, confirmed, id } = payload;
  if (!userId || !validKey(inquiryKey) || id != null) return { error: MISSING };
  if (confirmed !== true || !(estimateRow.labor_cost > 0 && estimateRow.total_with_tax > 0)) {
    return { error: "工賃と税込合計を確認してください。" };
  }
  const check = await db.from("repair_inquiries").select("request_key")
    .eq("owner_id", userId).eq("request_key", inquiryKey).maybeSingle();
  if (check.error) return { error: FAILED };
  if (!check.data) return { error: MISSING };
  const { data, error } = await db.rpc("save_inquiry_estimate", {
    p_request_key: inquiryKey, p_estimate: estimateRow, p_materials: materials, p_confirmed: true,
  });
  if (error || !data) return { error: error?.code === "P0002" ? MISSING : FAILED };
  return { id: data };
}
