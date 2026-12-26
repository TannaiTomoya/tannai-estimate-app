import { loadTemplate, loadModule, modelHeaders, publicDefaults, readPublicRate, withPrice } from "@/lib/head-public";

export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const [html, {version}, {price}] = await Promise.all([loadTemplate(), loadModule(), readPublicRate()]);
    return Response.json({ version, defaults: publicDefaults(withPrice(html, price)) }, { headers: modelHeaders });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 503, headers: modelHeaders });
  }
}
