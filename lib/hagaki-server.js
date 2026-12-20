import { INTERNAL_ADMIN_EMAIL } from "@/lib/admin-auth";
import { createClient } from "@/utils/supabase/server";

// Always verify the signed-in account with Supabase, including in development.
export async function hagakiClient() {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    const user = data?.user;
    if (
      error || !user?.id || user.is_anonymous || !user.email ||
      user.email.toLowerCase() !== INTERNAL_ADMIN_EMAIL.toLowerCase()
    ) return null;
    return { supabase, user };
  } catch {
    return null;
  }
}

export function hagakiJson(value, status = 200) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function hagakiFailure(status) {
  return hagakiJson({ error: status }, status);
}

export function hagakiDbFailure(result) {
  return hagakiFailure(result?.status === 401 ? 401 : 500);
}
