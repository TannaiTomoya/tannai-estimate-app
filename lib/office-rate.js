// This endpoint can only change the one public steel rate. No estimate ID,
// material list or draft data is accepted, including on a reset to defaults.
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

function valid(value) {
  return value && Object.keys(value).length === 2 &&
    (value.price === null || (Number.isInteger(value.price) && value.price >= 1 && value.price <= 10000)) &&
    typeof value.revision === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.revision);
}

export async function officeRateRequest(req, authenticate) {
  if (!sameOrigin(req)) return reply(403);
  if (!["GET", "PATCH"].includes(req.method)) return reply(405);
  try {
    const auth = await authenticate();
    if (!auth) return reply(401);
    const table = auth.supabase.from("head_public_rate");
    const fields = "price,revision";
    let query;
    if (req.method === "PATCH") {
      if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type"))) return reply(415);
      if (Number(req.headers.get("content-length")) > 256) return reply(413);
      const raw = await req.text();
      if (raw.length > 256) return reply(413);
      let input;
      try { input = JSON.parse(raw); } catch { return reply(400); }
      if (!valid(input)) return reply(400);
      query = table.update({ price: input.price }).eq("id", true)
        .eq("revision", input.revision).select(fields);
    } else {
      query = table.select(fields).eq("id", true);
    }
    const { data, error } = await query;
    if (error || !Array.isArray(data)) return reply(503);
    if (!data.length && req.method === "PATCH") return reply(409);
    if (data.length !== 1 || !valid(data[0])) return reply(503);
    return reply(200, data[0]);
  } catch {
    return reply(503);
  }
}
