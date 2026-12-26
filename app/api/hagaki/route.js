import { randomUUID, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { hagakiClient, hagakiDbFailure, hagakiFailure, hagakiJson } from "@/lib/hagaki-server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4_000_000;
const TOKEN = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Only the original queryless route defaults to the existing company table.
function workspaceOf(request) {
  const params = new URL(request.url).searchParams;
  if (params.size === 0) return "business";
  const workspace = params.get("workspace");
  if (params.size !== 1 || (workspace !== "business" && workspace !== "personal")) return null;
  return workspace;
}

// Apply the same boundary to reads and writes. Older company drafts have no markers.
function matchesWorkspace(data, workspace) {
  if (!isObject(data)) return false;
  if (workspace === "business") {
    return (data.workspace === undefined || data.workspace === "business") &&
      (data.business === undefined || data.business === true);
  }
  return data.workspace === "personal" && data.business === false &&
    (data.excluded === undefined || (Array.isArray(data.excluded) && data.excluded.length === 0)) &&
    Array.isArray(data.book) && data.book.every((row) =>
      isObject(row) && !Object.hasOwn(row, "syncKey") && row.source !== "Supabase・見積もり");
}

function sameOrigin(request, allowMissingOrigin = false) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  if (origin === null) return allowMissingOrigin;

  // Next can build its URL with the internal host. Use the HTTP authority
  // for the public host, and trust forwarded headers only on Vercel.
  const url = new URL(request.url);
  const vercel = process.env.VERCEL === "1";
  const host = (vercel && request.headers.get("x-forwarded-host")) ||
    request.headers.get("host") || url.host;
  const protocol = vercel ? "https:" : url.protocol;
  return origin === protocol + "//" + host.toLowerCase();
}

function validRow(row) {
  if (!isObject(row) || typeof row.addr !== "string") return false;
  return Object.entries(row).every(([key, value]) => {
    if (key === "reviewed") return typeof value === "boolean";
    const max = key === "note" ? 4000 : key === "source" ? 500 : key === "syncKey" ? 1024 : 256;
    return typeof value === "string" && value.length <= max;
  });
}

function validPayload(body, workspace) {
  if (!isObject(body) || Object.hasOwn(body, "workspace") || Object.hasOwn(body, "business")) return false;
  const { revision, data } = body;
  if (revision !== null && (typeof revision !== "string" || !UUID.test(revision))) return false;
  if (!matchesWorkspace(data, workspace) || data.format !== "HagakiBiyori-1") return false;
  const { book, cards } = data;
  if (!Array.isArray(book) || !book.length || book.length > 3000 || !book.every(validRow)) return false;
  if (!Array.isArray(cards) || !cards.length || cards.length > 60) return false;
  return cards.every((card) => isObject(card) && [card.photo, card.topImage].every((image) => (
    !image || (typeof image === "string" && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(image))
  )));
}

// Count actual bytes even if Content-Length is missing or inaccurate.
async function readObject(request, maxBytes) {
  if (Number(request.headers.get("content-length")) > maxBytes) return { status: 413 };
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { status: 415 };
  if (!request.body) return { status: 400 };
  const reader = request.body.getReader();
  try {
    let size = 0;
    const bytes = new Uint8Array(maxBytes);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxBytes) {
        reader.cancel().catch(() => {});
        return { status: 413 };
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    const body = JSON.parse(text);
    return isObject(body) ? { body } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

const derive = promisify(scrypt);
function validPassword(value) {
  return typeof value === "string" && value.length >= 12 && value.length <= 128 &&
    value.trim().length > 0 && !value.includes("\0") && value.isWellFormed();
}

// Only the derived proof is sent to the database. Bind it to the verified
// account and this application, never to an identifier supplied by the caller.
async function passwordProof(password, userId) {
  const key = await derive(password, "hagaki:personal:v1:" + userId, 32, {
    N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024,
  });
  return key.toString("hex");
}

function personalToken(request) {
  const value = request.headers.get("x-hagaki-token");
  return value && TOKEN.test(value) ? value : null;
}

// The database checks the session in the same transaction as each read or
// update. Never fall back to direct table access or return raw RPC responses.
async function personalResult(auth, args) {
  const result = await auth.supabase.rpc("hagaki_personal_access", args);
  if (result.error) return hagakiDbFailure(result);
  const row = result.data;
  if (!isObject(row)) return hagakiFailure(500);
  if (row.status !== 200) {
    return hagakiFailure([400, 401, 403, 409, 423, 429].includes(row.status) ? row.status : 500);
  }
  switch (args.p_action) {
    case "status":
      if (typeof row.setupRequired === "boolean") return hagakiJson({ setupRequired: row.setupRequired });
      break;
    case "setup":
    case "unlock":
    case "change":
      if (typeof row.token === "string" && TOKEN.test(row.token)) return hagakiJson({ token: row.token });
      break;
    case "lock":
    case "keepalive":
      if (row.ok === true) return hagakiJson({ ok: true });
      break;
    case "read":
      if ((row.revision === null && row.data === null) ||
          (row.revision !== null && validPayload(row, "personal"))) {
        return hagakiJson({ revision: row.revision, data: row.data });
      }
      break;
    case "save":
      if (typeof row.revision === "string" && UUID.test(row.revision)) return hagakiJson({ revision: row.revision });
  }
  return hagakiFailure(500);
}

const actionFields = new Map([
  ["status", []], ["setup", ["code", "password"]], ["unlock", ["password"]],
  ["change", ["password", "newPassword"]], ["lock", []], ["keepalive", []],
]);

export async function POST(request) {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  if (!sameOrigin(request)) return hagakiFailure(403);
  if (workspaceOf(request) !== "personal") return hagakiFailure(400);
  const { body, status } = await readObject(request, 4096);
  if (status) return hagakiFailure(status);
  const { action, code, password, newPassword } = body;
  const fields = actionFields.get(action);
  if (!fields || Object.keys(body).length !== fields.length + 1 ||
      !fields.every((key) => Object.hasOwn(body, key))) return hagakiFailure(400);
  const args = { p_action: action };
  if (["lock", "keepalive", "change"].includes(action)) {
    args.p_token = personalToken(request);
    if (!args.p_token) return hagakiFailure(423);
  }
  if ((fields.includes("password") && !validPassword(password)) ||
      (action === "change" && !validPassword(newPassword))) return hagakiFailure(400);
  try {
    if (action === "setup") {
      if (typeof code !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(code)) return hagakiFailure(400);
      args.p_code = code;
      args.p_next = await passwordProof(password, auth.user.id);
    } else if (action === "unlock" || action === "change") {
      args.p_proof = await passwordProof(password, auth.user.id);
      if (action === "change") args.p_next = await passwordProof(newPassword, auth.user.id);
    }
    return await personalResult(auth, args);
  } catch {
    return hagakiFailure(500);
  }
}

export async function GET(request) {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  const workspace = workspaceOf(request);
  if (!workspace) return hagakiFailure(400);
  try {
    if (workspace === "personal") {
      if (!sameOrigin(request, true)) return hagakiFailure(403);
      const token = personalToken(request);
      if (!token) return hagakiFailure(423);
      return await personalResult(auth, { p_action: "read", p_token: token });
    }
    const result = await auth.supabase.from("hagaki_workspaces")
      .select("revision,data").eq("owner_id", auth.user.id).maybeSingle();
    if (result.error) return hagakiDbFailure(result);
    const row = result.data;
    if (row && !matchesWorkspace(row.data, workspace)) return hagakiFailure(500);
    return hagakiJson({ revision: row?.revision ?? null, data: row?.data ?? null });
  } catch {
    return hagakiFailure(500);
  }
}

export async function PUT(request) {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  if (!sameOrigin(request)) return hagakiFailure(403);
  const workspace = workspaceOf(request);
  if (!workspace) return hagakiFailure(400);
  const token = personalToken(request);
  if (workspace === "personal" && !token) return hagakiFailure(423);
  const { body, status } = await readObject(request, MAX_BYTES);
  if (status) return hagakiFailure(status);
  if (!validPayload(body, workspace)) return hagakiFailure(400);

  try {
    if (workspace === "personal") {
      return await personalResult(auth, {
        p_action: "save", p_token: token, p_revision: body.revision, p_data: body.data,
      });
    }
    const table = auth.supabase.from("hagaki_workspaces");
    const owner = auth.user.id;
    const revision = randomUUID();
    const fields = { data: body.data, revision, updated_at: new Date().toISOString() };
    // One conditional write keeps two tabs from silently overwriting each other.
    const query = body.revision === null
      ? table.insert({ owner_id: owner, ...fields })
      : table.update(fields).eq("owner_id", owner).eq("revision", body.revision);
    const result = await query.select("revision").maybeSingle();
    if (result.error?.code === "23505") return hagakiFailure(409);
    if (result.error) return hagakiDbFailure(result);
    if (!result.data) return hagakiFailure(409);
    return hagakiJson({ revision: result.data.revision });
  } catch {
    return hagakiFailure(500);
  }
}
