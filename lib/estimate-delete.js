/**
 * 所有者の見積もりだけを削除する（docs/authorization.md）。
 * user_id を条件に含めるので、他人の ID なら 0 件（404 相当）になる。
 *
 * @param {object} supabase Supabase クライアント
 * @param {{ id: string, userId: string }} params
 */
export async function deleteOwnedEstimate(supabase, { id, userId }) {
  if (!userId) {
    return { ok: false, code: "unauthenticated" };
  }
  if (!id) {
    return { ok: false, code: "not_found" };
  }

  const { error, count } = await supabase
    .from("estimates")
    .delete({ count: "exact" })
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    return { ok: false, code: "db_error", error };
  }
  if (!count) {
    return { ok: false, code: "not_found" };
  }
  return { ok: true };
}
