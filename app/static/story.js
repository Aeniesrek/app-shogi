/*
 * 読み筋（お互いの最善手順）を盤の上で進め、「何手か先で何が起きるか」を文章にする。
 * 駒の損得・成り・詰み・囲いの完成は、実際に駒を動かして数えた結果だけを書く。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"), require("./strategy.js"), require("./advice.js"));
  else root.Story = factory(root.Shogi, root.Strategy, root.Advice);
})(typeof self !== "undefined" ? self : this, function (S, Strategy, Advice) {
  "use strict";
  const { NAME } = Strategy;
  const MAX_PLIES = 9; // これより先の読み筋は当たりにくいため、説明には使わない
  const typeAt = (pos, s) => pos.board[s] & 15;

  /** 手番側に、すぐ得をする駒取りが残っていないか。 */
  function settled(pos) {
    if (pos.inCheck()) return false;
    return !pos.legalMoves().some((m) => typeAt(pos, S.moveTo(m)) && pos.see(m) >= 100);
  }

  /**
   * moves を最初から進め、駒の取り合いが一段落したところまでの結果を返す。
   * 一段落する場所が無ければ null。got / lost は side から見て取った駒・取られた駒の駒種。
   */
  function outcome(pos, moves, side) {
    const got = [], lost = [], born = new Map(); // born: 手順中に成った駒の位置 → 駒種
    const events = [], plan = []; // events: 駒を取った手 / plan: side の、この先の手
    let made = 0, result = null;
    const hadCastle = [Strategy.castleOf(pos, side), Strategy.castleOf(pos, side ^ 1)];
    const line = moves.slice(0, MAX_PLIES);
    for (let i = 0; i < line.length; i++) {
      const m = line[i];
      if (!pos.legalMoves().includes(m)) break;
      const mover = pos.turn, to = S.moveTo(m), from = S.moveFrom(m), cap = typeAt(pos, to);
      const label = Advice.notation(pos, m);
      if (cap) { (mover === side ? got : lost).push(cap); born.delete(to); events.push({ ply: i + 1, mine: mover === side, type: cap, label }); }
      else if (mover === side && i) plan.push(label);
      if (!S.moveDrop(m) && born.has(from)) { born.set(to, born.get(from)); born.delete(from); }
      pos.make(m); made++;
      if (S.movePromo(m)) born.set(to, typeAt(pos, to));
      if (!pos.hasLegalMove()) { result = { mate: mover === side ? "side" : "foe", plies: i + 1, got: [], lost: [], born: [], foeBorn: [], events: [], plan: [] }; break; }
      const next = line[i + 1];
      const calm = next !== undefined && !cap && !typeAt(pos, S.moveTo(next)) && !pos.inCheck();
      if (calm || settled(pos)) {
        const alive = (c) => [...born].filter(([s]) => pos.board[s] >> 4 === c).map(([, t]) => t);
        const castle = Strategy.castleOf(pos, side);
        result = {
          plies: i + 1, got: [...got], lost: [...lost], born: alive(side), foeBorn: alive(side ^ 1),
          events: [...events], plan: [...plan], calm: Strategy.calm(pos),
          castle: castle && castle.id !== hadCastle[0]?.id ? castle.id : null,
        };
      }
    }
    while (made--) pos.unmake();
    return result && balance(result);
  }

  /** 同じ駒どうしの交換を打ち消し、残りの損得を計算する。 */
  function balance(o) {
    const swaps = [], lost = [...o.lost], got = [];
    for (const t of o.got) {
      const i = lost.findIndex((x) => S.baseType(x) === S.baseType(t));
      if (i >= 0) { swaps.push(S.baseType(t)); lost.splice(i, 1); } else got.push(t);
    }
    const sum = (list) => list.reduce((n, t) => n + S.CAPTURE_VAL[t], 0);
    return { ...o, swaps, got, lost, net: sum(got) - sum(lost) };
  }

  /** 駒種の列を「銀と 歩 2まい」の形にする。歩は、ほかに大きな駒があれば省く。 */
  function list(types, max = 3) {
    const count = new Map();
    for (const t of types) count.set(t, (count.get(t) || 0) + 1);
    let keys = [...count.keys()].sort((a, b) => S.CAPTURE_VAL[b] - S.CAPTURE_VAL[a]);
    if (keys.some((t) => t !== S.FU)) keys = keys.filter((t) => t !== S.FU);
    return keys.slice(0, max).map((t) => NAME[t] + (count.get(t) > 1 ? ` ${count.get(t)}まい` : "")).join("と ");
  }

  /** 損得を決めた手（いちばん価値の高い駒を取った手）を「5{手|て}めの「…」で 」の形にする。 */
  function key(o, types, mine) {
    const top = Math.max(...types.map((t) => S.CAPTURE_VAL[t]));
    const e = o.events.find((x) => x.mine === mine && S.CAPTURE_VAL[x.type] === top);
    return !e ? "" : e.ply === 1 ? "この {手|て}で " : `${e.ply}{手|て}めの「${e.label}」で `;
  }

  /** 結果の文章。good … 形勢としては良い手（駒損でも指す価値がある手）か。 */
  function tell(o, good) {
    if (!o) return "";
    if (o.mate) return o.mate === "side" ? `${o.plies}{手|て}で つみに できるよ` : `${o.plies}{手|て}で つまされちゃうよ`;
    const big = o.swaps.filter((t) => t !== S.FU), out = [];
    if (o.got.length && o.lost.length) {
      if (o.net >= 80) out.push(`${list(o.lost)}を わたす かわりに、${key(o, o.got, true)}${list(o.got)}を とれるから とくだよ`);
      else if (o.net <= -80) out.push(`${list(o.got)}を とれるけど、${key(o, o.lost, false)}${list(o.lost)}を とられるよ。${good ? "こまは そんでも、そのぶん いい かたちに なるよ" : "こまの そんだよ"}`);
      else out.push(`${list(o.got)}と ${list(o.lost)}の こうかんで、だいたい おなじ かちだよ`);
    } else if (o.got.length) out.push(o.got.every((t) => t === S.FU) ? `${key(o, o.got, true)}${list(o.got)} とくするよ` : `${key(o, o.got, true)}${list(o.got)}を とれて、こまどくに なるよ`);
    else if (o.lost.length) out.push(`${key(o, o.lost, false)}${list(o.lost)}を とられるよ。${good ? "でも、そのぶん いい かたちに なるよ" : "こまの そんだよ"}`);
    else if (big.length) out.push(`${list(big)}の こうかんに なるよ。こまの そんとくは ないよ`);
    const born = o.born.filter((t) => t === S.UM || t === S.RY || t === S.TO), foe = o.foeBorn.filter((t) => t === S.UM || t === S.RY || t === S.TO);
    if (born.length) out.push(`じぶんの ${list(born)}が できるよ`);
    if (foe.length) out.push(`あいてにも ${list(foe)}を つくられるよ`.replace("にも", born.length ? "にも" : "に"));
    if (o.castle) out.push(`「${Strategy.CASTLE_TEXT[o.castle][0]}」が かんせい するよ`);
    if (!out.length) out.push(o.plan.length ? `${o.calm ? "大きな とりあいは まだ ないよ。" : "大きな こまの そんとくは ないよ。"}このあと ${o.plan.slice(0, 3).map((x) => `「${x}」`).join("")}と ${o.calm ? "くみたてて いこう" : "つづけるよ"}` : "大きな こまの そんとくは ないよ");
    return out.slice(0, 2).join("。");
  }

  /** ねらいの中身を「角を とって、龍を つくる」の形にする。具体的な得が無ければ空文字。 */
  function gainPhrase(o) {
    if (!o) return "";
    if (o.mate) return o.mate === "side" ? `${o.plies}{手|て}で つませる` : "";
    const born = o.born.filter((t) => t === S.UM || t === S.RY || t === S.TO), a = [];
    if (o.net >= 80 && o.got.length) a.push([`${list(o.got, 2)}を とる`, `${list(o.got, 2)}を とって`]);
    if (born.length && o.net > -300) a.push([`${list(born)}を つくる`]);
    return a.map((x, i) => (i < a.length - 1 ? x[1] : x[0])).join("、");
  }

  /**
   * 「何もされなければ次にどうなるか」の説明。
   *   pos  … ねらう側の手番にした局面
   *   gain … 何もされなかった場合に、ねらう側の点数がどれだけ上がるか
   */
  function threat(pos, moves, gain) {
    if (!moves.length || gain < 150) return null;
    const what = gainPhrase(outcome(pos, moves, pos.turn));
    return what ? { move: moves[0], label: Advice.notation(pos, moves[0]), what } : null;
  }

  /** 再生中の1手の説明。me から見た言い方にする。 */
  function step(pos, m, me) {
    if (pos.turn === me) return Advice.whyGood(pos, { move: m, score: 0 }).slice(0, 2).join("。");
    const cap = typeAt(pos, S.moveTo(m)), plan = Advice.foePlan(pos, m);
    pos.make(m);
    const mate = !pos.hasLegalMove();
    pos.unmake();
    if (mate) return "つまされちゃった…";
    return [cap ? `${NAME[cap]}を とられるよ` : "", plan].filter(Boolean).join("。") || "あいての いちばん いい {手|て}だよ";
  }

  return { outcome, tell, gainPhrase, threat, step, settled };
});
