// This guide only navigates to existing controls. Never run an action on behalf
// of the reader or copy draft values into instructions for the public sample.
(() => {
  "use strict";
  const byId = id => document.getElementById(id);
  const dialog = byId("headHelp");
  if (!dialog?.showModal) return;
  const office = document.documentElement.dataset.office === "head";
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
  byId("helpIntro").textContent = office
    ? "今回の見積もりだけを直すなら、公開は不要です。"
    : "ここは試算用です。入力した内容はこのブラウザに保存されます。";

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
})();
