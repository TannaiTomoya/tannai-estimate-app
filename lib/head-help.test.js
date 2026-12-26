import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { runInNewContext } from "node:vm";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
const guide = read("../public/estimate/head-help.js");
const template = read("../public/estimate/head.html");
const officePage = read("./office-page.js");

// Use the template's actual IDs. A jump may focus or scroll, never activate
// an existing control, write an estimate, publish, or request a rate.
function setup(office = false) {
  let focused, scrolled;
  const node = () => ({
    dataset: {}, children: [],
    append(item) { this.children.push(item); },
    prepend(item) { this.children.unshift(item); },
    replaceChildren() { this.children = []; },
    focus() { focused = this; },
    scrollIntoView() { scrolled = this; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    setAttribute() {}, removeAttribute() {},
    click() { assert.fail("Help activated an application control"); },
  });
  const markup = template + (office ? officePage : "");
  const el = Object.fromEntries(Array.from(markup.matchAll(/\bid="([\w-]+)"/g), m => [m[1], node()]));
  const document = {
    documentElement: {dataset:office ? {office:"head"} : {}},
    getElementById: id => el[id], createElement: node, createElementNS: node,
  };
  runInNewContext(guide, {document, setTimeout(){}, clearTimeout(){}});
  el.helpOpen.onclick();
  const topics = Object.fromEntries(el.helpMenu.children.map(b => [b.dataset.helpTopic, b]));
  return {el, topics, destination: () => {
    el.helpGo.onclick();
    assert.equal(el.headHelp.open, false);
    assert.ok(focused && focused === scrolled);
    return focused;
  }};
}

for (const office of [false, true]) {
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
      assert.equal(el.helpActions.hidden, true);
      assert.match(el.helpNote.textContent, /公開/);
    }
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
