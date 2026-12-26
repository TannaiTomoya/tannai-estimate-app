-- NULL means to use the current public sample default for that field.
-- Unconstrained NUMERIC keeps the original precision until these checks run.
-- INTEGER and NUMERIC(p,s) could silently round values before validation.
alter table public.head_public_rate
  add column markup numeric check (markup between 1 and 3 and markup = trunc(markup, 2)),
  add column workers numeric check (workers between 1 and 10 and workers = trunc(workers)),
  add column days numeric check (days between 0.1 and 30 and days = trunc(days, 1)),
  add column labor numeric check (labor between 0 and 1000000 and labor = trunc(labor)),
  add column misc numeric check (misc between 0 and 10000000 and misc = trunc(misc));

-- Reuse the existing one-row policy, admin check and revision trigger.
grant select (markup, workers, days, labor, misc) on public.head_public_rate to anon, authenticated;
grant update (markup, workers, days, labor, misc) on public.head_public_rate to authenticated;
