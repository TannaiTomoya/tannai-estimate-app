// node scripts/mutate-repair-entry.mjs
// Mutations are confined to disposable copies of the three input files.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = fileURLToPath(new URL("../", import.meta.url));
const test = "lib/repair-entry.test.js";
const repairs = "app/estimates/repairs";
const server = repairs + "/server.js";
const actions = repairs + "/actions.js";
const cases = [
  [server, "if (isAuthSkipEnabled()) notFound();", "", "requireOperator 認証スキップ"],
  [server, "error || !user", "!user", "requireOperator 認証エラー"],
  [server, "error || !user", "error", "requireOperator 未ログイン"],
  [server, "const { db, uid } = await requireOperator();", 'const db = await createClient(), uid = "owner";', "loadCase 未ログイン"],
  [server, "readCase(db,uid,id)", 'readCase(db,"owner",id)', "loadCase 他人"],
  [server, "if (!c) notFound();", "", "loadCase 他人"],
  [actions, "if (result.error) return result;", "", "logStep 閲覧後"],
  [actions, "openCase(db,uid,token,form)", "openCase(db,previous.uid,token,form)", "register 切替後"],
  [actions, "caseStep(db,uid,id,version,form)", "caseStep(db,previous.uid,id,version,form)", "logStep 閲覧後"],
];
for (const action of ["register", "logStep"]) {
  const source = readFileSync(join(root, actions), "utf8");
  const signature = source.split("\n").find(line => line.startsWith("export async function " + action + "("));
  cases.push([actions, signature + "\n  const {db,uid} = await requireOperator();",
    signature + "\n  const {db,uid} = previous;", action + " 未ログイン"]);
}

const dir = mkdtempSync(join(tmpdir(), "repair-entry-"));
let baseline;
function check(expectedFailure) {
  const args = ["--test", "--test-reporter=tap", test];
  const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" });
  const lines = result.stdout.split("\n");
  const count = lines.find(line => line.startsWith("# tests "));
  if (!baseline) baseline = count;
  const failed = lines.filter(line => line.startsWith("not ok "));
  console.log([...failed, ...lines.filter(line => /^# (tests|pass|fail) /.test(line))].join("\n"));
  if (result.error) throw result.error;
  assert.ok(count && count !== "# tests 0" && count === baseline, result.stdout + result.stderr);
  assert.equal(result.status, expectedFailure ? 1 : 0, result.stdout + result.stderr);
  if (expectedFailure) assert.ok(failed.some(line => line.includes(expectedFailure)), result.stdout);
}

try {
  mkdirSync(join(dir, repairs), { recursive: true });
  mkdirSync(join(dir, "lib"));
  for (const path of [server, actions, test]) copyFileSync(join(root, path), join(dir, path));
  console.log(process.version, "node --test --test-reporter=tap", test);
  check();
  for (const [file, before, after, expectedFailure] of cases) {
    const target = join(dir, file);
    const source = readFileSync(target, "utf8");
    assert.equal(source.split(before).length, 2, before);
    console.log(file, JSON.stringify(before), "=>", JSON.stringify(after));
    writeFileSync(target, source.replace(before, after));
    check(expectedFailure);
    writeFileSync(target, source);
    console.log("restored");
    check();
  }
  console.log("Detected and restored:", cases.length);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
