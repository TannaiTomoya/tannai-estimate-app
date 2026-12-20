import { hagakiClient, hagakiDbFailure, hagakiFailure, hagakiJson } from "@/lib/hagaki-server";

export const dynamic = "force-dynamic";
const PAGE_SIZE = 500;

export async function GET() {
  const auth = await hagakiClient();
  if (!auth) return hagakiFailure(401);

  try {
    const rows = [];
    let total;
    do {
      const result = await auth.supabase.from("estimates")
        .select("customer_name", rows.length === 0 ? { count: "exact" } : {})
        .eq("user_id", auth.user.id)
        .order("id", { ascending: true })
        .range(rows.length, rows.length + PAGE_SIZE - 1);
      if (result.error) return hagakiDbFailure(result);
      if (!rows.length) total = result.count;
      if (!result.data?.length) break;
      for (const { customer_name } of result.data) {
        if (typeof customer_name !== "string") return hagakiFailure(500);
        rows.push({ customer_name });
      }
      if (total == null && result.data.length < PAGE_SIZE) break;
    } while (total == null || rows.length < total);
    return hagakiJson({ rows });
  } catch {
    return hagakiFailure(500);
  }
}
