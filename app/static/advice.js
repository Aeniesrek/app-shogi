/*
 * エンジンの点数を、子ども向けの評価（◎○△×）と理由の文に変換する。
 * 文中の {漢字|よみ} は、画面側でふりがな付きの表示に変換する。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"), require("./strategy.js"));
  else root.Advice = factory(root.Shogi, root.Strategy);
})(typeof self !== "undefined" ? self : this, function (S, Strategy) {
  "use strict";

  const { NAME, RANKS } = Strategy;
  const HOW = [
    "", "まえに 1マス", "まえに どこまでも", "まえの ななめに ジャンプ", "まえと ななめに 1マス", "ななめうしろ いがいに 1マス",
    "ななめに どこまでも", "たて・よこに どこまでも", "まわりに 1マス", "{金|きん}と おなじ うごき", "{金|きん}と おなじ うごき",
    "{金|きん}と おなじ うごき", "{金|きん}と おなじ うごき", "", "ななめに どこまでも、まわりに 1マス", "たて・よこに どこまでも、まわりに 1マス",
  ];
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
      if (pos.attackers(s, side ^ 1).some((a) => captureGain(pos, a, s) >= 100)) out.push(s);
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

  /** 動かした駒が、次に取ると得をする敵駒。価値の高い順。make 済みの局面で呼ぶ。 */
  function aims(pos, to) {
    pos.makeNull();
    const out = pos.reach(to).filter((s) => pos.board[s] && typeAt(pos, s) !== S.OU && typeAt(pos, s) !== S.FU && captureGain(pos, to, s) >= 100);
    pos.unmakeNull();
    return out.sort((a, b) => S.VAL[typeAt(pos, b)] - S.VAL[typeAt(pos, a)]);
  }

  /** 手 m のあとの状況と、当てはまる戦法・囲い・手筋。 */
  function study(pos, m) {
    const me = pos.turn, to = S.moveTo(m);
    pos.make(m);
    const check = pos.inCheck(), mate = check && !pos.hasLegalMove();
    const after = mate ? [] : hanging(pos, me), targets = mate ? [] : aims(pos, to);
    pos.unmake();
    const safe = !after.includes(to) && (moverType(pos, m) !== S.FU || pos.see(m) >= 0);
    return { check, mate, after, targets, safe, themes: mate ? [] : Strategy.themes(pos, m, { safe, targets, check }) };
  }

  /** 良い手の理由。大事なものから順に最大3つ。 */
  function whyGood(pos, e) {
    const m = e.move, me = pos.turn, to = S.moveTo(m), from = S.moveFrom(m), drop = S.moveDrop(m);
    const type = moverType(pos, m), name = NAME[type], captured = pos.board[to] & 15;
    const checked = pos.inCheck(), gain = pos.see(m), before = hanging(pos, me);
    const { check, mate, after, targets, safe, themes } = study(pos, m);
    const has = (k) => themes.some((t) => t.key === k);
    const out = [];

    if (mate) return ["これで つみ！ かちだよ！"];
    if (e.score > S.MATE_BOUND) out.push(`${S.MATE - e.score}{手|て}で つませる ことが できるよ`);
    if (captured && gain >= 100) out.push(pos.attackers(to, me ^ 1).length ? `あいての ${NAME[captured]}を とって とくをするよ` : `あいての ${NAME[captured]}を ただで とれるよ`);
    else if (captured && !has("bishop-trade")) out.push(captured === S.FU ? "{歩|ふ}を とって、もちごまに するよ" : `${NAME[captured]}と ${name}の こうかんに なるよ`);
    if (checked && !has("block")) out.push(type === S.OU ? "{王手|おうて}から にげるよ" : captured ? `{王手|おうて}していた こまを とるよ` : "{王手|おうて}を ふせぐよ");
    const tactical = themes.filter((t) => ["double-check", "open-check", "fork", "skewer", "threatmate", "block"].includes(t.key));
    out.push(...tactical.map((t) => t.text));
    if (check && !tactical.length) out.push("{王手|おうて}で せめるよ。あいては うけるしか ないよ");
    const saved = before.filter((s) => (s === from ? safe : !after.includes(s)));
    if (saved.length && !checked) {
      const s = saved.sort((a, b) => S.VAL[typeAt(pos, b)] - S.VAL[typeAt(pos, a)])[0];
      out.push(s === from ? `とられそうな ${name}を にがすよ` : `とられそうな ${NAME[typeAt(pos, s)]}を まもるよ`);
    }
    if (safe && !check && targets.length === 1) out.push(`つぎに あいての ${NAME[typeAt(pos, targets[0])]}を とる ねらいだよ`);
    out.push(...themes.filter((t) => !tactical.includes(t)).map((t) => t.text));
    if (S.movePromo(m)) out.push(`${name}が なって つよくなるよ`);
    if (!out.length) out.push(planReason(pos, m, type, from, to, drop, me, pos.kings[me]));
    return out.slice(0, 3);
  }

  /** 名前の付く形が無い、駒の取り合いも絡まない手の理由。 */
  function planReason(pos, m, type, from, to, drop, me, king) {
    const dist = (a, b) => Math.max(Math.abs(S.FILE[a] - S.FILE[b]), Math.abs(S.RANK[a] - S.RANK[b]));
    const enemyKing = pos.kings[me ^ 1];
    // 動かした駒が、ただで取れる歩に当たっているか
    pos.make(m);
    pos.makeNull();
    const pawn = pos.reach(to).some((s) => typeAt(pos, s) === S.FU && pos.board[s] && captureGain(pos, to, s) >= 150);
    pos.unmakeNull();
    pos.unmake();
    if (pawn && type !== S.OU && pos.see(m) >= 0) return `つぎに あいての {歩|ふ}を ただで とる ねらいだよ`;
    if (drop) return dist(to, enemyKing) <= 2 ? "あいての {王|おう}さまの ちかくに うって、せめる こまを ふやすよ" : dist(to, king) <= 2 ? "{王|おう}さまの ちかくに うって、まもりを あつくするよ" : "もちごまを つかって、はたらく こまを ふやすよ";
    if (type === S.OU) return "{王|おう}さまの いる ばしょを よくするよ";
    pos.make(m);
    const open = (t) => S.SQUARES.filter((s) => pos.board[s] === ((me << 4) | t)).reduce((n, s) => n + pos.reach(s).length, 0);
    const after = [open(S.KA), open(S.HI)];
    pos.unmake();
    if (type !== S.KA && after[0] >= open(S.KA) + 2) return "{角|かく}の とおりみちを ひろげるよ";
    if (type !== S.HI && after[1] >= open(S.HI) + 2) return "{飛車|ひしゃ}の とおりみちを ひろげるよ";
    if ((type === S.KI || type === S.GI) && dist(to, king) <= 2 && dist(to, king) <= dist(from, king)) return `${NAME[type]}を {王|おう}さまの ちかくに よせて、まもりを かためるよ`;
    if (type === S.FU) return "{歩|ふ}を すすめて じんちを ひろげるよ。{歩|ふ}の うしろに こまを 出しやすくなるよ";
    if (dist(to, enemyKing) <= 3) return `${NAME[type]}を あいての {王|おう}さまに ちかづけるよ`;
    if ((type === S.GI || type === S.KE) && S.relRank(me, to) < S.relRank(me, from)) return `${NAME[type]}を まえに 出して、せめに くわえるよ`;
    return `${NAME[type]}を はたらきやすい ばしょに うごかすよ`;
  }

  /** 損な手の理由。相手の最善の返し（reply）と、その結果を具体的に書く。 */
  function whyBad(pos, e) {
    const m = e.move, to = S.moveTo(m), r = e.reply, broken = Strategy.breaksCastle(pos, m);
    const castle = broken ? `「${broken}」の かたちも くずれちゃうよ` : "";
    if (e.score < -S.MATE_BOUND) return "この あと {王|おう}さまが つまされちゃうよ";
    if (!r) return castle || "もっと いい {手|て}が あるよ";
    pos.make(m);
    const rt = S.moveTo(r), cap = pos.board[rt] & 15, move = `「${notation(pos, r)}」`;
    let text = "";
    if (cap && pos.see(r) >= 80) {
      const free = !pos.attackers(rt, pos.turn ^ 1).length;
      text = `あいてに ${move}と されると、${rt === to ? "いま うごかした " : ""}${NAME[cap]}を ${free ? "ただで " : ""}とられちゃうよ`;
    } else {
      const s = study(pos, r), named = s.themes.find((t) => ["fork", "double-check", "open-check", "skewer", "threatmate", "dangle-pawn", "pin"].includes(t.key));
      const lost = s.targets.map((x) => NAME[typeAt(pos, x)]);
      if (named?.key === "fork" && lost.length) text = `あいてに ${move}と されると、${s.check ? "{王手|おうて}と いっしょに " : ""}${lost.slice(0, 2).join("と ")}を いっぺんに ねらわれちゃうよ`;
      else if (named?.key === "threatmate") text = `あいてに ${move}と されると、つぎに つまされる かたち（つめろ）に なっちゃうよ`;
      else if (named?.key === "dangle-pawn") text = `あいてに ${move}と たらされて、と{金|きん}を つくられちゃうよ`;
      else if (lost.length) text = `あいてに ${move}と されると、つぎに ${lost[0]}を とられそうに なるよ`;
      else if (s.check) text = `あいてに ${move}で {王手|おうて}されて、あぶなくなるよ`;
      else if (S.movePromo(r)) text = `あいてに ${move}と なられて、じんちの 中で あばれられちゃうよ`;
      else text = "これだと、いま ある チャンスを のがしちゃうよ";
    }
    pos.unmake();
    return castle ? `${text}。${castle}` : text;
  }

  /** 相手の手に当てはまる戦法・囲い・手筋。名前の付くものだけを、第三者の視点の短い文で返す。 */
  function foePlan(pos, m) {
    const { themes, targets, check, safe } = study(pos, m);
    const rook = themes.find((t) => t.key === "rook"), castle = themes.find((t) => t.key === "castle" && /かんせい！/.test(t.text));
    const lost = targets.map((s) => NAME[typeAt(pos, s)]);
    if (themes.some((t) => t.key === "threatmate")) return "「つめろ」だよ！ うけないと つぎに つまされちゃうよ";
    if (safe && lost.length >= 2) return `${lost.slice(0, 2).join("と ")}の りょうどりを ねらっているよ`;
    if (safe && lost.length === 1) return check ? `{王手|おうて}と いっしょに ${lost[0]}も ねらっているよ` : `つぎに ${lost[0]}を とろうと しているよ`;
    if (rook) return `あいての さくせんは ${rook.text.split("に するよ")[0]}だよ`;
    if (castle) return `あいては ${castle.text.split("の かんせい")[0]}を かんせい させたよ`;
    const small = { "strike-pawn": "「たたきの {歩|ふ}」だよ。とるか にげるか、よく かんがえよう", "dangle-pawn": "「たれ{歩|ふ}」だよ。つぎに と{金|きん}を つくろうと しているよ" };
    const t = themes.find((x) => small[x.key]);
    return t ? small[t.key] : "";
  }

  /** 選んだ駒（from または drop）を target に動かせない理由。 */
  function whyIllegal(pos, sel, target) {
    const me = pos.turn, checked = pos.inCheck();
    const saveKing = checked ? "{王手|おうて}されているよ！ さきに {王|おう}さまを まもろう" : "そこに うごくと {王|おう}さまが とられちゃうよ";
    if (sel.drop) {
      if (pos.board[target]) return "こまが あるところには うてないよ";
      const rr = S.relRank(me, target);
      if ((sel.drop <= S.KY && rr === 1) || (sel.drop === S.KE && rr <= 2)) return "そこに うつと もう うごけなくなるから うてないよ";
      if (sel.drop === S.FU) {
        const twice = S.SQUARES.some((s) => S.FILE[s] === S.FILE[target] && pos.board[s] === ((me << 4) | S.FU));
        if (twice) return "おなじ たての れつに {歩|ふ}が もう あるよ（{二歩|にふ}は はんそく）";
        if (!checked) return "もちごまの {歩|ふ}を うって つませるのは はんそくだよ（うち{歩|ふ}づめ）";
      }
      return saveKing;
    }
    if (pos.reach(sel.from).includes(target)) return saveKing;
    return `${NAME[typeAt(pos, sel.from)]}は ${HOW[typeAt(pos, sel.from)]} うごけるよ`;
  }

  return { NAME, HOW, RANKS, grade, hanging, whyGood, whyBad, whyIllegal, foePlan, notation, moverType };
});
