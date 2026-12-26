import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { costKeys, rateColumns, validCost, validRate } from "./head-costs.js";

// Only the defaults of the public sample may cross origins. Do not use the
// request's session, estimate tables, personal settings or office drafts.
const keys = ["wingThickness", "cutterThickness", "quantity", ...costKeys];
export function publicDefaults(html) {
  const defaults = {};
  for (const [tag] of html.matchAll(/<input\b[^>]*>/gi)) {
    const id = /\sid=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!keys.includes(id)) continue;
    const raw = /\svalue=["']([0-9]+(?:\.[0-9]+)?)["']/i.exec(tag)?.[1];
    if (id in defaults || !raw || !Number.isFinite(+raw)) throw Error("Invalid public default " + id);
    defaults[id] = Number(raw);
  }
  if (keys.some(k => !(k in defaults)) || costKeys.some(k => !validCost(k, defaults[k])) || defaults.quantity !== 1) {
    throw Error("Invalid public sample");
  }
  return defaults;
}
export function withRates(html, rate) {
  if (!rate) return html;
  const base = publicDefaults(html);
  const output = html.replace(/<input\b[^>]*>/gi, tag => {
    const id = /\sid=["']([^"']+)["']/i.exec(tag)?.[1];
    if (!costKeys.includes(id) || rate[id] === null) return tag;
    if (!validCost(id, rate[id])) throw Error("Invalid public cost " + id);
    return tag.replace(/(\svalue=["'])[0-9.]+(["'])/i, (_, prefix, suffix) => prefix + rate[id] + suffix);
  });
  const result = publicDefaults(output);
  if (costKeys.some(k => result[k] !== (rate[k] ?? base[k]))) throw Error("Invalid public costs");
  return output;
}

export async function readPublicRate() {
  const endpoint = new URL("/rest/v1/head_public_rate", process.env.NEXT_PUBLIC_SUPABASE_URL);
  endpoint.search = "select=" + rateColumns + "&id=eq.true";
  const apikey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!apikey) throw Error("Missing public API configuration");
  const response = await fetch(endpoint, {
    headers: { apikey }, cache: "no-store", redirect: "error", credentials: "omit",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw Error("Public rate unavailable");
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length !== 1) throw Error("Missing rate");
  if (!validRate(rows[0])) throw Error("Invalid public costs");
  return rows[0];
}

// Build a browser module from the public calculator and geometry only. Fail
// the build if the boundary moves. Never interpolate DB values into JS.
export function publicModule(source) {
  const boundary = "/* SVG preview in model units.";
  const end = source.indexOf(boundary);
  const model = source.slice(0, end).trimEnd();
  if (end < 1 || source.lastIndexOf(boundary) !== end ||
    !["globalThis.priceHeadEstimate", "globalThis.HeadBOM", "globalThis.drawHeadEstimate"].every(s => model.includes(s)) ||
    /\b(?:localStorage|sessionStorage|document|window|fetch|XMLHttpRequest|indexedDB)\b/.test(model)) {
    throw Error("Check the public CAD model boundary");
  }
  const body = `const engine = {};
(function(globalThis) {
${model}
})(engine);
export function calculate(defaults, dimensions) {
  const input = engine.HeadBOM.normalized({...defaults, ...dimensions});
  return {input, quote:engine.priceHeadEstimate(input), model:engine.drawHeadEstimate(input),
    key:engine.HeadBOM.cadKey(input)};
}
`;
  const version = createHash("sha256").update(body).digest("hex");
  return { version, code: "export const version = " + JSON.stringify(version) + ";\n" + body };
}

const directory = path.join(process.cwd(), "public", "estimate");
export const loadTemplate = () => readFile(path.join(directory, "head.html"), "utf8");
export const loadModule = async () => publicModule(await readFile(path.join(directory, "head.js"), "utf8"));
export const modelHeaders = {
  "Access-Control-Allow-Origin": "https://tannai.works",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "no-store, max-age=0",
};
