import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";
import { GET as practicePage } from "../app/estimate/practice.html/route.js";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const guide = read("../public/estimate/head-help.js");
const template = read("../public/estimate/head.html");
const officePage = read("./office-page.js");

// Use the template's actual IDs. A jump may focus or scroll, never activate
// an existing control, write an estimate, publish, or request a rate.
function setup(office = false) {
  let focused, scrolled;
  const node = () => ({
    dataset: {}, children: [], attrs: new Set(), contentWindow:{},
    style: {setProperty() {}, removeProperty() {}},
    closest() { return this; },
    getBoundingClientRect() { return {top:100, height:36}; },
    append(item) { this.children.push(item); },
    prepend(item) { this.children.unshift(item); },
    replaceChildren() { this.children = []; },
    focus() { focused = this; },
    scrollIntoView() { scrolled = this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    remove() { this.removed = true; },
    setAttribute(name, value) { this.attrs.add(name); this[name] = value; },
    removeAttribute(name) { this.attrs.delete(name); },
    click() { assert.fail("Help activated an application control"); },
  });
  const markup = template + (office ? officePage : "");
  const el = Object.fromEntries(Array.from(markup.matchAll(/\bid="([\w-]+)"/g), m => [m[1], {...node(),id:m[1]}]));
  el.rows.firstElementChild = el.rows;
  const document = {
    body:node(), querySelector:()=>null, querySelectorAll:()=>[],
    documentElement: {dataset:office ? {office:"head"} : {}},
    getElementById: id => el[id], createElement: node, createElementNS: node,
  };
  const events = {};
  const window = {innerHeight:800, scrollY:0, addEventListener(name,fn){events[name]=fn;}, removeEventListener(){}, scrollTo(){}};
  class MutationObserver { observe() {} disconnect() {} }
  runInNewContext(guide, {document, window, MutationObserver, setTimeout(){}, clearTimeout(){}});
  el.helpOpen.onclick();
  const topics = Object.fromEntries(el.helpMenu.children.map(b => [b.dataset.helpTopic, b]));
  return {el, topics, events, destination: () => {
    el.helpGo.onclick();
    assert.equal(el.headHelp.open, false);
    assert.ok(focused && focused === scrolled);
    return focused;
  }};
}

it("練習ページは標準の作例だけを返し、保存先や外部送信へのアクセスを許可しない", async () => {
  const res = await practicePage();
  assert.equal(res.status, 200);
  const policy = res.headers.get("content-security-policy");
  assert.match(policy, /sandbox allow-scripts;/);
  assert.match(policy, /connect-src 'none'/);
  assert.match(policy, /form-action 'none'/);
  assert.match(policy, /frame-ancestors 'self'/);
  assert.match(res.headers.get("cache-control"), /no-store/);
  const html = await res.text();
  assert.match(html, /<html lang="ja" data-practice>/);
  assert.doesNotMatch(html, /<script [^>]*src=|office-sync\.js|office-rate\.js|data-public>/);
  const scripts = [...html.matchAll(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  for (const [,nonce] of scripts) assert.ok(policy.includes("'nonce-" + nonce + "'"));
  assert.equal(scripts[0][2], read("../public/estimate/head.js"));
  assert.equal(scripts[1][2], guide);
});

for (const office of [false, true]) {
  it((office ? "社内用" : "試算用") + "の練習は元の見積情報を渡さず、終了を確認してから破棄する", () => {
    const {el,events} = setup(office);
    const room = el.practiceDialog;
    el.practiceStart.onclick();
    assert.equal(room.open, true);
    const frame = room.children.at(-1);
    assert.equal(frame.sandbox, "allow-scripts");
    assert.equal(frame.src, "/estimate/practice.html");
    const ready = source => events.message({source,data:"head-practice-ready"});
    ready({});
    assert.equal(frame.style.visibility, "hidden");
    ready(frame.contentWindow);
    assert.equal(frame.style.visibility, "visible");
    el.practiceExit.onclick();
    assert.equal(el.practiceConfirm.open, true);
    el.practiceContinue.onclick();
    assert.equal(room.open, true);
    assert.ok(!frame.removed);
    el.practiceExit.onclick();
    el.practiceFinish.onclick();
    assert.equal(frame.removed, true);
    assert.equal(room.open, false);
    el.helpCosts.onclick();
    el.practiceCosts.onclick();
    const second = room.children.at(-1);
    assert.equal(second.src, "/estimate/practice.html#costs");
    ready(frame.contentWindow);
    assert.equal(second.style.visibility, "hidden");
    ready(second.contentWindow);
    assert.equal(second.style.visibility, "visible");
  });
  it((office ? "社内用" : "試算用") + "の使い方に対応する保存先と操作だけを案内する", () => {
    const {el, topics, destination} = setup(office);
    const targets = {
      dimensions:"dimsTitle", parts:"partsTitle", costs:"costsTitle",
      save:office ? "officeList" : "draftHistory", measure:"measure", print:"print",
    };
    if (office) targets.publish = "rateOpen";
    assert.deepEqual(Object.keys(topics).sort(), Object.keys(targets).sort());
    for (const [key, id] of Object.entries(targets)) {
      el.helpOpen.onclick();
      topics[key].onclick();
      assert.equal(destination(), el[id]);
    }
    el.helpCosts.onclick();
    assert.equal(el.helpTerms.children.length, 12);
    assert.equal(el.helpActions.hidden, false);
    el.helpClose.onclick();
    if (office) {
      el.rateHelp.onclick();
      assert.equal(el.tourCosts.hidden, true);
      assert.equal(el.practiceCosts.hidden, true);
      assert.equal(el.helpActions.hidden, true);
      assert.match(el.helpNote.textContent, /公開/);
    }
  });

  it((office ? "社内用" : "試算用") + "のガイドは対象を一つずつ示し、保存・測定・印刷を実行しない", () => {
    const {el} = setup(office);
    const marks = () => Object.keys(el).filter(id => el[id].attrs.has("data-tour-mark"));
    function walk(start, ids) {
      start.onclick();
      assert.equal(el.headHelp.open, false);
      assert.equal(el.headTour.hidden, false);
      el.tourNext.onclick();
      el.tourPrev.onclick();
      for (const [index, id] of ids.entries()) {
        assert.deepEqual(marks(), [id]);
        assert.equal(el.tourCount.textContent, (index + 1) + " / " + ids.length);
        assert.equal(el.tourPrev.disabled, index === 0);
        assert.equal(el.tourNextLabel.textContent, index === ids.length - 1 ? "完了" : "次へ");
        el.tourNext.onclick();
      }
      assert.equal(el.headTour.hidden, true);
      assert.deepEqual(marks(), []);
    }
    walk(el.tourStart, ["diameter","length","wingThickness","shaftThickness","quantity","measure",
      "rows","addPart","price","totalWithTax",office ? "officeSave" : "saveEstimate","print"]);
    el.helpCosts.onclick();
    assert.equal(el.tourCosts.hidden, false);
    walk(el.tourCosts, ["price","markup","workers","days","labor","misc"]);
    el.helpOpen.onclick();
    el.tourStart.onclick();
    el.tourEnd.onclick();
    assert.equal(el.headTour.hidden, true);
    assert.deepEqual(marks(), []);
  });
}

it("印刷や測定ができないときは訂正が必要な欄へ案内する", () => {
  const {el, topics, destination} = setup();
  el.print.disabled = el.measure.disabled = true;
  el.partProblem.hidden = true;
  el.geometryError.hidden = false;
  topics.measure.onclick();
  assert.equal(destination(), el.dimsTitle);
  el.helpOpen.onclick();
  el.geometryError.hidden = true;
  topics.print.onclick();
  assert.equal(destination(), el.costsTitle);
  el.helpOpen.onclick();
  el.partProblem.hidden = false;
  topics.print.onclick();
  assert.equal(destination(), el.partsTitle);
});
