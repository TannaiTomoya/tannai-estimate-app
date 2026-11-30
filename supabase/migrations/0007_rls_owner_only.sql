-- 認可正本 docs/authorization.md に合わせ、所有者以外は行を見られない／消せないようにする
-- 旧ポリシーは using (true) のため、認証済みなら他人の行も DELETE できてしまっていた
-- 冪等: 何度流しても同じ状態になる

-- estimates
drop policy if exists "estimates_authenticated_all" on public.estimates;
drop policy if exists "estimates_select_own" on public.estimates;
drop policy if exists "estimates_insert_own" on public.estimates;
drop policy if exists "estimates_update_own" on public.estimates;
drop policy if exists "estimates_delete_own" on public.estimates;

create policy "estimates_select_own"
  on public.estimates for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "estimates_insert_own"
  on public.estimates for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "estimates_update_own"
  on public.estimates for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "estimates_delete_own"
  on public.estimates for delete to authenticated
  using ((select auth.uid()) = user_id);

-- estimate_materials
drop policy if exists "estimate_materials_authenticated_all" on public.estimate_materials;
drop policy if exists "estimate_materials_select_own" on public.estimate_materials;
drop policy if exists "estimate_materials_insert_own" on public.estimate_materials;
drop policy if exists "estimate_materials_update_own" on public.estimate_materials;
drop policy if exists "estimate_materials_delete_own" on public.estimate_materials;

create policy "estimate_materials_select_own"
  on public.estimate_materials for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "estimate_materials_insert_own"
  on public.estimate_materials for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "estimate_materials_update_own"
  on public.estimate_materials for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "estimate_materials_delete_own"
  on public.estimate_materials for delete to authenticated
  using ((select auth.uid()) = user_id);

-- estimate_results
drop policy if exists "estimate_results_authenticated_all" on public.estimate_results;
drop policy if exists "estimate_results_select_own" on public.estimate_results;
drop policy if exists "estimate_results_insert_own" on public.estimate_results;
drop policy if exists "estimate_results_update_own" on public.estimate_results;
drop policy if exists "estimate_results_delete_own" on public.estimate_results;

create policy "estimate_results_select_own"
  on public.estimate_results for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "estimate_results_insert_own"
  on public.estimate_results for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "estimate_results_update_own"
  on public.estimate_results for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "estimate_results_delete_own"
  on public.estimate_results for delete to authenticated
  using ((select auth.uid()) = user_id);
