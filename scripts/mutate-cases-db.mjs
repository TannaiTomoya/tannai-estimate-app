// node scripts/mutate-cases-db.mjs > mutation-db.txt あるいは node scripts/mutate-cases-db.mjs <個別名>
// SQL・テストともに専用ディレクトリにコピー。各回1箇所だけ変え、必ず元のSQLから作る。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const migration = "supabase/migrations/20261226093055_repair_cases.sql";
const test = "lib/repair-cases-db.test.js";
const load = path => readFileSync(join(root, path), "utf8");
const hash = data => createHash("sha256").update(data).digest("hex");
const sql = load(migration), suite = load(test);
const variants = new Map();
function add(name, from, to, scope = "") {
  const start = scope ? sql.indexOf("create function kenki_private." + scope + "(") : 0;
  const end = scope ? sql.indexOf("end $$;", start) : sql.length;
  const section = sql.slice(start, end);
  assert(start >= 0 && end >= 0 && !variants.has(name), name);
  assert.equal(section.split(from).length, 2, "該当句が一意でない " + name);
  const changed = sql.slice(0, start) + section.replace(from, () => to) + sql.slice(end);
  assert.notEqual(sql, changed);
  variants.set(name, changed);
}
const grant = (name, privilege) => add(name, "notify pgrst,", "grant " + privilege + ";\nnotify pgrst,");
const open = "open_repair_case", save = "save_case_estimate", step = "record_case_step";
add("rls-off", "enable row level security", "disable row level security");
add("rls-owner", "owner_id = (select auth.uid()) and", "true and");
add("rls-linked", "estimate_id is null or exists", "true or exists");
add("rls-explicit-owner", " and e.user_id=(select auth.uid())", "");
grant("anon-read", "select on public.repair_cases to anon");
for (const op of ["insert", "update", "delete", "truncate"]) {
  grant("direct-" + op, op + " on public.repair_cases to authenticated");
}
grant("anon-write", "insert on public.repair_cases to anon");
grant("trigger-execute", "execute on function kenki_private.check_case_status() to authenticated");
for (const [name, rpc, args] of [["open",open,"uuid,jsonb"], ["save",save,"uuid,jsonb,jsonb,boolean"], ["step",step,"uuid,integer,text,jsonb"]]) {
  grant("anon-" + name, "execute on function public." + rpc + "(" + args + ") to anon");
  grant("private-anon-" + name, "execute on function kenki_private." + rpc + "(" + args + ") to anon");
  const wrapper = sql.split("\n").find(line => line.startsWith("create function public." + rpc + "("));
  const header = wrapper + "\nreturns uuid language sql security invoker";
  add("invoker-" + name, header, header.replace("security invoker","security definer"));
  add(name + "-auth", "if u is null then raise exception 'login'", "if false then raise exception 'login'", rpc);
  if (rpc !== open) {
    add(name + "-owner", "where id=p_case and owner_id=u", "where id=p_case", rpc);
    add(name + "-linked-owner", "perform 1 from public.estimates where id=c.estimate_id and user_id=u",
      "perform 1 from public.estimates where id=c.estimate_id", rpc);
  }
}
add("open-token", "p_token is null or ", "", open);
add("open-token-owner", "where owner_id=u and intake_token=p_token", "where intake_token=p_token", open);
add("open-overwrite", "on conflict(owner_id,intake_token) do nothing", "on conflict(owner_id,intake_token) do update set customer=excluded.customer", open);
add("open-fields", "p_data - array['channel'", "p_data - array['owner_id','channel'", open);
add("open-channel", "check (channel in ('phone','visit'))", "");
add("open-next", "not isfinite(t) or ", "", open);
add("open-reply", " or not isfinite((p_data->>'reply_by')::timestamptz)", "", open);
add("save-confirmed", "p_confirmed is not true or ", "", save);
for (const key of ["id", "user_id", "owner_id", "estimate_id", "request_key"]) {
  add("save-deny-" + key, "'" + key + "'", "'other_key'", save);
}
add("save-draft", "or coalesce(p_estimate->>'status','draft') <> 'draft'", "", save);
for (const key of ["labor_cost", "total_with_tax"]) {
  add("save-positive-" + key, "or coalesce((p_estimate->>'" + key + "')::int,0)<=0", "", save);
}
add("save-new-owner", "where id=k and user_id=u", "where id=k", save);
add("save-unique", "estimate_id uuid unique references", "estimate_id uuid references");
add("save-replay", "if c.estimate_id is not null then", "if false then", save);
add("save-issued", "c.issued_at is not null or ", "", save);
add("save-state", " or c.state <> 'open'", "", save);
add("step-version", "c.version is distinct from p_version", "false", step);
add("step-null-version", "c.version is distinct from p_version", "c.version <> p_version", step);
add("step-fields", "p_data - array['note'", "p_data - array['owner_id','note'", step);
add("step-note", "or length(p_data->>'note')>500", "", step);
add("step-time", "if not isfinite(deadline)", "if false", step);
add("step-missed", "p_step='missed' and deadline is null", "false", step);
add("step-contact-state", "p_step in ('contacted','missed') and c.state in ('open','draft','presented')", "p_step in ('contacted','missed')", step);
add("step-present-state", "and c.state in ('draft','presented')", "", step);
add("step-confirmed", "or p_data->'confirmed' is distinct from 'true'::jsonb", "", step);
add("step-recipient", "or nullif(btrim(p_data->>'recipient'),'') is null", "", step);
add("step-recipient-limit", "or length(p_data->>'recipient')>100", "", step);
add("step-amount", "or e.total_with_tax is distinct from (p_data->>'amount')::int", "", step);
add("step-positive", "or e.total_with_tax<=0", "", step);
add("step-revised-price", "or e.total_with_tax is distinct from c.presented_amount", "", step);
add("step-decision-state", "c.state='presented' and p_step in ('won','lost')", "p_step in ('won','lost')", step);
add("step-declined-state", "c.state in ('open','draft','presented') and p_step='declined'", "p_step='declined'", step);
add("step-done-state", "c.state='won' and p_step='done'", "p_step='done'", step);
add("step-unknown", "raise exception 'invalid transition' using errcode='P0001';", "null;", step);
add("guard-id", "new.id<>old.id or ", "");
add("guard-owner", "new.user_id<>c.owner_id or", "");
add("guard-status", "new.status is distinct from case when c.state='declined' then 'lost' else c.state end", "false");
grant("invalidate-execute", "execute on function kenki_private.invalidate_case_view() to authenticated");
add("stale-delete", "new.version := old.version + 1;", "new.version := old.version;");
add("keep-history", "on delete set null", "on delete cascade");

const names = process.argv.length > 2 ? process.argv.slice(2) : [...variants.keys()];
for (const name of names) assert(variants.has(name), name);
const temp = mkdtempSync(join(root, ".cases-db-check-"));
const options = ["--test", "--test-isolation=none", "--test-reporter=tap", test];
console.log("Node", process.version, "PGlite / in-memory");
console.log("再現（一括） node scripts/mutate-cases-db.mjs > mutation-db.txt");
console.log("一時コピー内の各実行  node", ...options);
console.log("SQL sha256", hash(sql), "TEST sha256", hash(suite));
const run = source => {
  writeFileSync(join(temp, migration), source);
  const result = spawnSync(process.execPath, options, { cwd: temp, encoding: "utf8", timeout: 30000 });
  if (result.error) throw result.error;
  const { status, stdout } = result;
  const failures = Array.from(stdout.matchAll(/^    not ok \d+ - (.+)$/gm), m => m[1]);
  const count = key => Number(stdout.match(new RegExp("^# " + key + " ([0-9]+)$", "m"))?.[1]);
  const tests = count("tests"), pass = count("pass"), fail = count("fail");
  if (![0,1].includes(status) || !(tests > 0) || tests !== pass + fail || failures.length !== fail ||
    count("skipped") || count("cancelled") || /hookFailed|cancelledByParent|syntax error at or near/.test(stdout)) {
    throw new Error("テスト自体の失敗 " + (stdout || result.stderr).slice(0, 1200));
  }
  return { status, failures, tests, pass, fail };
};
const green = label => {
  const r = run(sql);
  console.log(label, "exit=" + r.status, "pass=" + r.pass, "fail=" + r.fail, "skipped=0");
  assert.equal(r.status, 0, r.failures.join(", "));
  return r;
};

try {
  mkdirSync(join(temp, "lib"));
  mkdirSync(join(temp, "supabase/migrations"), { recursive: true });
  writeFileSync(join(temp, test), suite);
  for (const file of readdirSync(join(root, "supabase/migrations")).filter(x => /^00(0[1-9]|1[01])_.*\.sql$/.test(x))) {
    writeFileSync(join(temp, "supabase/migrations", file), load("supabase/migrations/" + file));
  }
  const baseline = green("GREEN before");
  const undetected = [];
  for (const name of names) {
    const r = run(variants.get(name));
    writeFileSync(join(temp, migration), sql);
    assert.equal(r.tests, baseline.tests);
    assert.equal(r.status, Number(r.fail > 0));
    if (!r.status) undetected.push(name);
    console.log(r.status ? "RED" : "SURVIVED", "node scripts/mutate-cases-db.mjs", name, "exit=" + r.status,
      "pass=" + r.pass, "fail=" + r.fail, r.failures.join(" ｜ "));
  }
  green("GREEN restored");
  assert.equal(load(migration), sql);
  assert.equal(load(test), suite);
  console.log("originals unchanged / detected=" + (names.length - undetected.length) + "/" + names.length);
  if (undetected.length) {
    console.log("未検出", ...undetected);
    process.exitCode = 1;
  }
} finally {
  rmSync(temp, { recursive: true });
}
