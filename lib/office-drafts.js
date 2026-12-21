import { randomUUID } from "node:crypto";

const MAX_BYTES = 3_700_000;
const META = "id,kind,title,revision,updated_at,source_id,geometry,deleted_at";
const TABLE = "office_cad_drafts";
const PAGE = 100;
const KINDS = new Set(["head", "cad", "estimate"]);
const uuid = value => typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (v, max) => typeof v === "string" && v.length <= max;
const array = (v, max) => Array.isArray(v) && v.length <= max;
const scalar = value => value === null || ["string", "number", "boolean"].includes(typeof value);
const safeObject = v => record(v) && Object.values(v).every(scalar);
const header = {
  "Cache-Control": "private, no-store, max-age=0",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};
const json = (data, status = 200) => Response.json(data, { status, headers: header });
const failure = status => json({ error: status }, status);

function sameOrigin(request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (site && site !== "same-origin" && site !== "none") return false;
  if (!origin) return request.method === "GET";
  // Next's URL may point to an internal hostname. Only Vercel supplies trusted forwarding headers.
  const url = new URL(request.url);
  const vercel = process.env.VERCEL === "1";
  const host = (vercel && request.headers.get("x-forwarded-host")) ||
    request.headers.get("host") || url.host;
  return origin === (vercel ? "https:" : url.protocol) + "//" + host.toLowerCase();
}

// Reject non-JSON numbers, null bytes not representable in jsonb, and excess
// nesting before passing a client-supplied document to the REST serializer.
function bounded(value, depth = 0) {
  if (depth > 10) return false;
  if (typeof value === "string") return !value.includes("\0");
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 80000 && value.every(v => bounded(v, depth+1));
  if (!record(value)) return true;
  const keys = Object.keys(value);
  return keys.length <= 100 && keys.every(k =>
    k.length <= 128 && !k.includes("\0") && !["__proto__", "prototype", "constructor"].includes(k)
    && bounded(value[k], depth+1));
}

const headFields = [
  "diameter", "length", "wingThickness", "cutterThickness", "quantity", "price",
  "markup", "workers", "days", "labor", "misc", "shaftThickness",
];
function headRow(row) {
  if (!array(row, 8) || !Number.isInteger(row[0]) || row[0] < 0 || row[0] > 26) return false;
  if (row[0] < 7 ? ![1, 7].includes(row.length)
    : row.length !== 8 || !["buy", "kg", "pipe", "plate"].includes(row[7])) return false;
  return row.every(value => value === null || Number.isFinite(value) || text(value, 32));
}
function headDraft(data) {
  // Blank strings preserve missing dimensions and incomplete material rows.
  return data.format === "tannai-head-estimate" && data.version === 1 &&
    record(data.values) && headFields.every(key => text(data.values[key], 128) &&
      (data.values[key] === "" || Number.isFinite(Number(data.values[key])))) &&
    array(data.edits, 27) && data.edits.every(headRow) &&
    array(data.removed, 27) && data.removed.every(pair => Array.isArray(pair) && pair.length === 2 &&
      Number.isInteger(pair[0]) && pair[0] >= 0 && pair[0] < 27 &&
      (pair[1] === null ? pair[0] < 7 : headRow(pair[1]) && pair[1][0] === pair[0])) &&
    Buffer.byteLength(JSON.stringify(data)) <= 131072;
}

function estimateDraft(data) {
  const form = data.form;
  return data.format === "office-estimate-1" && record(form) && form.id === null &&
    typeof form.title === "string" && array(form.materials, 500) && form.materials.every(safeObject) &&
    Object.entries(form).every(([k,v]) => k === "materials" || scalar(v)) &&
    Buffer.byteLength(JSON.stringify(data)) < 300000;
}

function cadDraft({ project: p, steps }) {
  if (!record(p) || p.version !== 1 || !text(p.commands, 5000) || !p.commands.trim() ||
    !text(p.title, 80) || !p.title.trim() || !text(p.material, 50) || !p.material.trim() ||
    !text(p.rule, 1200) || !text(p.reason, 1200) || typeof p.checked !== "boolean" ||
    !Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 9999 ||
    (p.unitPrice !== null && (!Number.isInteger(p.unitPrice) || p.unitPrice < 0 || p.unitPrice > 99999999)) ||
    !array(steps, 200) || !steps.every(s => record(s) && text(s.op, 20) && text(s.commands, 5000))) return false;
  const source = p.sourceDoc;
  if (source == null) return true;
  if (!record(source) || !array(source.entities, 80000) ||
      !source.entities.every(e => safeObject(e) && ["line","arc","circle","text"].includes(e.type))) return false;
  if (!source.image) return source.entities.length > 0;
  const url = source.image.url;
  return safeObject(source.image) && typeof url === "string" &&
    /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(url);
}

function validBody(body) {
  if (!record(body) || !bounded(body)) return false;
  const { id, kind, title, revision, data, source_id: source, geometry } = body;
  if (!uuid(id) || !KINDS.has(kind) || !text(title, 100) || !title.trim() || /\p{Cc}/u.test(title) ||
      (revision !== null && !uuid(revision)) || !record(data)) return false;
  if (kind === "cad") {
    return (source == null || uuid(source)) && (geometry == null ||
      (text(geometry, 160) && /^\d+(?:\.\d+)?(?:,\d+(?:\.\d+)?)+$/.test(geometry))) && cadDraft(data);
  }
  return source == null && geometry == null && (kind === "head" ? headDraft(data) : estimateDraft(data));
}

async function payload(request, validate) {
  if (Number(request.headers.get("content-length")) > MAX_BYTES) return { status: 413 };
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return { status: 415 };
  if (!request.body) return { status: 400 };
  const reader = request.body.getReader();
  try {
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        reader.cancel().catch(() => {});
        return { status: 413 };
      }
      chunks.push(value);
    }
    const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
    return validate(body) ? { body } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

function dbError(result) {
  if (result.status === 401) return failure(401);
  switch (result.error.code) {
    case "42501": return failure(403);
    case "23503": return failure(404);
    case "23505": return failure(409);
    case "23514": case "22P05": return failure(400);
    default: return failure(500);
  }
}

// A drawing can still be edited when its estimate is in the trash.
// Only fetch IDs for this page, including when several drawings share a source.
async function markSources(items, { supabase, user }) {
  const linked = items.filter(item => item.kind === "cad" && item.source_id);
  if (!linked.length) return;
  const ids = [...new Set(linked.map(item => item.source_id))];
  const result = await supabase.from(TABLE).select("id").eq("owner_id", user.id)
    .eq("kind", "head").in("id", ids).not("deleted_at", "is", null);
  if (result.error) return dbError(result);
  const deleted = new Set(result.data.map(row => row.id));
  for (const item of linked) item.source_deleted = deleted.has(item.source_id);
}

async function read(request, auth) {
  const { supabase, user } = auth;
  const query = new URL(request.url).searchParams;
  const id = query.get("id"), kind = query.get("kind"), source = query.get("source_id");
  const offset = query.get("offset") ?? "0", trash = query.get("trash") ?? "0";
  if ((id !== null && !uuid(id)) || (source !== null && !uuid(source)) ||
    (kind !== null && !KINDS.has(kind)) || !/^\d{1,9}$/.test(offset) ||
    !["0", "1"].includes(trash) || (trash === "1" && source) ||
    (id && source) || (source && kind && kind !== "cad")) return failure(400);
  if (id && trash === "1") return failure(404);
  let q = supabase.from(TABLE).select(id ? META + ",data" : META).eq("owner_id", user.id);
  q = trash === "1" ? q.not("deleted_at", "is", null) : q.is("deleted_at", null);
  if (kind) q = q.eq("kind", kind);
  if (id) {
    const result = await q.eq("id", id).maybeSingle();
    if (result.error) return dbError(result);
    if (!result.data) return failure(404);
    const error = await markSources([result.data], auth);
    return error || json({ item: result.data });
  }
  if (source) q = q.eq("source_id", source);
  const start = Number(offset);
  const result = await q.order("updated_at", { ascending: false }).order("id").range(start, start + PAGE);
  if (result.error) return dbError(result);
  const items = result.data.slice(0, PAGE);
  if (trash === "0") {
    const error = await markSources(items, auth);
    if (error) return error;
  }
  return json({ items, next: result.data.length > PAGE ? start + PAGE : null });
}

async function saved(q) {
  const result = await q.select(META).maybeSingle();
  if (result.error) return dbError(result);
  return result.data ? json({ item: result.data }) : failure(409);
}

async function write(request, { supabase, user }) {
  const { body, status } = await payload(request, validBody);
  if (status) return failure(status);
  const { id, kind, title, source_id = null, geometry = null, revision, data } = body;
  const table = supabase.from(TABLE);
  const changes = {
    title: title.trim(), source_id, geometry, data, revision: randomUUID(), updated_at: new Date().toISOString(),
  };
  // A single conditional statement handles both stale revisions and missing rows.
  const q = revision === null
    ? table.insert({ owner_id: user.id, id, kind, ...changes })
    : table.update(changes).eq("owner_id", user.id).eq("id", id).eq("kind", kind)
      .eq("revision", revision).is("deleted_at", null);
  return saved(q);
}

async function move(request, { supabase, user }) {
  const restore = request.method === "PATCH";
  const { body, status } = await payload(request, value => record(value) &&
    uuid(value.id) && uuid(value.revision) &&
    (restore ? value.action === "restore" : value.action === undefined) &&
    Object.keys(value).length === (restore ? 3 : 2));
  if (status) return failure(status);
  const now = new Date().toISOString();
  // Rotate even on restore so an editor from before deletion can never write over it.
  const q = supabase.from(TABLE).update({
    deleted_at: restore ? null : now, updated_at: now, revision: randomUUID(),
  }).eq("owner_id", user.id).eq("id", body.id).eq("revision", body.revision);
  return saved(restore ? q.not("deleted_at", "is", null) : q.is("deleted_at", null));
}

export async function officeDraftRequest(request, authenticate) {
  try {
    const auth = await authenticate();
    if (!auth) return failure(401);
    if (!sameOrigin(request)) return failure(403);
    if (request.method === "GET") return await read(request, auth);
    if (request.method === "PUT") return await write(request, auth);
    if (request.method === "DELETE" || request.method === "PATCH") return await move(request, auth);
    return failure(405);
  } catch {
    return failure(500);
  }
}
