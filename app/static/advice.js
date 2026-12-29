/*
 * エンジンの点数を、子ども向けの評価（◎○△×）と理由の文に変換する。
 * 文中の {漢字|よみ} は、画面側でふりがな付きの表示に変換する。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"));
  else root.Advice = factory(root.Shogi);
})(typeof self !== "undefined" ? self : this, function (S) {
  "use strict";

  const NAME = [
    "", "{歩|ふ}", "{香|きょう}", "{桂馬|けいま}", "{銀|ぎん}", "{金|きん}", "{角|かく}", "{飛車|ひしゃ}", "{王|おう}さま",
    "と{金|きん}", "{成香|なりきょう}", "{成桂|なりけい}", "{成銀|なりぎん}", "", "{馬|うま}", "{龍|りゅう}",
  ];
  const HOW = [
    "", "まえに 1マス", "まえに どこまでも", "まえの ななめに ジャンプ", "まえと ななめに 1マス", "ななめうしろ いがいに 1マス",
    "ななめに どこまでも", "たて・よこに どこまでも", "まわりに 1マス", "{金|きん}と おなじ うごき", "{金|きん}と おなじ うごき",
    "{金|きん}と おなじ うごき", "{金|きん}と おなじ うごき", "", "ななめに どこまでも、まわりに 1マス", "たて・よこに どこまでも、まわりに 1マス",
  ];
  const RANKS = "一二三四五六七八九";
  const GRADES = ["best", "good", "soso", "bad"];

  const typeAt = (pos, s) => pos.board[s] & 15;
  const moverType = (pos, m) => S.moveDrop(m) || typeAt(pos, S.moveFrom(m));

  /**
   * 解析結果（点数の高い順）に評価を付ける。
   *   best ◎ … 最善とほぼ同じ手（最大3つ）／ good ○ ／ soso △ ／ bad × … 大きく損をする手
   * 基準は「勝ちやすさ」の低下量。勝敗がほぼ決まった局面でも、駒を大きく損する手は △ 以下にする。
   */
  function grade(moves) {
    const out = new Map();
    if (!moves.length) return out;
    const top = moves[0].score, w = S.winRate(top), winning = top > S.MATE_BOUND;
    moves.forEach((e, i) => {
      const loss = w - S.winRate(e.score), cp = top - e.score;
      let g;
      if (winning) g = e.score > S.MATE_BOUND && i < 3 ? 0 : e.score > S.MATE_BOUND || loss < 0.1 ? 1 : loss < 0.3 ? 2 : 3;
      else if (i === 0 || (i < 3 && loss <= 0.035 && cp <= 200 && !e.bound)) g = 0;
      else if (loss <= 0.07) g = 1;
      else if (loss <= 0.17) g = 2;
      else g = 3;
      if (!winning && g < 2 && cp >= 450) g = 2;
      out.set(e.move, GRADES[g]);
    });
    return out;
  }

  /** side の駒のうち、相手に取られると損をするもの（歩と玉は除く）。 */
  function hanging(pos, side) {
    const out = [], flip = pos.turn === side;
    if (flip) pos.makeNull();
    for (const s of S.SQUARES) {
      const p = pos.board[s], t = p & 15;
      if (!p || p >> 4 !== side || t === S.OU || t === S.FU) continue;
      if (pos.attackers(s, side ^ 1).some((a) => captureGain(pos, a, s) >= 150)) out.push(s);
    }
    if (flip) pos.unmakeNull();
    return out;
  }
  function captureGain(pos, from, to) {
    const m = S.mkMove(from, to, false);
    // 玉で取る場合は、取り返されるなら取れない
    if (typeAt(pos, from) === S.OU && pos.attackers(to, pos.turn ^ 1).length) return 0;
    return pos.see(m);
  }

  const notation = (pos, m) => {
    const to = S.moveTo(m), drop = S.moveDrop(m);
    return `${S.FILE[to]}${RANKS[S.RANK[to] - 1]} ${NAME[moverType(pos, m)]}${drop ? "を うつ" : S.movePromo(m) ? " なる" : ""}`;
  };

  /** 良い手の理由。大事なものから順に最大2つ。 */
  function whyGood(pos, e) {
    const m = e.move, me = pos.turn, to = S.moveTo(m), from = S.moveFrom(m), drop = S.moveDrop(m);
    const type = moverType(pos, m), name = NAME[type], captured = pos.board[to] & 15;
    const checked = pos.inCheck(), gain = pos.see(m), before = hanging(pos, me);
    const kingOld = pos.kings[me];
    const out = [];

    pos.make(m);
    const check = pos.inCheck(), mate = check && !pos.hasLegalMove();
    const after = mate ? [] : hanging(pos, me);
    pos.makeNull();
    const seen = mate ? [] : pos.reach(to).filter((s) => pos.board[s] && typeAt(pos, s) !== S.OU && typeAt(pos, s) !== S.FU && captureGain(pos, to, s) >= 150);
    pos.unmakeNull();
    const targets = seen.map((s) => typeAt(pos, s)).sort((a, b) => S.VAL[b] - S.VAL[a]);
    const safe = !after.includes(to);
    pos.unmake();

    if (mate) return ["これで つみ！ {勝|か}ちだよ！"];
    if (e.score > S.MATE_BOUND) out.push("このまま あいての {王|おう}さまを つませられるよ");
    if (captured && gain >= 100) out.push(pos.attackers(to, me ^ 1).length ? `あいての ${NAME[captured]}を とって とくをするよ` : `あいての ${NAME[captured]}を ただで とれるよ`);
    else if (captured) out.push(`${NAME[captured]}を とって こうかんするよ`);
    if (checked) out.push("{王手|おうて}を ふせぐよ");
    if (safe && targets.length + (check ? 1 : 0) >= 2) out.push(check ? `{王手|おうて}しながら ${NAME[targets[0]]}も ねらえるよ` : `${NAME[targets[0]]}と ${NAME[targets[1]]}を いっぺんに ねらえるよ`);
    else if (check) out.push("{王手|おうて}！ あいては {王|おう}さまを {守|まも}らないと いけないよ");
    const saved = before.filter((s) => (s === from ? safe : !after.includes(s)));
    if (saved.length && !checked) {
      const s = saved.sort((a, b) => S.VAL[typeAt(pos, b)] - S.VAL[typeAt(pos, a)])[0];
      out.push(s === from ? `とられそうな ${name}を にがすよ` : `とられそうな ${NAME[typeAt(pos, s)]}を {守|まも}るよ`);
    }
    if (S.movePromo(m)) out.push(`${name}が なって つよくなるよ`);
    if (safe && !check && targets.length === 1) out.push(`あいての ${NAME[targets[0]]}を ねらうよ`);
    if (!out.length) out.push(planReason(pos, m, type, from, to, drop, me, kingOld));
    return out.slice(0, 2);
  }

  /** 駒の取り合いが絡まない手の、方針としての理由。 */
  function planReason(pos, m, type, from, to, drop, me, king) {
    const near = (s) => Math.max(Math.abs(S.FILE[s] - S.FILE[king]), Math.abs(S.RANK[s] - S.RANK[king]));
    const enemyKing = pos.kings[me ^ 1];
    const nearEnemy = Math.max(Math.abs(S.FILE[to] - S.FILE[enemyKing]), Math.abs(S.RANK[to] - S.RANK[enemyKing]));
    if (drop) return nearEnemy <= 2 ? "あいての {王|おう}さまの ちかくに うって せめるよ" : near(to) <= 2 ? "{王|おう}さまの ちかくを {守|まも}るよ" : "もちごまを いい ばしょで つかうよ";
    if (type === S.OU) return "{王|おう}さまを あんぜんな ほうへ うごかすよ";
    if (type === S.FU) {
      const slide = (t) => S.SQUARES.filter((s) => pos.board[s] === ((me << 4) | t)).map((s) => [s, pos.reach(s).length]);
      const bishops = slide(S.KA), rooks = slide(S.HI);
      pos.make(m);
      const wider = (list) => list.some(([s, n]) => pos.reach(s).length >= n + 2);
      const b = wider(bishops), r = wider(rooks);
      pos.unmake();
      if (b) return "{角|かく}の とおりみちが ひらくよ";
      if (rooks.some(([s]) => S.FILE[s] === S.FILE[to])) return "{飛車|ひしゃ}の まえを すすめて せめる じゅんびだよ";
      if (r) return "{飛車|ひしゃ}の とおりみちが ひらくよ";
      return "{歩|ふ}を すすめて じんちを ひろげるよ";
    }
    if ((type === S.KI || type === S.GI) && near(to) <= 2 && near(to) <= near(from)) return "{王|おう}さまの {守|まも}りを かためるよ";
    if (nearEnemy <= 3) return "あいての {王|おう}さまに ちかづいて せめるよ";
    if ((type === S.GI || type === S.KE) && S.relRank(me, to) < S.relRank(me, from)) return `${NAME[type]}を まえに だして せめる じゅんびだよ`;
    return `${NAME[type]}を いい ばしょに うごかすよ`;
  }

  /** 損な手の理由。相手の最善の返し（reply）から作る。 */
  function whyBad(pos, e) {
    const m = e.move, to = S.moveTo(m), r = e.reply;
    if (e.score < -S.MATE_BOUND) return "{王|おう}さまが つかまっちゃうよ";
    if (!r) return "もっと いい {手|て}が あるよ";
    pos.make(m);
    let text = "";
    const rt = S.moveTo(r), cap = pos.board[rt] & 15, attacker = NAME[moverType(pos, r)];
    if (cap && pos.see(r) >= 80) {
      text = rt === to ? `${NAME[cap]}が ${attacker}に とられちゃうよ` : `つぎに ${NAME[cap]}を とられちゃうよ`;
    } else {
      pos.make(r);
      const lost = hanging(pos, pos.turn), check = pos.inCheck();
      if (lost.length) text = `つぎに ${NAME[typeAt(pos, lost.sort((a, b) => S.VAL[typeAt(pos, b)] - S.VAL[typeAt(pos, a)])[0])]}を ねらわれちゃうよ`;
      else if (check) text = "{王手|おうて}されて あぶなくなるよ";
      pos.unmake();
      if (!text && S.movePromo(r)) text = `あいての ${attacker}が なって つよくなっちゃうよ`;
    }
    pos.unmake();
    return text || "もっと いい {手|て}が あるよ";
  }

  /** 選んだ駒（from または drop）を target に動かせない理由。 */
  function whyIllegal(pos, sel, target) {
    const me = pos.turn, checked = pos.inCheck();
    const saveKing = checked ? "{王手|おうて}されているよ！ さきに {王|おう}さまを {守|まも}ろう" : "そこに うごくと {王|おう}さまが とられちゃうよ";
    if (sel.drop) {
      if (pos.board[target]) return "こまが あるところには うてないよ";
      const rr = S.relRank(me, target);
      if ((sel.drop <= S.KY && rr === 1) || (sel.drop === S.KE && rr <= 2)) return "そこに うつと もう うごけなくなるから うてないよ";
      if (sel.drop === S.FU) {
        const twice = S.SQUARES.some((s) => S.FILE[s] === S.FILE[target] && pos.board[s] === ((me << 4) | S.FU));
        if (twice) return "おなじ たての れつに {歩|ふ}が もう あるよ（{二歩|にふ}は はんそく）";
        if (!checked) return "もちごまの {歩|ふ}を うって つませるのは はんそくだよ（{打|う}ち{歩|ふ}づめ）";
      }
      return saveKing;
    }
    if (pos.reach(sel.from).includes(target)) return saveKing;
    return `${NAME[typeAt(pos, sel.from)]}は ${HOW[typeAt(pos, sel.from)]} うごけるよ`;
  }

  return { NAME, HOW, RANKS, grade, hanging, whyGood, whyBad, whyIllegal, notation, moverType };
});
