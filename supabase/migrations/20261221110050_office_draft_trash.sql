-- Reversible trash. No change to owner policies, issued estimates or CAD links.
-- Concurrent writes/transitions also compare the revision and rotate it.
alter table public.office_cad_drafts add column deleted_at timestamptz;
grant update (deleted_at) on public.office_cad_drafts to authenticated;
