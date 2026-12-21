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

// 公式フォームの作例。URL は本文から転用せず、寸法と試算条件から組み直す。
const HEAD_TAG = "【改良ヘッドの作例 v";
const HEAD_URL = "https://tannai-estimate-app.vercel.app/estimate/head.html#head-v";
const CAD_URL = "https://tannai-cad-prototype.vercel.app/#head=";
// 外径、長さ、羽根板厚、掘削板厚、台数、鋼材単価、掛け率、人数、日数、日単価、諸経費
const HEAD_RANGES = [
  [1200, 2000, 10], [1700, 2400, 5], [24, 50], [30, 60], [1, 20],
  [1, 10000], [1, 3, 0.01], [1, 10], [0.1, 30, 0.1], [0, 1000000], [0, 10000000],
];
// v2 は末尾に主軸パイプの肉厚・素材長・明細への計上フラグを持つ。
const HEAD_RANGES_V2 = [...HEAD_RANGES, [1, 90, 0.1], [1, 10000, 0.1], [0, 1]];

function headRequest(message) {
  if (typeof message !== "string") return null;
  const text = message.replace(/\r\n/g, "\n");
  const start = text.lastIndexOf(HEAD_TAG);
  if (start < 0 || (start > 0 && !text.slice(0, start).endsWith("\n\n"))) return null;
  const lines = text.slice(start).split("\n");
  const v2 = lines[0] === HEAD_TAG + "2】";
  const version = v2 ? 2 : 1;
  const prefix = HEAD_URL + version + "=";
  const url = lines.at(-1);
  if (lines.length !== (v2 ? 10 : 9) || !url.startsWith(prefix)) return null;

  // 材料明細は作例側で復元する。受信側では許可した文字と長さだけを通す。
  const parts = url.slice(prefix.length).split("~");
  if (parts.length !== (v2 ? 2 : 1)) return null;
  if (v2 && !/^[A-Za-z0-9_-]{1,1350}$/.test(parts[1])) return null;
  const values = parts[0].split(",").map(Number);
  const ranges = v2 ? HEAD_RANGES_V2 : HEAD_RANGES;
  if (values.length !== ranges.length) return null;
  for (const [i, [min, max, step = 1]] of ranges.entries()) {
    const n = values[i];
    if (!Number.isFinite(n) || n < min || n > max) return null;
    const factor = 1 / step;
    if (step >= 1 ? n % step !== 0 : Math.round(n * factor) / factor !== n) return null;
  }
  const [diameter, length, wing, cutter, quantity] = values;
  const size = `羽根外径 φ${diameter} mm ／ 呼び長さ ${length} mm`;
  const plates = `攪拌・共回り羽根 ${wing} mm ／ 掘削羽根 ${cutter} mm`;
  const shaftValues = values.slice(HEAD_RANGES.length);
  const [wall, stock, included] = shaftValues;
  const shaft = v2 ? `主軸 φ190.7 mm ／ 肉厚 ${wall} mm ／ 素材長 ${stock} mm ／ ${included ? "計上" : "対象外"}` : null;
  const cadUrl = CAD_URL + [...values.slice(0, 4), ...shaftValues].join(",");
  const estimateUrl = prefix + values.join(",") + (v2 ? "~" + parts[1] : "");
  const amount = lines.at(-6).match(v2
    ? /概算（税込）((?:0|[1-9]\d{0,2}(?:,\d{3}){0,4})円)$/
    : /概算（税込）([1-9]\d{0,2}(?:,\d{3}){0,3}円)$/);
  if (!amount) return null;
  const gross = amount[1];
  const expected = [
    HEAD_TAG + version + "】", size, plates, ...(v2 ? [shaft] : []), `数量 ${quantity}台 ／ 概算（税込）${gross}`,
    "仮単価での試算です。正式見積・製作用図面ではありません。",
    "CAD図面", cadUrl, "試算条件と図面", estimateUrl,
  ];
  if (expected.join("\n") !== text.slice(start)) return null;
  // 金額は送信者が記載した文字列。工賃の自動設定に使う quote とは分離する。
  return { body: text.slice(0, start).trimEnd(), size, plates, shaft, quantity, gross, cadUrl, estimateUrl };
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
    title: item.head ? "改良ヘッドのご相談" : hasQuote ? "農機具の" + classification.kindLabel : "修理のご相談",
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
  const head = row.quote == null ? headRequest(row.message) : null;
  return { ...row, head, classification: classifyQuote(row.quote), estimate };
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
