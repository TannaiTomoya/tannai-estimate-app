import { loadModule, modelHeaders } from "@/lib/head-public";

// The browser caches modules by URL. The consumer adds the model digest and
// verifies it before switching, including across rolling releases.
export const dynamic = "force-static";
export async function GET() {
  const { code } = await loadModule();
  return new Response(code, {
    headers: { ...modelHeaders, "Content-Type": "text/javascript; charset=utf-8" },
  });
}
