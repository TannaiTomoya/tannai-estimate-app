// This guide only navigates to existing controls. Never run an action on behalf
// of the reader or copy draft values into instructions for the public sample.
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const dialog = byId("headHelp");
  if (!dialog?.showModal) return;
  const office = document.documentElement.dataset.office === "head";
  const practice = document.documentElement.dataset.practice !== undefined;
  const terms = [
    ["鋼材単価", "鋼材 1 kg の仕入れ値です。部品ごとの単価があればそちらを使います。"],
    ["材料の掛け率", "仕入れ額に掛ける倍率です。例えば1万円の1.2倍は1万2千円です。"],
    ["作業人数", "1台を作る人数です。"],
    ["作業日数", "1台にかかる日数です。半日なら 0.5 と入力します。"],
    ["工賃（1人1日）", "日当です。2人 × 2日 × 5万円なら、工賃は1台20万円です。"],
    ["諸経費", "この案件全体の金額です。台数が増えても1回だけ加えます。"],
  ];
  const topics = {
    dimensions: {
      title: "寸法を入れて見積もる",
      icon: "M3 5h18v14H3zM7 5v6m5-6v4m5-4v6",
      steps: [
        "「寸法と数量」で羽根外径と本体長さを mm で入力します。",
        "主軸パイプの肉厚を選びます。20 mm から 45 mm に直すときは「45 mm」を押します。",
        "羽根の厚さと製作台数を確認します。寸法を変えると図面と税込の概算額が変わります。",
      ],
      note: "金額が「—」のときは、寸法や材料明細の空欄と赤い注意文を確認してください。",
      target: "dimsTitle", jump: "寸法と数量へ移動",
    },
    parts: {
      title: "材料明細の訂正・追加",
      icon: "M3 6h9M3 12h6M3 18h4M10 20l1-4L20 7l3 3-9 9zM17 10l3 3",
      steps: [
        "「材料明細を訂正・追加」を押し、白い欄の部品名や寸法、点数、単価を直接直します。",
        "追加するには、明細の下で種類を選んで「＋ 部品を追加」を押します。共回り防止軸パイプは専用のボタンで追加できます。",
        "不要な行は「削除」を押します。間違えたらすぐに「削除を取り消す」を押してください。",
      ],
      note: "主軸の肉厚・素材長と羽根の板厚は図面にも反映します。部品の追加や削除は金額に反映し、図形は変わりません。",
      target: "partsTitle", jump: "材料明細へ移動",
    },
    costs: {
      title: "今回の単価・工賃を変える",
      icon: "M5 4l7 9 7-9M5 12h14M5 16h14M12 13v8",
      steps: ["「単価・工賃の設定」で、直したい欄だけ入力します。金額は税抜です。公開中の金額は変わりません。"],
      terms,
      note: "鋼材単価を変えても部品の単価が変わらないときは、その行の「共通単価に戻す」を押します。",
      target: "costsTitle", jump: "単価・工賃へ移動",
    },
    save: {
      title: "保存する・続きを開く",
      icon: "M4 3h12l5 5v13H4zM8 3v6h8V3M8 21v-8h9v8",
      steps: office ? [
        "編集すると社内クラウドに自動保存します。終了前に「今すぐ保存」を押し、「クラウドに保存済み」を確認します。",
        "別のパソコンでも同じ管理者アカウントでログインし、「クラウド一覧」から下書きの「開く」を押します。",
        "削除した下書きは「クラウド一覧」の「ごみ箱」から「復元」できます。",
      ] : [
        "入力すると、このブラウザに最近の10件を自動保存します。「自動保存済み」を確認してから閉じてください。",
        "同じブラウザで「下書き一覧」を押し、続けたい見積もりの「開く」を押します。",
        "別の端末で続けるには「見積を保存」でファイルを残し、移動先で「見積を開く」を押してそのファイルを選びます。",
      ],
      note: office
        ? "「未保存」のときは画面を閉じず、「見積を保存」でファイルを残してください。「図面のみ保存」には明細や単価は入りません。"
        : "ここでは社内クラウドに保存されません。「図面のみ保存」には明細や単価は入りません。",
      target: office ? "officeList" : "draftHistory", jump: office ? "クラウド一覧の場所へ" : "下書き一覧の場所へ",
    },
    measure: {
      title: "図面で長さを測る",
      icon: "M3 5v14M21 5v14M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4",
      steps: [
        "図面の上の「測定」を押し、測り始める点を押します。",
        "マウスを動かすと赤い線が伸びます。赤い四角が端に吸い付いたら、終点を押します。スマホでは始点と終点を順にタップします。",
        "図面左上に2点間の距離が mm で出ます。続けて測るには次の始点を押します。",
      ],
      note: "終わるときはもう一度「測定」を押します。測定の赤い線は印刷されません。",
      target: "measure", jump: "測定ボタンの場所へ",
    },
    print: {
      title: "印刷する・PDFに保存する",
      icon: "M6 8V3h12v5M6 18H3V8h18v10h-3M6 14h12v7H6ZM17 11h1",
      steps: [
        "「印刷プレビュー」を押し、図面と見積もりの両方を出すか、どちらか一方を出すか選びます。",
        "用紙は A4 横か A3 横、図面の縮尺は「自動」を選び、内容を確認します。",
        "「印刷・PDFに保存」を押します。印刷先を選び、倍率は100％、余白はなしにします。",
      ],
      note: "概算見積書には仕入れ額が載ります。図面と見積もりは試算用です。製作や正式な見積書には使えません。",
      target: "print", jump: "印刷プレビューの場所へ",
    },
  };
  if (practice) {
    Object.assign(topics.save, {
      title:"保存ボタンを試す",
      steps:["「保存の練習」を押すと、練習できたことを知らせるメッセージが出ます。"],
      note:"実際の下書きやファイルは作成されません。",
      target:"saveEstimate", jump:"保存の練習へ",
    });
    Object.assign(topics.print, {
      title:"印刷プレビューを見る",
      steps:topics.print.steps.slice(0,2),
      note:"練習中はプレビューだけを確認できます。印刷やPDF保存はできません。",
    });
    byId("tourStart").textContent = "練習ガイドを最初から見る";
    byId("tourCosts").textContent = "練習用の6項目を順に見る";
    byId("tourHint").textContent = "緑の枠をたどります。練習中に入力した内容は、練習を終えると消えます。";
    byId("tourEnd").textContent = "案内を閉じる";
  }
  if (office) {
    topics.publish = {
      title: "公開作例の金額を変える",
      icon: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
      steps: [
        "「単価・工賃の設定」の下にある「公開作例の試算条件を変更」を押します。",
        "公開してよい数値を入れ、「変更を確認」を押します。比較する金額は標準作例1台分の税込額です。",
        "内容が合っていれば「公開する」を押します。「修正する」で直したり、「キャンセル」でやめたりできます。",
      ],
      note: "6項目の数値が一般に公開され、tannai.works の概算額と次に作る見積もりに反映されます。今の見積もりや保存済みの下書きは変わりません。",
      target: "rateOpen", jump: "公開設定の場所へ",
    };
  }
  const menu = byId("helpMenu"), body = byId("helpBody"), go = byId("helpGo");
  const buttons = new Map();
  const line = (parent, tag, text) => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  byId("helpIntro").textContent = practice
    ? "練習モードです。入力内容は保存されません。"
    : "練習モードでは、今の見積もりや下書きは変わりません。";

  function index() {
    byId("helpIndex").hidden = false;
    byId("helpDetail").hidden = byId("helpActions").hidden = true;
    body.scrollTop = 0;
  }
  let active;
  function detail(key, inEditor = false) {
    const topic = topics[key];
    active = key;
    byId("helpIndex").hidden = true;
    byId("helpDetail").hidden = false;
    byId("tourCosts").hidden = inEditor || key !== "costs";
    byId("practiceCosts").hidden = practice || byId("tourCosts").hidden;
    const heading = byId("helpHeading");
    heading.textContent = inEditor ? "公開する6項目の意味" : topic.title;
    const steps = byId("helpSteps"), definitions = byId("helpTerms");
    steps.replaceChildren();
    definitions.replaceChildren();
    if (!inEditor) for (const text of topic.steps) line(steps, "li", text);
    for (const [name, meaning] of topic.terms || []) {
      line(definitions, "dt", name);
      line(definitions, "dd", meaning);
    }
    byId("helpNote").textContent = inEditor
      ? "金額は税抜で入力します。公開すると6項目の数値も一般に公開されます。社外秘の仕入れ値は入れないでください。"
      : topic.note;
    byId("helpActions").hidden = inEditor;
    // Disabled drawing/printing controls can't receive focus. The estimate
    // already flags the area to fix, so guide the reader there first.
    let destination = topic;
    if (!inEditor && byId(topic.target).disabled && (key === "print" || key === "measure")) {
      destination = !byId("partProblem").hidden ? topics.parts :
        !byId("geometryError").hidden ? topics.dimensions : topics.costs;
      const warning = line(steps, "li", "今はボタンが押せません。先に赤い注意文を確認し、入力を直してください。");
      steps.prepend(warning);
    }
    go.dataset.helpGo = destination.target;
    go.textContent = destination.jump;
    body.scrollTop = 0;
    heading.focus({preventScroll:true});
  }
  for (const [key, topic] of Object.entries(topics)) {
    const button = line(menu, "button", topic.title);
    button.type = "button";
    button.dataset.helpTopic = key;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", topic.icon);
    svg.append(path);
    button.prepend(svg);
    button.onclick = () => detail(key);
    buttons.set(key, button);
  }

  // Jump to a label or a button, never activate it or start editing a field.
  let marked, timer;
  function unmark() {
    clearTimeout(timer);
    marked?.removeAttribute("data-help-mark");
    marked = null;
  }
  go.onclick = () => {
    const target = byId(go.dataset.helpGo);
    if (!target) return;
    endTour();
    dialog.close();
    unmark();
    marked = target;
    if (target.tagName === "H3") target.tabIndex = -1;
    target.setAttribute("data-help-mark", "");
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"center", inline:"nearest"});
    timer = setTimeout(unmark, 6000);
  };
  byId("helpClose").onclick = () => dialog.close();
  byId("helpBack").onclick = () => {
    index();
    buttons.get(active).focus();
  };
  function trigger(id, key, inEditor) {
    const button = byId(id);
    button.onclick = () => {
      unmark();
      index();
      dialog.showModal();
      if (key) detail(key, inEditor);
    };
    button.hidden = false;
  }
  trigger("helpOpen");
  trigger("helpCosts", "costs");
  if (office) trigger("rateHelp", "costs", true);

  // Keep the walkthrough separate from both the timed one-off highlight and
  // the estimate editor. Resolve targets on demand: part rows can be rebuilt.
  const tour = byId("headTour"), next = byId("tourNext"), prev = byId("tourPrev");
  const field = (id, group) => () => byId(id).closest(group);
  const general = [
    [field("diameter", ".dimension"), "羽根外径", "外径を mm で入れるか、つまみを動かします。入力すると下書きに保存されます。"],
    [field("length", ".dimension"), "本体長さ", "上の継手を含めずに、本体の長さを mm で入れます。"],
    [field("wingThickness", ".pair"), "羽根の厚さ", "左は攪拌・共回り羽根、右は掘削羽根の板厚です。"],
    [field("shaftThickness", ".shaftBox"), "主軸パイプの肉厚", "「20 mm」か「45 mm」を押すと、断面と金額が変わります。数値の直接入力もできます。"],
    [field("quantity", ".qtyrow"), "製作台数", "「＋」「−」で台数を合わせます。諸経費は台数にかかわらず1件分です。"],
    [() => byId("measure"), "図面で長さを測る", "「測定」を押し、図面の始点と終点を押します。左上で距離を見て、もう一度「測定」で終わります。"],
    [() => byId("rows").firstElementChild || byId("emptyRows"), "材料明細の訂正", "直したい行の部品名や寸法、単価を押して書き換えます。色の付いた欄は訂正済みです。"],
    [field("addPart", ".partTools"), "部品の追加", "種類を選び「＋ 部品を追加」を押すと、ここに新しい行ができます。追加したら空欄を埋めます。"],
    [field("price", ".pair"), "今回の単価・工賃", "必要な欄だけ税抜で直します。公開作例の金額は変わりません。「6項目の説明」から各欄を順に確認できます。"],
    [() => byId("totalWithTax"), "税込の概算額", "台数分の合計です。材料費・工賃・諸経費と消費税の内訳も確認します。"],
    office
      ? [() => byId("officeSave"), "社内クラウドへの保存", "編集後は「今すぐ保存」を押し、「クラウドに保存済み」を確認します。続きは「クラウド一覧」から開けます。"]
      : [() => byId("saveEstimate"), "明細も一緒に保存", "「見積を保存」でファイルを残せます。同じブラウザの下書きは「下書き一覧」から開けます。"],
    [() => byId("print"), "印刷プレビュー", "図面と概算額を確認します。概算見積書には仕入れ額も載ります。「完了」で案内だけを終了します。"],
  ];
  const costs = [
    ["price", "鋼材単価", "1 kg の仕入れ値を税抜で入れます。入力すると今回の下書きに自動保存されます。"],
    ["markup", "材料の掛け率", "仕入れ額に掛ける倍率です。例えば、1万円に 1.2 を掛けると材料費は1万2千円です。"],
    ["workers", "作業人数", "1台を作る人数を入れます。"],
    ["days", "作業日数", "1台にかかる日数です。半日なら 0.5 と入れます。"],
    ["labor", "1人1日の工賃", "1人分の日当を入れます。2人で2日、日当5万円なら1台の工賃は20万円です。"],
    ["misc", "諸経費", "案件全体の金額です。台数が増えても1回だけ加えます。"],
  ].map(([id, title, text]) => [field(id, "label"), title, text]);
  if (practice) {
    general[0][2] = "外径を変えてみましょう。練習中の変更は保存されません。「次へ」で緑の枠が移ります。";
    general[10] = [() => byId("saveEstimate"), "保存ボタンを試す", "「保存の練習」を押してみましょう。下書きやファイルは作りません。"];
    general[11][2] = "プレビューで図面と金額を確認しましょう。「完了」後も練習できます。終わるときは上の「練習を終了」を押します。";
    costs[0][2] = "1 kg の仕入れ値を税抜で入れてみましょう。練習中の変更は保存されません。";
  }

  // Work from the first unmet condition after every edit, including undo.
  // Added rows have no quote until every required dimension is valid.
  const exercises = Symbol("practice exercises");
  const pipeName = "共回り防止軸パイプ";
  const dimensions = [
    ["diameter", "外径", 190.7],
    ["thickness", "肉厚", 15],
    ["length", "素材長", 920],
  ];
  function grade(input, order) {
    const wall = {id:"wall", rank:0, target:field("shaftThickness",".shaftBox"),
      title:"主軸の肉厚を 45 mm に変更", text:"緑の枠の「45 mm」を押すか、肉厚に 45 と入力します。",
      feedback:"正しくできると自動で次の問題に進みます。"};
    if (!input.shaftIncluded || input.edits.some(row => row.length === 1)) {
      return {...wall, target:()=>byId("undoTop"), error:true, title:"元の明細を戻しましょう",
        text:"「削除を取り消す」を押して、標準の7部品をそろえます。",feedback:"最初からやり直すこともできます。"};
    }
    if (input.shaftThickness !== 45) {
      if (Number.isFinite(input.shaftThickness) && ![20,4].includes(input.shaftThickness)) {
        wall.error = true;
        wall.feedback = "主軸パイプの肉厚は 45 mm に合わせてください。";
      }
      return wall;
    }
    const add = {id:"add",rank:1,target:()=>byId("addPipe"),
      title:"パイプを1点追加",text:"「＋ 共回り防止軸パイプ」を押して、材料明細に1行追加します。",
      feedback:"第1問 正解！ 主軸の肉厚は 45 mm です。"};
    const extra = input.edits.filter(row => row[0] >= 7);
    if (!extra.length) return add;
    const wrong = extra.find(row => row[7] !== "pipe") || extra[1];
    if (wrong) return {...add,error:true, target:()=>byId("part-"+wrong[0]).querySelector(".partRemove"),
      title:"追加した行を確認", text:"緑の枠の「削除」で余分な行を消してください。",
      feedback:"この問題で追加するのは共回り防止軸パイプ1点だけです。"};
    const [row] = extra;
    const cell = k => () => byId("part-" + row[0] + "-" + k);
    if (row[1] !== pipeName || row[2] !== 1) return {...add,error:true,
      target:cell(row[1] !== pipeName ? 1 : 2), title:"部品名と点数を確認",
      text:"部品名を「共回り防止軸パイプ」、点数を 1 にしてください。",feedback:"追加した行を直せます。"};
    for (const [index,[id,label,value]] of dimensions.entries()) {
      const k = index + 3;
      if (row[k] === value) continue;
      const error = Number.isFinite(row[k]) && !String(value).startsWith(String(row[k]));
      return {id,rank:index+2,target:cell(k),error,
        title:label + "に " + value + " を入力",
        text:"追加したパイプの「" + label + "」に " + value + " と入れます。単位は mm です。",
        feedback:error ? "今は " + row[k] + " です。" + value + " に直しましょう。"
          : ["1点追加できました。寸法は練習用の例です。","外径 190.7 mm、正解です。","肉厚 15 mm、正解です。あと1つです。"][index]};
    }
    // Also require the drawing and the actual costed row. Never infer a pass
    // from button clicks, row count alone, or a hard-coded price.
    const item = order?.quote.rows.find(part => part.id === row[0]);
    if (!item || item.part[7] !== "pipe" || order.input.shaftThickness !== 45 || !order.model) {
      return {id:"check",rank:4,error:true,
        target:()=>["partProblem","geometryError","priceError"].map(byId).find(el=>!el.hidden) || byId("partsTitle"),
        title:"入力を確認しましょう",text:"注意が出ている欄を直すと、もう一度判定します。",
        feedback:"金額が計算できると完了します。"};
    }
    return {id:"done",rank:5,target:()=>byId("totalWithTax"),title:"2問とも正解です！",
      text:"主軸を 45 mm に変更し、共回り防止軸パイプを1点追加できました。",
      feedback:"練習用の税込概算 " + order.quote.totalWithTax.toLocaleString("ja-JP") + " 円　保存なし"};
  }

  let steps, position, current, pendingLocate, observer, task, advance;
  const viewport = window.visualViewport;
  function locate() {
    if (!steps || document.querySelector("dialog[open]")) return;
    const [find, title, text] = task ? [task.target, task.title, task.text] : steps[position];
    let target = find(), instruction = text;
    if (target.id === "emptyRows") {
      instruction = "明細が空です。「次へ」で、部品を追加する場所を確認できます。";
    } else if ((target.id === "totalWithTax" && byId("print").disabled) ||
               ((target.id === "print" || target.id === "measure") && target.disabled)) {
      target = ["partProblem", "geometryError", "priceError"].map(byId).find(el => !el.hidden) || target;
      instruction = "入力を確認してください。緑の枠の注意文に沿って直すと、この手順に戻ります。";
    }
    if (current !== target) {
      current?.removeAttribute("data-tour-mark");
      current = target;
      current.setAttribute("data-tour-mark", "");
    }
    byId("tourTitle").textContent = title;
    byId("tourText").textContent = instruction;
    // Leave room for the sticky office bar, the guide and short viewports.
    const panel = tour.getBoundingClientRect();
    document.body.style.setProperty("--tour-height", (window.innerHeight - panel.top) + "px");
    if (target.id === "officeSave") return; // already pinned to the top
    const rect = target.getBoundingClientRect();
    const inset = (byId("officeBar")?.getBoundingClientRect().height || 0) + 16;
    const room = panel.top - inset - rect.height - 16;
    const gap = target.id === "measure" ? 14 : Math.max(0, room * 0.38);
    window.scrollTo({top:window.scrollY + rect.top - inset - gap, behavior:"instant"});
  }
  function displayTask(result) {
    const previous = current;
    const moved = task?.id !== result.id || current !== result.target() || task?.title !== result.title;
    task = result;
    tour.dataset.exercise = result.id;
    byId("tourCount").textContent = result.rank === 0 ? "第1問 / 2" : result.id === "done" ? "完了" : "第2問 / 2";
    byId("tourProgress").style.width = [10,50,62,75,88,100][result.rank] + "%";
    const note = byId("exerciseFeedback");
    note.dataset.correct = String(!result.error);
    note.textContent = result.feedback;
    byId("exerciseRetry").textContent = result.id === "done" ? "もう一度" : "最初から";
    if (!moved) return;
    locate();
    if (document.querySelector("dialog[open]")) return;
    if (current.tagName === "INPUT" && !result.error &&
        (document.activeElement === previous || document.activeElement === current)) {
      current.focus({preventScroll:true});
    } else if (result.id === "done" || result.id === "add" && !result.error) {
      if (result.id === "done") current.setAttribute("tabindex","-1");
      current.focus({preventScroll:true});
    }
  }
  function practiceEdit(event) {
    clearTimeout(advance);
    const result = grade(event.detail, window.HeadUI.current);
    // Wait briefly for the end of a number (e.g. 15 versus 150). A later edit,
    // row removal or reset must cancel an earlier correct answer.
    if (result.rank > task.rank && !result.error && current?.isConnected) {
      advance = setTimeout(() => displayTask(result), 380);
    } else displayTask(result);
  }
  function refresh() {
    if (pendingLocate) cancelAnimationFrame(pendingLocate);
    pendingLocate = requestAnimationFrame(locate);
  }
  function showStep(index) {
    position = index;
    prev.disabled = index === 0;
    byId("tourNextLabel").textContent = index === steps.length - 1 ? "完了" : "次へ";
    byId("tourCount").textContent = (index + 1) + " / " + steps.length;
    byId("tourProgress").style.width = 100 * (index + 1) / steps.length + "%";
    if (index === 0) next.focus({preventScroll:true});
    locate();
  }
  function escape(event) {
    if (event.key !== "Escape" || event.isComposing || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    endTour();
  }
  function endTour() {
    if (!steps) return;
    if (steps === exercises) {
      clearTimeout(advance);
      window.removeEventListener("practice-edit", practiceEdit);
      task = null;
      delete tour.dataset.exercise;
      prev.hidden = next.hidden = false;
      byId("exerciseFeedback").hidden = byId("exerciseRetry").hidden = true;
      byId("tourEnd").textContent = "案内を閉じる";
    }
    steps = null;
    if (pendingLocate) cancelAnimationFrame(pendingLocate);
    observer.disconnect();
    window.removeEventListener("keydown", escape, true);
    window.removeEventListener("resize", refresh);
    viewport?.removeEventListener("resize", refresh);
    current?.removeAttribute("data-tour-mark");
    current = null;
    tour.hidden = true;
    document.body.style.removeProperty("--tour-height");
  }
  function startTour(sequence) {
    endTour();
    unmark();
    dialog.close();
    steps = sequence;
    tour.hidden = false;
    window.addEventListener("keydown", escape, true);
    window.addEventListener("resize", refresh);
    viewport?.addEventListener("resize", refresh);
    observer = new MutationObserver(changes => {
      if (changes.some(change => change.attributeName === "open" ||
          !current?.isConnected || current?.hidden || current?.disabled ||
          current?.id === "totalWithTax" || current?.id === "emptyRows")) refresh();
    });
    observer.observe(byId("rows"), {childList:true});
    for (const id of ["partProblem","priceError","geometryError","measure","print","emptyRows"]) {
      observer.observe(byId(id), {attributeFilter:["disabled","hidden"]});
    }
    for (const modal of document.querySelectorAll("dialog")) observer.observe(modal, {attributeFilter:["open"]});
    if (sequence === exercises) {
      prev.hidden = next.hidden = true;
      byId("exerciseFeedback").hidden = byId("exerciseRetry").hidden = false;
      byId("tourEnd").textContent = "自由練習へ";
      displayTask(grade(window.HeadUI.current.input, window.HeadUI.current));
      window.addEventListener("practice-edit", practiceEdit);
    } else showStep(0);
  }
  byId("tourStart").hidden = false;
  byId("tourStart").onclick = () => startTour(general);
  byId("tourCosts").onclick = () => startTour(costs);
  prev.onclick = () => { if (steps && steps !== exercises && position > 0) showStep(position - 1); };
  next.onclick = () => {
    if (!steps || steps === exercises) return;
    if (position === steps.length - 1) endTour();
    else showStep(position + 1);
  };
  byId("tourEnd").onclick = endTour;

  byId("exerciseStart").hidden = byId("exerciseHint").hidden = false;
  if (practice) {
    // The child never needs data from the parent. Report readiness only.
    if (!window.HeadUI?.current) return;
    byId("exerciseHint").textContent = "練習用の入力を初期値に戻して、肉厚の変更と部品の追加を練習します。";
    byId("exerciseStart").onclick = byId("exerciseRetry").onclick = () => {
      endTour();
      byId("reset").click();
      startTour(exercises);
    };
    startTour(location.hash === "#exercises" ? exercises : location.hash === "#costs" ? costs : general);
    if (window.parent !== window) window.parent.postMessage("head-practice-ready", "*");
    return;
  }

  // Keep the editing document and its pending saves entirely separate. Even
  // on a failed load, leave the original editor inert until explicit exit.
  const room = byId("practiceDialog"), confirmExit = byId("practiceConfirm");
  const waiting = byId("practiceWait"), retry = byId("practiceRetry");
  let frame, timeout;
  function discard() {
    clearTimeout(timeout);
    frame?.remove();
    frame = null;
  }
  function loadPractice(section) {
    discard();
    waiting.hidden = false;
    retry.hidden = true;
    byId("practiceStatus").textContent = "練習用の作例を準備しています…";
    frame = document.createElement("iframe");
    frame.id = "practiceFrame";
    frame.title = "改良ヘッドの練習画面";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.style.visibility = "hidden";
    frame.src = "/estimate/practice.html" + section;
    room.append(frame);
    timeout = setTimeout(() => {
      discard();
      byId("practiceStatus").textContent = "練習画面を開けませんでした。元の見積もりはそのままです。";
      retry.hidden = false;
    }, 15000);
    retry.onclick = () => loadPractice(section);
  }
  window.addEventListener("message", event => {
    if (!frame || event.source !== frame.contentWindow || event.data !== "head-practice-ready") return;
    clearTimeout(timeout);
    waiting.hidden = true;
    frame.style.visibility = "visible";
    frame.focus();
  });
  function enter(section) {
    endTour();
    unmark();
    dialog.close();
    room.showModal();
    loadPractice(section);
  }
  byId("practiceStart").hidden = byId("practiceHint").hidden = false;
  byId("exerciseStart").onclick = () => enter("#exercises");
  byId("practiceStart").onclick = () => enter("");
  byId("practiceCosts").onclick = () => enter("#costs");
  byId("practiceExit").onclick = () => confirmExit.showModal();
  room.oncancel = event => { event.preventDefault(); confirmExit.showModal(); };
  byId("practiceContinue").onclick = () => confirmExit.close();
  byId("practiceFinish").onclick = () => {
    confirmExit.close();
    discard();
    room.close();
  };
})();
