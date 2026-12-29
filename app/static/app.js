/* 画面と対局の進行。ルール・探索は engine.js、評価の文章は advice.js、CPU の強さは levels.js。 */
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
  const HINT_MS = 1500, CPU_MIN_MS = 700, MAX_MOVES = 500;

  // ---- 保存（この端末のブラウザ内だけ） ----
  const store = {
    get(k, d) { try { return JSON.parse(localStorage.getItem("shogi." + k)) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem("shogi." + k, JSON.stringify(v)); } catch { /* 保存できない環境でも遊べるようにする */ } },
  };
  const cfg = Object.assign({ level: 1, handicap: "none", side: 0, hint: "always", sound: true }, store.get("cfg", {}));

  // ---- 対局の状態 ----
  let game = null; // { start, moves, me, level, hint, grades: [手数ごとの評価], result }
  let pos = new S.Position(), legal = [];
  let sel = null; // { from } または { drop }
  let peek = 0; // 動ける場所を見ている相手の駒
  let hint = null; // { moves, grades: Map, final }
  let asked = false, focusTip = -1, jobId = 0, cpuTimer = 0;

  const worker = new Worker("worker.js");
  const ask = (type, extra) => worker.postMessage({ type, id: ++jobId, start: game?.start, moves: game?.moves, ...extra });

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
  function say(text, g) {
    const box = $("message");
    box.replaceChildren(...(g ? [markEl(g)] : []), make("span", "", text));
  }

  // ---- 音 ----
  let audio = null;
  function clack() {
    if (!cfg.sound) return;
    try {
      audio ??= new AudioContext();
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

  const myTurn = () => game && !game.result && pos.turn === game.me;
  const showMarks = () => myTurn() && hint && game.hint !== "none" && (game.hint === "always" || asked);
  const movesFrom = (sl) => legal.filter((m) => (sl.drop ? S.moveDrop(m) === sl.drop : !S.moveDrop(m) && S.moveFrom(m) === sl.from));
  const rank4 = ["best", "good", "soso", "bad"];
  const bestGrade = (ms) => rank4[Math.min(...ms.map((m) => rank4.indexOf(hint.grades.get(m) ?? "bad")))];

  function render() {
    const me = game.me, marks = showMarks();
    const targets = new Map();
    if (sel) for (const m of movesFrom(sel)) targets.set(S.moveTo(m), [...(targets.get(S.moveTo(m)) || []), m]);
    const reach = peek ? new Set(pos.reach(peek)) : new Set();
    const glow = new Set(), glowHand = new Set();
    if (marks && !sel) {
      for (const [m, g] of hint.grades) if (g === "best") S.moveDrop(m) ? glowHand.add(S.moveDrop(m)) : glow.add(S.moveFrom(m));
    }
    const danger = new Set(marks && !sel ? Advice.hanging(pos, me) : []);
    const last = game.moves.at(-1), checked = pos.inCheck() ? pos.kings[pos.turn] : 0;

    cells.forEach((b, i) => {
      const s = viewSquare(i), p = pos.board[s], foe = p && p >> 4 !== me, ms = targets.get(s);
      const cls = ["cell"];
      if (last && s === S.moveTo(last)) cls.push("last");
      if (s === checked) cls.push("in-check");
      if (sel && sel.from === s) cls.push("sel");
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
    renderTips();

    $("turn").textContent = game.result ? "おわり" : myTurn() ? "じぶんの ばん" : "あいてが かんがえちゅう";
    $("legend").hidden = game.hint === "none";
    $("btn-hint").hidden = game.hint === "none";
    $("btn-hint").disabled = !myTurn() || !hint?.final;
    $("btn-hint").textContent = myTurn() && !hint?.final ? "かんがえちゅう…" : asked ? "とじる" : "おしえて";
    $("btn-undo").disabled = !canUndo();
  }

  function renderHand(el, c, glowHand) {
    const kids = [];
    for (let t = S.HI; t >= S.FU; t--) {
      const n = pos.hands[c][t];
      if (!n) continue;
      const mine = c === game.me, b = make(mine ? "button" : "div", "held");
      if (mine) { b.type = "button"; b.addEventListener("click", () => tapHand(t)); }
      if (sel?.drop === t && mine) b.classList.add("sel");
      if (glowHand?.has(t)) b.classList.add("glow");
      b.setAttribute("aria-label", `もちごま ${plain(Advice.NAME[t])} ${n}まい`);
      b.append(pieceEl(t, !mine));
      if (n > 1) b.append(make("span", "num", String(n)));
      kids.push(b);
    }
    el.replaceChildren(...(kids.length ? kids : [make("span", "none", c === game.me ? "じぶんの もちごま（まだ ないよ）" : "あいての もちごま（まだ ないよ）")]));
  }

  // ---- 「おしえて」：強い手を3つまで矢印と理由で見せる ----
  const topMoves = () => (hint ? hint.moves.filter((e) => hint.grades.get(e.move) === "best").slice(0, 3) : []);
  /** 読み筋（お互いに最善を続けたときの手順）。 */
  function lineEl(e) {
    const el = make("span", "line");
    el.append(make("b", "", "このあとの よみ"));
    pos.make(e.move);
    e.line.forEach((m, i) => {
      const foe = i % 2 === 0;
      el.append(make("span", foe ? "foe" : "me", `${foe ? "あいて" : "じぶん"} ${Advice.notation(pos, m)}`));
      pos.make(m);
    });
    for (let i = 0; i <= e.line.length; i++) pos.unmake();
    return el;
  }
  function renderTips() {
    const open = asked && myTurn() && hint;
    $("tips").hidden = !open;
    $("arrows").replaceChildren();
    if (!open) return;
    const list = topMoves();
    $("tips").replaceChildren(...list.map((e, i) => {
      const li = make("li"), b = make("button", focusTip === i ? "on" : "");
      const body = make("span");
      b.type = "button";
      e.why ??= Advice.whyGood(pos, e); // 画面を描き直すたびに計算しないよう、結果を残しておく
      body.append(make("strong", "", Advice.notation(pos, e.move)), ...e.why.map((t) => make("span", "why", t + (/[！？]$/.test(t) ? "" : "。"))));
      if (e.line?.length) body.append(lineEl(e));
      b.append(make("b", `mark no n${i + 1}`, String(i + 1)), body);
      b.addEventListener("click", () => {
        focusTip = focusTip === i ? -1 : i;
        const m = e.move;
        sel = S.moveDrop(m) ? { drop: S.moveDrop(m) } : { from: S.moveFrom(m) };
        peek = 0;
        render();
      });
      li.append(b);
      return li;
    }));
    [...list].reverse().forEach((e, k) => {
      const i = list.length - 1 - k;
      if (sel && focusTip !== i) return; // 駒を選んだあとは、印が見えるよう矢印を減らす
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

  // ---- 操作 ----
  function tapCell(s) {
    if (!myTurn()) return;
    const p = pos.board[s], mine = p && p >> 4 === game.me;
    if (sel) {
      const ms = movesFrom(sel).filter((m) => S.moveTo(m) === s);
      if (ms.length === 1) return play(ms[0]);
      if (ms.length === 2) return choosePromotion(ms);
      if (sel.from === s) { sel = null; say("どの こまを うごかす？"); return render(); }
      if (!mine) { say(Advice.whyIllegal(pos, sel, s)); return; }
    }
    sel = null; peek = 0; focusTip = -1;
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
    if (!myTurn()) return;
    const same = sel?.drop === t;
    sel = same ? null : { drop: t }; peek = 0; focusTip = -1;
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
      b.addEventListener("click", () => { $("dlg-promote").close(); play(m); });
      return b;
    }));
    $("dlg-promote").showModal();
  }

  function play(m) {
    const info = hint?.moves.find((e) => e.move === m), g = info && game.hint !== "none" ? hint.grades.get(m) : null;
    let text = "";
    if (g) {
      text = PRAISE[g];
      const best = topMoves()[0];
      if (g === "best" || g === "good") text += " " + (info.why ?? Advice.whyGood(pos, info))[0];
      if (g === "bad") text += ` ${Advice.whyBad(pos, info)}。`;
      if ((g === "bad" || g === "soso") && best) text += ` 「${Advice.notation(pos, best.move)}」が よかったよ。${g === "bad" ? "「まった」で やりなおせるよ" : ""}`;
    }
    game.grades[game.moves.length] = g;
    push(m);
    if (g) say(text, g); else say("あいての ばんだよ");
    next();
  }

  function push(m) {
    pos.make(m); game.moves.push(m); clack(); afterChange();
  }
  /** 局面が変わったときの共通処理。 */
  function afterChange() {
    legal = pos.legalMoves(); sel = null; peek = 0; hint = null; asked = false; focusTip = -1;
    save();
  }
  function save() { store.set("game", game); }

  function next() {
    clearTimeout(cpuTimer);
    const end = judge();
    if (end) return finish(end);
    if (myTurn()) ask("hint", { timeMs: HINT_MS });
    else { cpuStart = performance.now(); ask("cpu", { level: game.level }); }
    render();
  }
  let cpuStart = 0;

  worker.onmessage = ({ data }) => {
    if (data.id !== jobId || !game || game.result) return;
    if (data.type === "hint") {
      hint = { moves: data.moves, grades: Advice.grade(data.moves), final: data.final };
      const rate = S.winRate(data.moves[0].score);
      $("balance-fill").style.width = `${Math.round(4 + rate * 92)}%`;
      $("balance").setAttribute("aria-label", rate > 0.6 ? "じぶんが ゆうり" : rate < 0.4 ? "あいてが ゆうり" : "おなじくらい");
      render();
    } else if (data.type === "cpu") {
      cpuTimer = setTimeout(() => {
        const text = `あいては ${Advice.notation(pos, data.move)}`;
        const cap = pos.board[S.moveTo(data.move)] & 15, plan = game.hint === "none" ? "" : Advice.foePlan(pos, data.move);
        game.grades[game.moves.length] = null;
        push(data.move);
        const prev = $("message").querySelector(".bad"); // 直前の「もったいない」は、まった できるよう残す
        if (pos.inCheck()) say(`${text}。 {王手|おうて}だよ！ ${plan || "{王|おう}さまを まもろう"}`);
        else if (!prev) say(`${text}${cap ? `（${Advice.NAME[cap]}を とられた）` : ""}。 ${plan || "どの こまを うごかす？"}`);
        next();
      }, Math.max(0, CPU_MIN_MS - (performance.now() - cpuStart)));
    }
  };
  worker.onerror = (e) => { console.error(e); say("けいさんで こまったことが おきたよ。ページを よみこみなおしてね"); };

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
    ask("stop");
    game.result = result;
    const won = result.winner === game.me, draw = result.winner < 0;
    if (!game.counted && !draw) {
      const rec = store.get("record", {}), r = (rec[game.level] ??= { win: 0, lose: 0 });
      game.counted = won ? "win" : "lose";
      r[game.counted]++;
      store.set("record", rec);
    }
    save(); render();
    $("end-title").textContent = draw ? "ひきわけ" : won ? "かち！" : "まけ";
    const lv = Levels.get(game.level);
    rich($("end-text"), `${result.why}。 ${game.moves.length}{手|て}${won && game.level < 5 ? `。 つぎは「${Levels.get(game.level + 1).name}」に ちょうせん しよう！` : won ? `。「${lv.name}」に かったよ！` : draw ? "" : "。「まった」で もどって やりなおすことも できるよ"}`);
    const mine = game.grades.filter(Boolean);
    $("end-score").replaceChildren(...(mine.length ? rank4.map((g) => { const li = make("li"); li.append(markEl(g), String(mine.filter((x) => x === g).length)); return li; }) : []));
    say(`${plain($("end-title").textContent)} ${result.why}`);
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
    ask("stop"); clearTimeout(cpuTimer);
    const n = undoTarget();
    while (game.moves.length > n) { pos.unmake(); game.moves.pop(); }
    game.grades.length = n; game.result = null;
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
    load({ start: h.sfen, moves: [], me, level: cfg.level, hint: cfg.hint, grades: [], result: null });
    $("balance-fill").style.width = "50%";
    say(pos.turn === me ? "よろしくおねがいします！ うごかしたい こまを さわってね" : "よろしくおねがいします！ あいてから はじめるよ");
    next();
  }
  function load(g) {
    ask("stop"); clearTimeout(cpuTimer);
    game = g; pos = new S.Position(g.start);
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
    f.elements.side.value = String(cfg.side); f.elements.hint.value = cfg.hint; f.elements.sound.checked = cfg.sound;
    syncSide();
    const playing = game && !game.result && game.moves.length > 0;
    $("btn-resume").hidden = !playing; $("btn-resign").hidden = !playing;
    $("dlg-start").returnValue = "";
    $("dlg-start").showModal();
  }
  const syncSide = () => { $("fs-side").hidden = $("form-start").elements.handicap.value !== "none"; };
  $("form-start").addEventListener("change", syncSide);
  $("dlg-start").addEventListener("close", () => {
    const f = $("form-start").elements, act = $("dlg-start").returnValue;
    cfg.hint = f.hint.value; cfg.sound = f.sound.checked;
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
    asked = !asked; sel = null; peek = 0; focusTip = -1;
    if (asked) say("つよい {手|て}は これだよ。 ばんごうを さわると うごかせるよ");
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
    game = { start: S.START, moves: [], me: 0, level: cfg.level, hint: cfg.hint, grades: [], result: null, idle: true };
    legal = pos.legalMoves(); render(); openMenu();
  }
})();
