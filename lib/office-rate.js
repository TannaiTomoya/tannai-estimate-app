import { rateColumns, validRate } from "./head-costs.js";

function reply(status, data = { error: status }) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "private, no-store, max-age=0",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  } });
}

function sameOrigin(req) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return req.method === "GET";
  const url = new URL(req.url);
  const vercel = process.env.VERCEL === "1";
  const host = (vercel && req.headers.get("x-forwarded-host")) || req.headers.get("host") || url.host;
  return origin === (vercel ? "https:" : url.protocol) + "//" + host.toLowerCase();
}

export async function officeRateRequest(req, authenticate) {
  if (!sameOrigin(req)) return reply(403);
  if (!["GET", "PATCH"].includes(req.method)) return reply(405);
  try {
    const auth = await authenticate();
    if (!auth) return reply(401);
    const table = auth.supabase.from("head_public_rate");
    const fields = rateColumns;
    let query;
    if (req.method === "PATCH") {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type"))) return reply(415);
      if (Number(req.headers.get("content-length")) > 256) return reply(413);
      const raw = await req.text();
      if (raw.length > 256) return reply(413);
      let input;
      try { input = JSON.parse(raw); } catch { return reply(400); }
      // A still-open price-only editor may update price, never the other five columns.
      if (!validRate(input, true)) return reply(400);
      const { revision, ...changes } = input;
      query = table.update(changes).eq("id", true)
        .eq("revision", revision).select(fields);
    } else {
      query = table.select(fields).eq("id", true);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return reply(503);
    if (!data.length && req.method === "PATCH") return reply(409);
    if (data.length !== 1 || !validRate(data[0])) return reply(503);
    return reply(200, data[0]);
  } catch {
    return reply(503);
  }
}
