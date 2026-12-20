import { randomUUID } from "node:crypto";
import { hagakiClient, hagakiDbFailure, hagakiFailure, hagakiJson } from "@/lib/hagaki-server";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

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

function validPayload(body) {
  if (!isObject(body)) return false;
  const { revision, data } = body;
  if (revision !== null && (typeof revision !== "string" || !UUID.test(revision))) return false;
  if (!isObject(data) || data.format !== "HagakiBiyori-1") return false;
  const { book, cards } = data;
  if (!Array.isArray(book) || !book.length || book.length > 3000 || !book.every(validRow)) return false;
  if (!Array.isArray(cards) || !cards.length || cards.length > 60) return false;
  return cards.every((card) => isObject(card) && [card.photo, card.topImage].every((image) => (
    !image || (typeof image === "string" && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(image))
  )));
}

// Count actual bytes even if Content-Length is missing or inaccurate.
async function readPayload(request) {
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
    return validPayload(body) ? { body } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function GET() {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  try {
    const result = await auth.supabase.from("hagaki_workspaces")
      .select("revision,data").eq("owner_id", auth.user.id).maybeSingle();
    if (result.error) return hagakiDbFailure(result);
    const row = result.data;
    return hagakiJson({ revision: row?.revision ?? null, data: row?.data ?? null });
  } catch {
    return hagakiFailure(500);
  }
}

export async function PUT(request) {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);
  if (!sameOrigin(request)) return hagakiFailure(403);
  const { body, status } = await readPayload(request);
  if (status) return hagakiFailure(status);

  try {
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
