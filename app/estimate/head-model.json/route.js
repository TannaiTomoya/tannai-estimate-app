import { loadTemplate, loadModule, modelHeaders, publicDefaults, readPublicRate, withRates } from "@/lib/head-public";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const [html, {version}, rate] = await Promise.all([loadTemplate(), loadModule(), readPublicRate()]);
    return Response.json({ version, defaults: publicDefaults(withRates(html, rate)) }, { headers: modelHeaders });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: modelHeaders });
  }
}
