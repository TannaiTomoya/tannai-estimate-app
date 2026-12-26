import "server-only";
import { redirect, notFound } from "next/navigation";
import { isAuthSkipEnabled } from "@/lib/auth-skip";
import { createClient } from "@/utils/supabase/server";
import { readCase } from "@/lib/repair-cases";

export async function requireOperator() {
  if (isAuthSkipEnabled()) notFound();
  const db = await createClient();
  const {data:{user},error} = await db.auth.getUser();
  if (error || !user) redirect("/login");
  return { db, uid: user.id };
}

export async function loadCase(id) {
  const { db, uid } = await requireOperator();
  const c = await readCase(db,uid,id);
  if (!c) notFound();
  return {db,uid,c};
}
