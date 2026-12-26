import { randomUUID } from "node:crypto";
import { hagakiClient, hagakiDbFailure, hagakiFailure, hagakiJson } from "@/lib/hagaki-server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4_000_000;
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

function tableFor(workspace) {
  return workspace === "personal" ? "hagaki_personal_workspaces" : "hagaki_workspaces";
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

function sameOrigin(request) {
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (!origin || (site && site !== "same-origin")) return false;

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
async function readPayload(request, workspace) {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return { status: 413 };
  const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { status: 415 };
  if (!request.body) return { status: 400 };
  const reader = request.body.getReader();
  try {
    let size = 0;
    const bytes = new Uint8Array(MAX_BYTES);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > MAX_BYTES) {
        reader.cancel().catch(() => {});
        return { status: 413 };
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size));
    const body = JSON.parse(text);
    return validPayload(body, workspace) ? { body } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request) {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  const workspace = workspaceOf(request);
  if (!workspace) return hagakiFailure(400);
  try {
    const result = await auth.supabase.from(tableFor(workspace))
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
  const { body, status } = await readPayload(request, workspace);
  if (status) return hagakiFailure(status);

  try {
    const table = auth.supabase.from(tableFor(workspace));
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
