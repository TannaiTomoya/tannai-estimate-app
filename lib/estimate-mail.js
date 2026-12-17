import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { getInquiryForEstimate } from "./repair-inquiries.js";

export const MAIL_COOKIE = "__Host-estimate-smtp";
export const SESSION_SECONDS = 8 * 60 * 60;
const PREVIEW_MS = 10 * 60 * 1000;
const MATERIALS = "id,name,quantity,unit,unit_purchase_price,line_total,sort_order";
const FIELDS = "id,estimate_id,estimate_no,total_with_tax,recipient,sender,subject,body,created_at,finished_at,status,pdf_sha256";
const missing = () => problem(404, "見積もりが見つかりません。");
const stale = () => problem(409, "確認の期限が切れたか、見積書または送信履歴が変わりました。再読み込みして、もう一度内容を確認してください。");
const offline = () => problem(503, "送信に必要な情報を確認できません。送信履歴をご確認ください。");
const problem = (code, error) => ({ code, data: { error } });
const hash = data => createHash("sha256").update(data).digest("hex");
const address = /^[a-zA-Z0-9!#$%&'*+/=?^_{}|~.-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const validAddress = value => typeof value === "string" && value.length <= 254 && address.test(value);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// Next.js が内部URLのループバックIPを localhost に置き換えるため、
// ブラウザが送った Origin と実際の Host をポートも含めて照合する。
export function isMailRequest(request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type") || "")) return false;
  const protocol = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    ? new URL(request.url).protocol : "https:";
  return origin === protocol + "//" + host.toLowerCase();
}

export function settings(env = process.env) {
  const sender = env.ESTIMATE_GMAIL_USER?.trim();
  const token = env.ESTIMATE_MAIL_KEY;
  if (!validAddress(sender) || !/@gmail\.com$/i.test(sender) || !/^[0-9a-f]{64}$/.test(token || "")) return null;
  return { sender, token };
}

// 用途ごとに鍵を分ける。確認用の封筒はPDFそのものを含み、再生成による差を生じさせない。
function keyFor(token, purpose) {
  return createHmac("sha256", token).update("estimate-mail-v1/" + purpose).digest();
}
function seal(config, purpose, value) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(config.token, purpose), nonce);
  return Buffer.concat([nonce, cipher.update(JSON.stringify(value), "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64url");
}
function open(config, purpose, value) {
  if (!config || typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", keyFor(config.token, purpose), bytes.subarray(0, 12));
    cipher.setAuthTag(bytes.subarray(-16));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString("utf8"));
  } catch { return null; }
}
export function sessionCookie(config, userId, password) {
  return seal(config, "session", { userId, password, sender: config.sender, expires: Date.now() + SESSION_SECONDS * 1000 });
}
export function readSession(config, userId, cookie) {
  const session = open(config, "session", cookie);
  if (!session || !userId || session.userId !== userId || session.sender !== config.sender || session.expires <= Date.now()) return null;
  return session.password;
}

export async function deliveryHistory(db, userId, key) {
  if (!userId || typeof key !== "string" || !uuid.test(key)) return null;
  const { data, error } = await db.from("estimate_mail_history")
    .select(FIELDS).eq("owner_id", userId).eq("request_key", key)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (error || !data) return null;
  // 関数の実行上限を過ぎても完了記録がない場合は再送を抑止したまま照合を促す。
  return data.map(row => row.status === "sending" && Date.parse(row.created_at) + 120000 < Date.now()
    ? { ...row, status: "unknown" } : row);
}

async function loadSource(db, userId, id) {
  const { data: estimate, error } = await db.from("estimates").select("*")
    .eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw new Error("lookup");
  if (!estimate) return null;
  const inquiry = await getInquiryForEstimate(db, userId, estimate);
  if (!inquiry) return null;
  return { estimate, inquiry };
}

function messageFields(input) {
  if (typeof input.subject !== "string" || typeof input.body !== "string") return null;
  const subject = input.subject.trim();
  const body = input.body.replace(/\r\n/g, "\n").trim();
  if (!subject || !body || subject.length > 120 || body.length > 3000 ||
      /[\p{Cc}\u2028\u2029]/u.test(input.subject) || /\p{Cc}/u.test(body.replace(/[\n\t]/g, ""))) return null;
  return { subject, body };
}
function validInput(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const names = { preview: "action,body,subject", send: "action,confirmed,previewId",
    connect: "action,password", disconnect: "action" };
  return Object.hasOwn(names, input.action) && typeof input.action === "string" &&
    Object.keys(input).sort().join(",") === names[input.action];
}

export async function handleMail({ db, userId, id, config, cookie, input, render, verify, transmit, now = Date.now }) {
  if (!userId) return problem(401, "ログインし直してください。");
  if (typeof id !== "string" || !uuid.test(id)) return missing();
  if (!validInput(input)) return problem(400, "リクエストを確認してください。");
  if (input.action === "disconnect") return { code: 200, data: { connected: false }, cookie: "" };
  const source = await loadSource(db, userId, id);
  if (!source) return missing();
  if (!config) return problem(503, "送信元の設定が必要です。");
  const { estimate, inquiry } = source;
  const recipient = inquiry.email;
  if (!validAddress(recipient)) return problem(422, "相談時の宛先を確認してください。");
  if (input.action === "connect") {
    const password = typeof input.password === "string" ? input.password.replace(/ /g, "") : "";
    if (!/^[a-zA-Z0-9]{16}$/.test(password)) return problem(400, "Gmailのアプリパスワードを入力してください。");
    try {
      await verify(config.sender, password);
    } catch {
      return problem(422, "Gmailに接続できません。アプリパスワードと送信元をご確認ください。");
    }
    return { code: 200, data: { connected: true }, cookie: sessionCookie(config, userId, password) };
  }
  const password = readSession(config, userId, cookie);
  if (!password) return problem(409, "Gmailの接続を設定し直してください。");
  if (!estimate.estimate_no || !(estimate.total_with_tax > 0)) return problem(422, "見積番号と金額を確認してください。");
  const history = await deliveryHistory(db, userId, inquiry.request_key);
  if (!history) return offline();
  if (history.some(h => ["sending", "unknown"].includes(h.status))) return problem(409, "送信中または結果不明の履歴があります。再送は停止しています。");
  const lines = await db.from("estimate_materials").select(MATERIALS)
    .eq("user_id", userId).eq("estimate_id", id).order("sort_order").order("id");
  if (lines.error || !lines.data) return offline();
  const materials = lines.data;
  const snapshot = {
    request_key: inquiry.request_key, recipient, sender: config.sender,
    estimate_id: id, estimate_no: estimate.estimate_no, total_with_tax: estimate.total_with_tax,
    estimate_updated_at: estimate.updated_at, materials, previous_id: history[0]?.id ?? null,
  };
  const filename = "見積書_" + estimate.estimate_no.replace(/[^a-zA-Z0-9_-]/g, "_") + ".pdf";
  if (input.action === "preview") {
    const message = messageFields(input);
    if (!message) return problem(422, "件名は1行120文字以内、本文は3,000文字以内で入力してください。");
    const pdf = await render(estimate, materials);
    if (!Buffer.isBuffer(pdf) || !pdf.subarray(0, 5).equals(Buffer.from("%PDF-")) || pdf.length > 1000000) {
      return problem(422, "PDFの生成に失敗したか、添付上限の1MBを超えています。");
    }
    const pdfBase64 = pdf.toString("base64");
    const previewId = seal(config, "preview", {
      userId, expires: now() + PREVIEW_MS, snapshot, message, pdfBase64, key: randomUUID(),
    });
    if (previewId.length > 2000000) return problem(422, "見積書の明細が多すぎます。");
    return { code: 200, data: { previewId, pdfBase64, filename, ...message, recipient, sender: config.sender,
      ...(history.some(h => h.status === "accepted") ? { resend: true } : {}),
      amount: estimate.total_with_tax, estimateNo: estimate.estimate_no } };
  }
  if (input.confirmed !== true) return problem(400, "送信前に見積書と宛先をご確認ください。");
  const ticket = open(config, "preview", input.previewId);
  if (!ticket || ticket.userId !== userId || ticket.expires <= now() ||
      JSON.stringify(ticket.snapshot) !== JSON.stringify(snapshot)) return stale();
  const pdf = Buffer.from(ticket.pdfBase64, "base64");
  const record = { ...snapshot, ...ticket.message, id: ticket.key, pdf_sha256: hash(pdf) };
  const claim = await db.rpc("claim_estimate_mail", { p_token: config.token, p_mail: record });
  if (claim.error?.code === "P0002") return missing();
  if (["23505", "40001"].includes(claim.error?.code)) return stale();
  if (claim.error || claim.data !== record.id) return offline();

  let status = "unknown";
  try {
    const info = await transmit({ sender: config.sender, recipient, password, filename, pdf, ...ticket.message, id: record.id });
    if (info?.accepted?.length === 1 && info.accepted[0].toLowerCase() === recipient.toLowerCase()) status = "accepted";
  } catch (err) {
    // DATA後の切断などでは、相手が受け取った可能性を残して自動再送しない。
    if (err?.responseCode >= 400 || ["EAUTH", "EENVELOPE", "EDNS"].includes(err?.code)) status = "failed";
  }
  try {
    const done = await db.rpc("finish_estimate_mail", { p_token: config.token, p_id: record.id, p_status: status });
    if (done.error || done.data !== record.id) status = "unknown";
  } catch { status = "unknown"; }
  const messages = {
    accepted: "Gmailが送信を受け付けました。お客様への到着や開封は未確認です。",
    failed: "Gmailで送信できませんでした。設定をご確認のうえ、内容を再確認してください。",
    unknown: "送信結果の確認が必要です。再送せず、Gmailの送信済みフォルダをご確認ください。",
  };
  return { code: 200, data: { status, message: messages[status] } };
}
