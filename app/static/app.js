/*
 * 画面と対局の進行。
 * ルールは engine.js、局面の解析は brain.js、解説文は advice.js・strategy.js・story.js、CPU の強さは levels.js。
 */
"use strict";
(() => {
  const S = Shogi, $ = (id) => document.getElementById(id);
  const MARK = { best: "◎", good: "○", soso: "△", bad: "×" };
  const FACE = ["", "歩", "香", "桂", "銀", "金", "角", "飛", "王", "と", "成香", "成桂", "成銀", "", "馬", "龍"];
  const PRAISE = { best: "とても いい {手|て}！", good: "いい {手|て}だね！", soso: "わるくないけど、もっと いい {手|て}が あったよ。", bad: "もったいない！" };
  const HANDICAPS = [
    { id: "none", name: "なし", sfen: S.START },
    { id: "2", name: "{飛車|ひしゃ}・{角|かく} なし", sfen: "lnsgkgsnl/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1" },
    { id: "6", name: "6まい なし", sfen: "2sgkgs2/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1" },
    { id: "10", name: "{王|おう}さまと {歩|ふ}だけ", sfen: "4k4/9/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL w - 1" },
  ];
  // 駒組みの間、この点数差（歩1枚 ≒ 100）までなら、いちばん強い手より玉を囲う手を先に勧める。
  // エンジンは玉を囲わずに戦う手も選ぶが、練習では基本の形を優先する
  const CASTLE_BONUS = 60;
  const CPU_MIN_MS = 700, MAX_MOVES = 500;
  // 解析にかける時間（ミリ秒）。wide＝全部の手に点を付ける／top＝上位を深く読む／one＝選んだ手だけ／probe＝ねらいを調べる
  const TIME = { yaneuraou: { wide: 1000, top: 1600, tops: 3, one: 600, probe: 250 }, own: { wide: 1500, top: 2500, tops: 1, one: 700, probe: 350 } };

  // ---- 保存（この端末のブラウザ内だけ） ----
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem("shogi." + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("shogi." + k, JSON.stringify(v)); } catch { /* 保存できない環境でも遊べるようにする */ } },
  };
  const cfg = Object.assign({ level: 1, handicap: "none", side: 0, hint: "always", confirm: true, sound: true }, store.get("cfg", {}));

  // ---- 対局の状態 ----
  let game = null; // { start, moves, me, level, hint, grades: [手数ごとの評価], result }
  let pos = new S.Position(), legal = [];
  let sel = null; // { from } または { drop }
  let peek = 0; // 動ける場所を見ている相手の駒
  let hint = null; // { moves: 点数の高い順, grades: Map, final }
  let cand = null; // 指す前に解説を見ている手（hint.moves の要素か { move }）
  let foeThreat = null; // 相手の次のねらい
  let demo = null; // 手順の再生中：{ start, moves, i, pos, kind }
  let asked = false, focusTip = 0, note = { text: "" };
  let session = 0; // 局面が変わるたびに増える。古い解析結果を捨てるために使う
  let tasks = [], pumping = -1;
  let cpuId = 0, cpuTimer = 0, cpuStart = 0;

  const brain = Brain.create(), cpu = new Worker("worker.js");

  // ---- 文字（{漢字|よみ} → ふりがな） ----
  function rich(el, text) {
    el.replaceChildren();
    for (const part of text.split(/(\{[^}]*\})/)) {
      const m = part.match(/^\{(.*)\|(.*)\}$/);
      if (!m) { el.append(part); continue; }
      const ruby = document.createElement("ruby"), rt = document.createElement("rt");
      rt.textContent = m[2]; ruby.append(m[1], rt); el.append(ruby);
    }
    return el;
  }
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) rich(e, text); return e; };
  const markEl = (g) => make("b", "mark " + g, MARK[g]);
  const plain = (t) => t.replace(/\{([^|]*)\|[^}]*\}/g, "$1");
  function say(text, g) { note = { text, g }; renderPanel(); }

  // ---- 音 ----
  let audio = null;
  function clack() {
    if (!cfg.sound) return;
    try {
      audio = audio || new AudioContext();
      const len = audio.sampleRate * 0.06, buf = audio.createBuffer(1, len, audio.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.12));
      const src = audio.createBufferSource(), bp = audio.createBiquadFilter(), g = audio.createGain();
      src.buffer = buf; bp.type = "bandpass"; bp.frequency.value = 1500; bp.Q.value = 1.2; g.gain.value = 1.1;
      src.connect(bp).connect(g).connect(audio.destination); src.start();
    } catch { /* 音が出せない環境では無音で続ける */ }
  }

  // ---- 駒の絵 ----
  const NS = "http://www.w3.org/2000/svg";
  function svg(tag, attrs, text) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    return e;
  }
  function pieceEl(type, foe) {
    const face = FACE[type];
    const e = svg("svg", { viewBox: "0 0 100 108", class: `piece${foe ? " foe" : ""}${type > 8 ? " promoted" : ""}${face.length > 1 ? " two" : ""}` });
    e.append(svg("path", { d: "M50 4 80 17 91 103H9L20 17Z" }));
    if (face.length > 1) e.append(svg("text", { x: 50, y: 53 }, face[0]), svg("text", { x: 50, y: 92 }, face[1]));
    else e.append(svg("text", { x: 50, y: 81 }, face));
    return e;
  }

  // ---- 盤の組み立て ----
  const cells = [];
  for (let i = 0; i < 81; i++) {
    const b = make("button", "cell");
    b.type = "button";
    b.addEventListener("click", () => tapCell(viewSquare(i)));
    cells.push(b);
  }
  $("board").append(...cells);
  const flipped = () => game && game.me === S.WHITE;
  /** 画面上の位置（左上から0〜80）と盤のマスの対応。後手を持つときは盤を回す。 */
  function viewSquare(i) {
    const r = (i / 9) | 0, c = i % 9;
    return flipped() ? S.square(c + 1, 9 - r) : S.square(9 - c, r + 1);
  }
  function viewXY(s) {
    const x = 9 - S.FILE[s], y = S.RANK[s] - 1;
    return flipped() ? [8 - x, 8 - y] : [x, y];
  }

  const myTurn = () => game && !game.result && !game.idle && pos.turn === game.me;
  const showMarks = () => !demo && myTurn() && hint && game.hint !== "none" && (game.hint === "always" || asked);
  const movesFrom = (sl) => legal.filter((m) => (sl.drop ? S.moveDrop(m) === sl.drop : !S.moveDrop(m) && S.moveFrom(m) === sl.from));
  const rank4 = ["best", "good", "soso", "bad"];
  const bestGrade = (ms) => rank4[Math.min(...ms.map((m) => rank4.indexOf(hint.grades.get(m) ?? "bad")))];

  function render() {
    const me = game.me, marks = showMarks(), v = demo ? demo.pos : pos;
    const targets = new Map();
    if (sel && !demo) for (const m of movesFrom(sel)) targets.set(S.moveTo(m), [...(targets.get(S.moveTo(m)) || []), m]);
    const reach = peek && !demo ? new Set(pos.reach(peek)) : new Set();
    const glow = new Set(), glowHand = new Set();
    if (marks && !sel) {
      for (const [m, g] of hint.grades) if (g === "best") S.moveDrop(m) ? glowHand.add(S.moveDrop(m)) : glow.add(S.moveFrom(m));
    }
    const danger = new Set(marks && !sel ? Advice.hanging(pos, me) : []);
    const last = demo ? demo.moves[demo.i - 1] : game.moves.at(-1), checked = v.inCheck() ? v.kings[v.turn] : 0;
    const candTo = cand ? S.moveTo(cand.move) : 0;

    cells.forEach((b, i) => {
      const s = viewSquare(i), p = v.board[s], foe = p && p >> 4 !== me, ms = targets.get(s);
      const cls = ["cell"];
      if (last && s === S.moveTo(last)) cls.push("last");
      if (s === checked) cls.push("in-check");
      if (sel && !demo && sel.from === s) cls.push("sel");
      if (s === candTo && !demo) cls.push("cand");
      if (ms) cls.push("legal");
      if (ms && p) cls.push("take");
      if (reach.has(s) || s === peek) cls.push("reach");
      if (glow.has(s)) cls.push("glow");
      if (danger.has(s)) cls.push("danger");
      b.className = cls.join(" ");
      const kids = p ? [pieceEl(p & 15, foe)] : [];
      if (ms) kids.push(marks ? markEl(bestGrade(ms)) : make("b", "mark dot"));
      b.replaceChildren(...kids);
      const label = `${S.FILE[s]}${Advice.RANKS[S.RANK[s] - 1]}${p ? ` ${foe ? "あいて" : "じぶん"}の${plain(Advice.NAME[p & 15])}` : ""}`;
      b.setAttribute("aria-label", label + (ms ? `、うごける${marks ? " " + MARK[bestGrade(ms)] : ""}` : ""));
    });

    const nums = [9, 8, 7, 6, 5, 4, 3, 2, 1];
    $("files").replaceChildren(...(flipped() ? [...nums].reverse() : nums).map((n) => make("span", "", String(n))));
    $("ranks").replaceChildren(...(flipped() ? [...Advice.RANKS].reverse() : [...Advice.RANKS]).map((n) => make("span", "", n)));
    renderHand($("hand-mine"), me, glowHand);
    renderHand($("hand-enemy"), me ^ 1, null);
    renderTips(); renderPanel(); renderFoe(); renderGraph();
    $("board").classList.toggle("demo", !!demo);

    $("turn").textContent = demo ? "さいせい中" : game.result ? "おわり" : myTurn() ? "じぶんの ばん" : "あいてが かんがえちゅう";
    $("legend").hidden = game.hint === "none";
    $("btn-hint").hidden = game.hint === "none";
    $("btn-hint").disabled = !!demo || !myTurn() || !hint?.final;
    $("btn-hint").textContent = myTurn() && !hint?.final ? "かんがえちゅう…" : asked ? "とじる" : "おしえて";
    $("btn-undo").disabled = !!demo || !canUndo();
  }

  function renderHand(el, c, glowHand) {
    const kids = [];
    for (let t = S.HI; t >= S.FU; t--) {
      const n = (demo ? demo.pos : pos).hands[c][t];
      if (!n) continue;
      const mine = c === game.me, b = make(mine ? "button" : "div", "held");
      if (mine) { b.type = "button"; b.addEventListener("click", () => tapHand(t)); }
      if (sel?.drop === t && mine && !demo) b.classList.add("sel");
      if (glowHand?.has(t)) b.classList.add("glow");
      b.setAttribute("aria-label", `もちごま ${plain(Advice.NAME[t])} ${n}まい`);
      b.append(pieceEl(t, !mine));
      if (n > 1) b.append(make("span", "num", String(n)));
      kids.push(b);
    }
    el.replaceChildren(...(kids.length ? kids : [make("span", "none", c === game.me ? "じぶんの もちごま（まだ ないよ）" : "あいての もちごま（まだ ないよ）")]));
  }

  // ---- 1手の解説 ----
  /** 100% と 0% は、詰みが見つかったときだけ使う。 */
  const percent = (w) => `${w === 1 ? 100 : w === 0 ? 0 : Math.min(99, Math.max(1, Math.round(w * 100)))}%`;
  /** 解説の本体。e は hint.moves の要素。深い解析（deepen）が終わるまでは、分かっている分だけを出す。 */
  function explain(e) {
    const g = hint.grades.get(e.move) ?? "bad", good = g === "best" || g === "good", rows = [];
    const second = hint.moves[1], w = S.winRate(e.score), top = S.winRate(hint.moves[0].score);
    if (good) {
      e.why = e.why ?? Advice.whyGood(pos, e); // 描き直すたびに計算しないよう、結果を残しておく
      // 「ねらい」「よみ」の行と同じ内容は省く
      const why = e.why.filter((t) => !(e.aim && t.startsWith("つぎに あいての")) && !(e.story?.mate && /^\d/.test(t)));
      if (why.length) rows.push(["いみ", why.slice(0, 2).join("。")]);
      if (e === hint.moves[0] && second && !second.bound && top - S.winRate(second.score) >= 0.15) rows.push(["だいじ", "ここは この {手|て}が とても だいじ。ほかの {手|て}だと、かちやすさが 大きく 下がるよ"]);
      if (e.aim) rows.push(["ねらい", `あいてが 気づかなければ、つぎに「${e.aim.label}」から ${e.aim.what} ねらいが あるよ`]);
      if (e.answer) rows.push(["うけ", e.answer]);
    } else {
      e.bad = e.bad ?? Advice.whyBad(pos, e);
      rows.push([g === "bad" ? "あぶない" : "いまいち", e.bad]);
    }
    const mating = Math.abs(e.score) > S.MATE_BOUND; // 詰みがあるのに読み筋が途中で切れているときは、途中の損得を言わない
    if (e.story && (e.story.mate ? e.story.plies > 1 : !mating)) rows.push(["よみ", (e.story.mate ? "" : `${e.story.plies}{手|て} さきまで よんだよ。`) + Story.tell(e.story, good)]);
    const dl = make("dl", "why");
    for (const [k, t] of rows) dl.append(make("dt", "", k), make("dd", "", t + (/[！？…]$/.test(t) ? "" : "。")));
    if (!e.deep) dl.append(make("dt", "", "よみ"), make("dd", "wait", "もっと さきを よんでいるよ…"));
    const rate = make("span", "rate", `かちやすさ ${percent(w)}${top - w >= 0.03 ? `（いちばん いい {手|て}より ${Math.round((top - w) * 100)}% 下がる）` : ""}`);
    return { g, dl, rate };
  }
  function buttons(...list) {
    const row = make("div", "mini");
    for (const [text, cls, fn] of list) {
      const b = make("button", cls, text);
      b.type = "button"; b.addEventListener("click", fn); row.append(b);
    }
    return row;
  }
  const lineButton = (e) => (e.line?.length ? [["▶ さきを ばんで みる", "", () => startDemo("line", pos.key(), [e.move, ...e.line.slice(0, 7)], 1)]] : []);

  /** 盤のすぐ下の欄：再生中の操作 ＞ 指す前の解説 ＞ ひとこと、の順で出す。 */
  function renderPanel() {
    const box = $("message");
    box.className = "message";
    if (demo) {
      const n = demo.moves.length, m = demo.moves[demo.i - 1], mine = demo.i && demo.before.turn === game.me;
      const g = demo.kind === "game" ? game.grades[demo.i - 1] : null;
      const head = make("p", "head");
      if (g) head.append(markEl(g));
      head.append(make("strong", "", demo.i ? `${demo.i}{手|て}め ${mine ? "じぶん" : "あいて"} ${Advice.notation(demo.before, m)}` : "はじめの ばめん"), make("span", "rate", `${demo.i} / ${n}`));
      box.replaceChildren(head, make("p", "", demo.text), buttons(["◀ まえ", "", () => moveDemo(-1)], ["つぎ ▶", "primary", () => moveDemo(1)], ["おわる", "", endDemo]));
      const [prev, next] = box.querySelectorAll("button");
      prev.disabled = demo.i <= (demo.kind === "line" ? 1 : 0); next.disabled = demo.i >= n;
      box.classList.add("card");
    } else if (cand && myTurn()) {
      const head = make("p", "head"), e = cand;
      const act = [["この {手|て}を さす", "primary", () => play(e.move)], ["やめる", "", () => { cand = null; render(); }]];
      if (e.score === undefined || !hint) {
        head.append(make("strong", "", Advice.notation(pos, e.move)));
        box.replaceChildren(head, make("p", "wait", "しらべているよ…"), buttons(...act));
      } else {
        const { g, dl, rate } = explain(e);
        head.append(markEl(g), make("strong", "", Advice.notation(pos, e.move)), rate);
        box.replaceChildren(head, dl, buttons(...act, ...lineButton(e)));
      }
      box.classList.add("card");
    } else box.replaceChildren(...(note.g ? [markEl(note.g)] : []), make("span", "", note.text));
  }
  function renderFoe() {
    const show = foeThreat && showMarks() && !cand;
    $("foe").hidden = !show;
    if (show) $("foe").replaceChildren(make("b", "", "あいての ねらい"), make("span", "", `ほうっておくと「${foeThreat.label}」から ${foeThreat.what} つもりだよ`));
  }

  // ---- 「おしえて」：強い手を3つまで矢印と理由で見せる ----
  const topMoves = () => (hint ? hint.moves.filter((e) => hint.grades.get(e.move) === "best").slice(0, 3) : []);
  function renderTips() {
    const open = asked && !demo && !cand && myTurn() && hint;
    $("tips").hidden = !open;
    $("arrows").replaceChildren();
    if (!open) return;
    const list = topMoves();
    $("tips").replaceChildren(...list.map((e, i) => {
      const li = make("li", focusTip === i ? "on" : ""), head = make("button", "head"), { dl, rate } = explain(e);
      head.type = "button";
      head.setAttribute("aria-expanded", String(focusTip === i));
      head.append(make("b", `mark no n${i + 1}`, String(i + 1)), make("strong", "", Advice.notation(pos, e.move)), rate);
      head.addEventListener("click", () => { focusTip = focusTip === i ? -1 : i; render(); });
      li.append(head);
      if (focusTip === i) li.append(dl, buttons(["この {手|て}を さす", "primary", () => play(e.move)], ...lineButton(e)));
      return li;
    }));
    [...list].reverse().forEach((e, k) => {
      const i = list.length - 1 - k;
      if (sel) return; // 駒を選んだあとは、印が見えるよう矢印を消す
      const m = e.move, g = svg("g", { class: `n${i + 1}` });
      const [x2, y2] = viewXY(S.moveTo(m)).map((v) => v + 0.5);
      let bx = x2, by = y2;
      if (!S.moveDrop(m)) {
        const [x1, y1] = viewXY(S.moveFrom(m)).map((v) => v + 0.5);
        const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
        const ex = x2 - ux * 0.3, ey = y2 - uy * 0.3;
        g.append(svg("line", { class: "shaft", x1, y1, x2: ex, y2: ey }));
        g.append(svg("path", { d: `M${x2 + ux * 0.05} ${y2 + uy * 0.05}L${ex - uy * 0.2} ${ey + ux * 0.2}L${ex + uy * 0.2} ${ey - ux * 0.2}Z`, stroke: "none" }));
        // 同じ駒の矢印が重なるため、番号は根元ではなく先の横に置く
        bx = x2 - uy * 0.3 - ux * 0.05; by = y2 + ux * 0.3 - uy * 0.05;
      }
      g.append(svg("circle", { cx: bx, cy: by, r: 0.21, stroke: "none" }), svg("text", { x: bx, y: by + 0.12 }, String(i + 1)));
      $("arrows").append(g);
    });
  }

  // ---- 手順の再生（読み筋と、これまでの対局のふりかえり） ----
  function startDemo(kind, from, moves, i) { demo = { kind, start: from, moves: [...moves], i }; showDemo(); }
  function moveDemo(d) { demo.i = Math.max(0, Math.min(demo.moves.length, demo.i + d)); showDemo(); }
  function endDemo() { demo = null; render(); }
  function showDemo() {
    demo.pos = new S.Position(demo.start);
    for (const m of demo.moves.slice(0, demo.i)) { demo.before = demo.pos; demo.pos.make(m); }
    demo.before = new S.Position(demo.start);
    for (const m of demo.moves.slice(0, Math.max(0, demo.i - 1))) demo.before.make(m);
    demo.text = demo.i ? Story.step(demo.before, demo.moves[demo.i - 1], game.me) : "ここから はじまったよ";
    render();
  }

  // ---- 優勢グラフ（かちやすさの移り変わり） ----
  let hover = -1;
  function setEval(ply, w) { game.evals[ply] = w === 0 || w === 1 ? w : Math.min(0.999, Math.max(0.001, Math.round(w * 1000) / 1000)); renderGraph(); }
  function renderGraph() {
    const box = $("graph"), wide = box.clientWidth, H = 96, pad = 6;
    if (!wide || !game) return;
    const pts = game.evals.flatMap((w, i) => (w == null ? [] : [[i, w]]));
    const span = Math.max(40, game.moves.length + 4), x = (i) => pad + (i / span) * (wide - pad * 2 - 34), y = (w) => pad + (1 - w) * (H - pad * 2);
    const el = svg("svg", { width: wide, height: H, viewBox: `0 0 ${wide} ${H}` }), mid = y(0.5);
    const clip = (id, top, h) => { const c = svg("clipPath", { id }); c.append(svg("rect", { x: 0, y: top, width: wide, height: h })); return c; };
    el.append(clip("g-up", 0, mid), clip("g-down", mid, H - mid));
    if (pts.length) {
      const path = pts.map(([i, w], k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(w).toFixed(1)}`).join("");
      const area = `${path}L${x(pts.at(-1)[0])} ${mid}L${x(pts[0][0])} ${mid}Z`;
      el.append(svg("path", { d: area, class: "mine", "clip-path": "url(#g-up)" }), svg("path", { d: area, class: "foe", "clip-path": "url(#g-down)" }));
      el.append(svg("line", { class: "mid", x1: 0, x2: wide, y1: mid, y2: mid }), svg("path", { d: path, class: "curve" }));
      game.grades.forEach((g, i) => { if (g === "bad" && game.evals[i + 1] != null) el.append(svg("circle", { class: "miss", cx: x(i + 1), cy: y(game.evals[i + 1]), r: 4.5 })); });
      const [li, lw] = pts.at(-1);
      el.append(svg("circle", { class: "end", cx: x(li), cy: y(lw), r: 4.5 }), svg("text", { x: x(li) + 8, y: Math.min(H - 6, Math.max(14, y(lw) + 5)) }, percent(lw)));
      const mark = demo?.kind === "game" ? demo.i : hover;
      if (game.evals[mark] != null) el.append(svg("line", { class: "cross", x1: x(mark), x2: x(mark), y1: 0, y2: H }), svg("circle", { class: "end", cx: x(mark), cy: y(game.evals[mark]), r: 4.5 }));
    } else el.append(svg("line", { class: "mid", x1: 0, x2: wide, y1: mid, y2: mid }));
    box.replaceChildren(el);
    box.at = (px) => pts.reduce((b, [i]) => (Math.abs(x(i) - px) < Math.abs(x(b) - px) ? i : b), pts[0]?.[0] ?? -1);
    const w = pts.at(-1)?.[1] ?? 0.5;
    $("balance-fill").style.width = `${Math.round(4 + w * 92)}%`;
    $("balance").setAttribute("aria-label", w > 0.6 ? "じぶんが ゆうり" : w < 0.4 ? "あいてが ゆうり" : "おなじくらい");
    box.setAttribute("aria-label", `ゆうせい グラフ。いまの かちやすさは ${percent(w)}`);
    const tip = $("graph-tip");
    tip.hidden = hover < 0 || game.evals[hover] == null;
    if (!tip.hidden) {
      tip.textContent = `${hover ? `${hover}手め` : "はじめ"}　かちやすさ ${percent(game.evals[hover])}`;
      tip.style.left = `${Math.min(wide - 150, Math.max(0, x(hover) - 70))}px`;
    }
  }
  const pointAt = (ev) => $("graph").at?.(ev.clientX - $("graph").getBoundingClientRect().left) ?? -1;
  $("graph").addEventListener("pointermove", (ev) => { hover = pointAt(ev); renderGraph(); });
  $("graph").addEventListener("pointerleave", () => { hover = -1; renderGraph(); });
  $("graph").addEventListener("click", (ev) => { const i = pointAt(ev); if (i >= 0) review(i); });
  $("graph").addEventListener("keydown", (ev) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (d) { hover = Math.max(0, Math.min(game.moves.length, (hover < 0 ? game.moves.length : hover) + d)); renderGraph(); ev.preventDefault(); }
    if (ev.key === "Enter" && hover >= 0) review(hover);
  });
  addEventListener("resize", renderGraph);
  function review(i) { if (game.moves.length) startDemo("game", game.start, game.moves, i); }

  // ---- 操作 ----
  function tapCell(s) {
    if (demo || !myTurn()) return;
    if (cand && S.moveTo(cand.move) === s) return play(cand.move); // もう一度さわったら指す
    cand = null;
    const p = pos.board[s], mine = p && p >> 4 === game.me;
    if (sel) {
      const ms = movesFrom(sel).filter((m) => S.moveTo(m) === s);
      if (ms.length === 1) return choose(ms[0]);
      if (ms.length === 2) return choosePromotion(ms);
      if (sel.from === s) { sel = null; say("どの こまを うごかす？"); return render(); }
      if (!mine) { say(Advice.whyIllegal(pos, sel, s)); return render(); }
    }
    sel = null; peek = 0;
    if (mine) {
      sel = { from: s };
      const t = p & 15, n = movesFrom(sel).length;
      say(n ? `${Advice.NAME[t]}は ${Advice.HOW[t]} うごけるよ` : pos.inCheck() ? "{王手|おうて}されているよ！ {王|おう}さまを まもれる こまを さがそう" : `この ${Advice.NAME[t]}は いま うごけないよ`);
    } else if (p) {
      peek = s;
      say(`あいての ${Advice.NAME[p & 15]}が うごける ばしょだよ`);
    }
    render();
  }
  function tapHand(t) {
    if (demo || !myTurn()) return;
    cand = null;
    const same = sel?.drop === t;
    sel = same ? null : { drop: t }; peek = 0;
    say(same ? "どの こまを うごかす？" : movesFrom(sel).length ? `もちごまの ${Advice.NAME[t]}を どこに うつ？` : `いま ${Advice.NAME[t]}を うてる ばしょは ないよ`);
    render();
  }

  function choosePromotion(ms) {
    const t = pos.board[S.moveFrom(ms[0])] & 15;
    $("promote").replaceChildren(...[...ms].sort((a, b) => S.movePromo(b) - S.movePromo(a)).map((m) => {
      const up = S.movePromo(m), b = make("button");
      b.type = "button";
      b.append(pieceEl(up ? t | 8 : t, false), up ? "なる" : "ならない");
      if (showMarks()) b.append(markEl(hint.grades.get(m) ?? "bad"));
      b.addEventListener("click", () => { $("dlg-promote").close(); choose(m); });
      return b;
    }));
    $("dlg-promote").showModal();
  }

  /** 移動先を選んだとき。設定に応じて、指す前に解説を出す。 */
  function choose(m) {
    if (!cfg.confirm || game.hint === "none" || (game.hint === "button" && !asked)) return play(m);
    cand = hint?.moves.find((e) => e.move === m) ?? { move: m };
    if (hint) addTask(() => deepen(cand?.move === m ? cand : null), true);
    render();
  }

  function play(m) {
    const info = hint?.moves.find((e) => e.move === m), g = info && game.hint !== "none" ? hint.grades.get(m) : null;
    const ply = game.moves.length;
    let text = "";
    if (g) {
      const best = topMoves()[0], good = g === "best" || g === "good";
      text = PRAISE[g] + " " + (good ? (info.why ?? Advice.whyGood(pos, info))[0] : g === "bad" ? Advice.whyBad(pos, info) : "");
      if (good && info.aim) text += `。 つぎは「${info.aim.label}」を ねらおう`;
      if (!good && best) text += `${g === "bad" ? "。" : ""}「${Advice.notation(pos, best.move)}」が よかったよ。${g === "bad" ? "「まった」で やりなおせるよ" : ""}`;
    }
    game.grades[ply] = g;
    push(m);
    if (info) setEval(ply + 1, S.winRate(info.score));
    if (g) say(text, g); else say("あいての ばんだよ");
    next();
  }

  function push(m) { pos.make(m); game.moves.push(m); clack(); afterChange(); }
  /** 局面が変わったときの共通処理。 */
  function afterChange() {
    session++; brain.cancel(); tasks = [];
    legal = pos.legalMoves(); sel = null; peek = 0; hint = null; cand = null; foeThreat = null; asked = false; focusTip = 0;
    save();
  }
  function save() { store.set("game", game); }

  function next() {
    clearTimeout(cpuTimer);
    const end = judge();
    if (end) return finish(end);
    if (myTurn()) study();
    else { cpuStart = performance.now(); cpu.postMessage({ type: "cpu", id: ++cpuId, start: game.start, moves: game.moves, level: game.level }); }
    render();
  }

  // ---- 局面の解析（自分の番のあいだ、少しずつ深くしていく） ----
  /** 点数を付け直した一覧を、点数の高い順に並べて印を付ける。囲う手には少し下駄をはかせる（CASTLE_BONUS）。 */
  function setHint(moves, final) {
    const rank = (e) => e.score + (e.bonus || 0);
    moves.sort((a, b) => rank(b) - rank(a) || a.bound - b.bound);
    hint = { moves, grades: Advice.grade(moves), final };
    if (cand) cand = moves.find((e) => e.move === cand.move) ?? cand;
  }
  async function study() {
    const id = session, ply = game.moves.length, name = await brain.ready, t = TIME[name];
    if (id !== session) return;
    const base = { sfen: game.start, moves: [...game.moves] };
    const live = (score) => { if (id === session) setEval(ply, S.winRate(score)); };

    // 1. すべての手に、ざっと点を付ける
    const wide = await brain.search({ ...base, ms: t.wide, multi: Math.max(2, legal.length) }, live);
    if (!wide || id !== session) return;
    const known = new Map(wide.moves.map((e) => [e.move, e])), worst = Math.min(...wide.moves.map((e) => e.score));
    const all = legal.map((m) => known.get(m) ?? { move: m, score: worst, reply: 0, line: [], bound: true });
    live(wide.moves[0].score);
    setHint(all, false); render();

    const tops = t.tops > 1 && Strategy.calm(pos) ? 6 : t.tops; // 駒組みの間は、囲う手も比べられるよう候補を増やす
    // 2. 上位の手を深く読む。残りの手は、1位との点差を保ったまま並べ直す
    const deep = await brain.search({ ...base, ms: t.top, multi: Math.min(tops, legal.length) }, live);
    if (!deep || id !== session) return;
    const top = deep.moves.slice(0, tops), low = top.at(-1).score, best = top[0].score, before = wide.moves[0].score;
    const rest = all.filter((e) => !top.some((x) => x.move === e.move));
    for (const e of rest) e.score = Math.min(low, best - (before - e.score));
    for (const e of top) if (Strategy.buildsCastle(pos, e.move)) e.bonus = CASTLE_BONUS;
    live(best);
    setHint([...top, ...rest], true); save(); render();

    // 3. 相手のねらいと、上位の手の「その先」を調べる
    addTask(findThreat);
    for (const e of topMoves()) addTask(() => deepen(e));
    if (cand) addTask(() => deepen(cand), true);
  }
  function addTask(f, first = false) {
    tasks[first ? "unshift" : "push"](f);
    if (hint?.final) pump();
  }
  async function pump() {
    const id = session;
    if (pumping === id) return;
    pumping = id;
    while (id === session && tasks.length) { await tasks.shift()(); if (id === session) render(); }
    if (pumping === id) pumping = -1;
  }
  const passed = (p) => { p.makeNull(); return p.key(); };

  /** 相手のねらい：こちらが何もしなかったら、相手はどう指すか。 */
  async function findThreat() {
    const id = session, p = new S.Position(pos.key());
    if (p.inCheck()) return;
    const r = await brain.search({ sfen: passed(p), ms: TIME[brain.name].probe });
    if (!r || id !== session) return;
    const e = r.moves[0];
    foeThreat = Story.threat(p, [e.move, ...e.line], e.score + hint.moves[0].score);
  }

  /** 1つの手について、読み筋・次のねらい・相手のねらいへの受けを調べる。 */
  async function deepen(e) {
    if (!e || e.deep || e.score === undefined) return;
    const id = session, t = TIME[brain.name], me = game.me, alive = (r) => r && id === session;
    if (!topMoves().includes(e)) {
      const r = await brain.search({ sfen: game.start, moves: [...game.moves], ms: t.one, only: [e.move] });
      if (!alive(r)) return;
      const x = r.moves[0];
      Object.assign(e, { score: Math.min(x.score, hint.moves[0].score), line: x.line, reply: x.reply, bound: false, why: undefined, bad: undefined });
      setHint(hint.moves, true);
    }
    const p = new S.Position(pos.key());
    e.story = Story.outcome(p, [e.move, ...e.line], me);
    p.make(e.move);
    if (p.hasLegalMove()) {
      if (foeThreat && ["best", "good"].includes(hint.grades.get(e.move))) {
        const label = foeThreat.label;
        if (!p.legalMoves().includes(foeThreat.move)) e.answer = `あいての ねらいの「${label}」を できなく するよ`;
        else {
          const q = new S.Position(p.key());
          q.make(foeThreat.move);
          if (q.hasLegalMove()) {
            const r = await brain.search({ sfen: q.key(), ms: t.probe });
            if (!alive(r)) return;
            const x = r.moves[0], o = Story.outcome(q, [x.move, ...x.line], me);
            if (o && o.mate !== "foe" && o.net > -80) e.answer = `あいてが「${label}」と ねらってきても、「${Advice.notation(q, x.move)}」で だいじょうぶ`;
          }
        }
      }
      if (!p.inCheck()) {
        const r = await brain.search({ sfen: passed(p), ms: t.probe });
        if (!alive(r)) return;
        const x = r.moves[0];
        e.aim = Story.threat(p, [x.move, ...x.line], x.score - e.score);
      }
    }
    e.deep = true;
  }

  cpu.onmessage = ({ data }) => {
    if (data.id !== cpuId || !game || game.result) return;
    cpuTimer = setTimeout(() => {
      const text = `あいては ${Advice.notation(pos, data.move)}`, ply = game.moves.length;
      const cap = pos.board[S.moveTo(data.move)] & 15, plan = game.hint === "none" ? "" : Advice.foePlan(pos, data.move);
      const missed = note.g === "bad" && !cap; // 直前の「もったいない」は、まった できるよう残す
      game.grades[ply] = null;
      push(data.move);
      if (pos.inCheck()) say(`${text}。 {王手|おうて}だよ！ ${plan || "{王|おう}さまを まもろう"}`);
      else if (!missed) say(`${text}${cap ? `（${Advice.NAME[cap]}を とられた）` : ""}。 ${plan || "どの こまを うごかす？"}`);
      next();
    }, Math.max(0, CPU_MIN_MS - (performance.now() - cpuStart)));
  };
  cpu.onerror = (e) => { console.error(e); say("けいさんで こまったことが おきたよ。ページを よみこみなおしてね"); };
  /** 相手の思考を止める（待った・投了・新しい対局）。 */
  function stopCpu() { clearTimeout(cpuTimer); cpu.postMessage({ type: "stop", id: ++cpuId }); }

  // ---- 終局 ----
  function judge() {
    const loser = pos.turn;
    if (!legal.length) return { winner: loser ^ 1, why: pos.inCheck() ? "つみ" : "うごける こまが ない" };
    // 千日手：同一局面が4回。その間ずっと王手をかけ続けていた側は負け
    const p = new S.Position(game.start), seen = [[p.key(), false]];
    for (const m of game.moves) { p.make(m); seen.push([p.key(), p.inCheck()]); }
    const now = seen.at(-1)[0], at = seen.flatMap(([k], i) => (k === now ? [i] : []));
    if (at.length >= 4) {
      const loop = seen.slice(at[0] + 1).map(([, c], i) => ({ c, turnAfter: (at[0] + 1 + i) % 2 === (seen.length - 1) % 2 ? loser : loser ^ 1 }));
      for (const side of [0, 1]) {
        const theirs = loop.filter((x) => x.turnAfter === (side ^ 1)); // side が指した直後の局面
        if (theirs.length && theirs.every((x) => x.c)) return { winner: side ^ 1, why: "おなじ {王手|おうて}の くりかえし" };
      }
      return { winner: -1, why: "おなじ きょくめんが 4かい（{千日手|せんにちて}）" };
    }
    if (game.moves.length >= MAX_MOVES) return { winner: -1, why: `${MAX_MOVES}{手|て}まで すすんだ` };
    return null;
  }

  function finish(result) {
    stopCpu(); session++; brain.cancel();
    game.result = result; cand = null; asked = false;
    const won = result.winner === game.me, draw = result.winner < 0;
    if (!game.counted && !draw) {
      const rec = store.get("record", {}), r = (rec[game.level] = rec[game.level] ?? { win: 0, lose: 0 });
      game.counted = won ? "win" : "lose";
      r[game.counted]++;
      store.set("record", rec);
    }
    if (!draw) game.evals[game.moves.length] = won ? 1 : 0;
    save(); render();
    $("end-title").textContent = draw ? "ひきわけ" : won ? "かち！" : "まけ";
    const lv = Levels.get(game.level);
    rich($("end-text"), `${result.why}。 ${game.moves.length}{手|て}${won && game.level < 5 ? `。 つぎは「${Levels.get(game.level + 1).name}」に ちょうせん しよう！` : won ? `。「${lv.name}」に かったよ！` : draw ? "" : "。「まった」で もどって やりなおすことも できるよ"}`);
    const mine = game.grades.filter(Boolean);
    $("end-score").replaceChildren(...(mine.length ? rank4.map((g) => { const li = make("li"); li.append(markEl(g), String(mine.filter((x) => x === g).length)); return li; }) : []));
    // いちばん形勢を損ねた自分の手
    const first = new S.Position(game.start).turn, ev = game.evals;
    let turning = 0, drop = 0.15;
    for (let n = 1; n <= game.moves.length; n++) {
      if ((first ^ ((n - 1) & 1)) === game.me && ev[n - 1] != null && ev[n] != null && ev[n - 1] - ev[n] > drop) { drop = ev[n - 1] - ev[n]; turning = n; }
    }
    $("end-turn").hidden = !turning;
    $("end-turn").onclick = () => { $("dlg-end").close(); review(turning); };
    say(`${$("end-title").textContent} ${result.why}。 グラフを さわると、その ばめんを みられるよ`);
    $("dlg-end").showModal();
  }

  // ---- まった ----
  function undoTarget() {
    // 自分が最後に指した手の直前まで戻す
    const first = new S.Position(game.start).turn;
    for (let n = game.moves.length - 1; n >= 0; n--) if ((first ^ (n & 1)) === game.me) return n;
    return -1;
  }
  const canUndo = () => !!game && undoTarget() >= 0;
  function undo() {
    if (!canUndo()) return;
    stopCpu();
    const n = undoTarget();
    while (game.moves.length > n) { pos.unmake(); game.moves.pop(); }
    game.grades.length = n; game.evals.length = n; game.result = null;
    if (game.counted) { // 終局後に戻した場合は、成績への加算を取り消す
      const rec = store.get("record", {}), r = rec[game.level];
      if (r?.[game.counted]) { r[game.counted]--; store.set("record", rec); }
      game.counted = null;
    }
    afterChange();
    say("もどしたよ。 どの こまを うごかす？");
    next();
  }

  // ---- 開始・再開 ----
  function start() {
    const h = HANDICAPS.find((x) => x.id === cfg.handicap) || HANDICAPS[0];
    const me = h.id === "none" ? cfg.side : S.BLACK;
    load({ start: h.sfen, moves: [], me, level: cfg.level, hint: cfg.hint, grades: [], evals: [], result: null });
    say(pos.turn === me ? "よろしくおねがいします！ うごかしたい こまを さわってね" : "よろしくおねがいします！ あいてから はじめるよ");
    next();
  }
  function load(g) {
    stopCpu(); demo = null; hover = -1;
    game = g; game.evals = game.evals ?? []; pos = new S.Position(g.start);
    for (const m of g.moves) pos.make(m);
    afterChange();
  }

  function openMenu() {
    const rec = store.get("record", {});
    $("levels").querySelectorAll("label").forEach((l) => l.remove());
    for (const lv of Levels.LEVELS) {
      const l = make("label"), i = make("input");
      i.type = "radio"; i.name = "level"; i.value = lv.id; i.checked = lv.id === cfg.level;
      l.append(i, make("strong", "", lv.name), make("small", "", lv.note));
      if (rec[lv.id]) l.append(make("em", "", `${rec[lv.id].win}かち ${rec[lv.id].lose}まけ`));
      $("levels").append(l);
    }
    $("handicaps").replaceChildren(...HANDICAPS.map((h) => {
      const l = make("label"), i = make("input");
      i.type = "radio"; i.name = "handicap"; i.value = h.id; i.checked = h.id === cfg.handicap;
      l.append(i, make("span", "", h.name));
      return l;
    }));
    const f = $("form-start");
    f.elements.side.value = String(cfg.side); f.elements.hint.value = cfg.hint; f.elements.sound.checked = cfg.sound; f.elements.confirm.checked = cfg.confirm;
    syncSide();
    const playing = game && !game.result && game.moves.length > 0;
    $("btn-resume").hidden = !playing; $("btn-resign").hidden = !playing;
    $("dlg-start").returnValue = "";
    $("dlg-start").showModal();
  }
  function syncSide() {
    $("fs-side").hidden = $("form-start").elements.handicap.value !== "none";
    for (const l of $("levels").querySelectorAll("label")) l.classList.toggle("on", l.querySelector("input").checked);
  }
  $("form-start").addEventListener("change", syncSide);
  brain.ready.then((name) => { $("engine").textContent = name === "yaneuraou" ? "おすすめ：つよい エンジン" : "おすすめ：かんたん エンジン（つよい エンジンが うごきません）"; });
  $("dlg-start").addEventListener("close", () => {
    const f = $("form-start").elements, act = $("dlg-start").returnValue;
    cfg.hint = f.hint.value; cfg.sound = f.sound.checked; cfg.confirm = f.confirm.checked;
    if (act === "start") {
      cfg.level = +f.level.value; cfg.handicap = f.handicap.value; cfg.side = +f.side.value;
      store.set("cfg", cfg);
      return start();
    }
    store.set("cfg", cfg);
    if (game.idle) return start(); // 起動直後にダイアログを閉じた場合
    game.hint = cfg.hint; // 印の出し方は、対局の途中でも変えられる
    if (act === "resign" && !game.result) return finish({ winner: game.me ^ 1, why: "まけました" });
    save(); render();
  });

  $("btn-hint").addEventListener("click", () => {
    asked = !asked; sel = null; peek = 0; cand = null; focusTip = 0;
    if (asked) say("つよい {手|て}は これだよ。 ばんごうを さわると くわしく みられるよ");
    else say("どの こまを うごかす？");
    render();
  });
  $("btn-undo").addEventListener("click", undo);
  $("btn-menu").addEventListener("click", openMenu);
  $("end-again").addEventListener("click", () => { $("dlg-end").close(); start(); });
  $("end-menu").addEventListener("click", () => { $("dlg-end").close(); openMenu(); });
  $("end-look").addEventListener("click", () => $("dlg-end").close());

  const saved = store.get("game", null);
  if (saved && !saved.result && saved.moves?.length) {
    load(saved);
    say("まえの つづきから はじめるよ");
    next();
  } else {
    game = { start: S.START, moves: [], me: 0, level: cfg.level, hint: cfg.hint, grades: [], evals: [], result: null, idle: true };
    legal = pos.legalMoves(); render(); openMenu();
  }
})();
