// node scripts/mutate-repair-cases.mjs
// アプリ本体や接続情報に触れず、2ファイルを一時フォルダで検証する。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read=name=>readFileSync(new URL("../lib/"+name,import.meta.url),"utf8");
const file="repair-cases.js", suite="repair-cases.test.js";
const source=read(file), tests=read(suite);
const variants=[];
function add(scope,from,to="") {
  const pos=source.indexOf("function "+scope+"(");
  const end=source.indexOf("\n}",pos);
  const part=source.slice(pos,end);
  assert.ok(pos>0 && part.split(from).length===2,scope+" "+from);
  variants.push([scope+" "+from,source.slice(0,pos)+part.replace(from,to)+source.slice(end)]);
}
add("own","if (!uid) throw new Error(absent);");
add("own",'.eq("owner_id",uid)');
add("linkedEstimate",'.eq("user_id",uid)');
for(const name of ["readCase","linkedEstimate","forEstimate","checkCaseEdit","openCase","caseStep","saveCaseEstimate"]) {
  add(name,"!uid || ");
  add(name,name==="openCase"?"!uuid(token)":"!uuid(id)","false");
}
for (const name of ["readCase","linkedEstimate"]) add(name,'.eq("id",id)');
add("forEstimate",'.eq("estimate_id",id)');
add("checkCaseEdit","status===","true || status===");
add("monthCases"," || !uid");
add("monthCases","!bounds","false");
add("monthCases",'if (seen.size!==rows.length) break;');
add("openCase","customer:100,","owner_id:100,customer:100,");
add("caseStep"," || !Number.isInteger(version)");
add("caseStep","!data.recipient || ");
add("caseStep","!data.confirmed || ");
add("caseStep","c.version!==version","false");
add("caseStep","c.estimate_id && !quote","false");
add("caseStep","!allowedSteps(c.state,quote?.total_with_tax).includes(step)","false");
add("caseStep","quote.total_with_tax!==data.amount","false");
add("caseStep","quote.total_with_tax!==c.presented_amount","false");
add("caseStep","if(!c) return {error:absent};");
add("saveCaseEstimate","if(!c) return {error:absent};");
for(const from of ["payload.id!=null",'Object.hasOwn(payload,"inquiryKey")',"confirmed!==true",
  'row.status!=="draft"',"payload.confirmedAmount!==row.total_with_tax",
  "c.estimate_id","c.issued_at",'c.state!=="open"']) add("saveCaseEstimate",from,"false");
for(const from of ["row.labor_cost>0","row.total_with_tax>0"]) add("saveCaseEstimate",from,"true");

const dir=mkdtempSync(join(tmpdir(),"repair-cases-"));
function run(label,code,expected) {
  writeFileSync(join(dir,file),code);
  const args=["--test","--test-reporter=tap",suite];
  const result=spawnSync(process.execPath,args,{cwd:dir,encoding:"utf8",timeout:15000});
  const failures=result.stdout.split("\n").filter(line=>line.startsWith("not ok "));
  const count=key=>Number(result.stdout.match(new RegExp("^# "+key+" (\\d+)$","m"))?.[1]);
  assert.ok(count("tests")>0 && count("fail")===failures.length && count("skipped")===0 && count("cancelled")===0);
  assert.equal(result.status,Number(failures.length>0));
  console.log(label,"exit="+result.status,"pass="+count("pass"),"fail="+count("fail"),failures.join(" ／ "));
  if(expected===0) assert.equal(result.status,0);
  return result.status;
}
try {
  writeFileSync(join(dir,suite),tests);
  console.log(process.version,"node scripts/mutate-repair-cases.mjs","node --test --test-reporter=tap",suite);
  run("GREEN before",source,0);
  const red=variants.reduce((sum,[label,code])=>sum+run(label,code,1),0);
  run("GREEN restored",source,0);
  assert.equal(read(file),source);
  assert.equal(read(suite),tests);
  console.log("detected="+red+"/"+variants.length);
  assert.equal(red,variants.length);
} finally {
  rmSync(dir,{recursive:true});
}
