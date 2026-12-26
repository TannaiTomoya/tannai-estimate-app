"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { openCase, caseStep } from "@/lib/repair-cases";
import { requireOperator } from "./server";

function finish(result) {
  if (result.error) return result;
  revalidatePath("/estimates", "layout");
  redirect("/estimates/repairs/"+result.id);
}

export async function register(token,previous,form) {
  const {db,uid} = await requireOperator();
  return finish(await openCase(db,uid,token,form));
}

export async function logStep(id,version,previous,form) {
  const {db,uid} = await requireOperator();
  return finish(await caseStep(db,uid,id,version,form));
}
