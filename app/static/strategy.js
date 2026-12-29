/*
 * 戦法・囲い・手筋を盤面から見分け、解説文を作る。
 * すべて駒の配置と利きで条件を確かめ、当てはまるときだけ名前を出す（推測では書かない）。
 * 文中の {漢字|よみ} は、画面側でふりがな付きの表示に変換する。筋・段は手番側から見た値で判定する。
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./engine.js"));
  else root.Strategy = factory(root.Shogi);
})(typeof self !== "undefined" ? self : this, function (S) {
  "use strict";
  const { FU, KY, KE, GI, KI, KA, HI, OU } = S;

  const NAME = [
    "", "{歩|ふ}", "{香|きょう}", "{桂馬|けいま}", "{銀|ぎん}", "{金|きん}", "{角|かく}", "{飛車|ひしゃ}", "{王|おう}さま",
    "と{金|きん}", "{成香|なりきょう}", "{成桂|なりけい}", "{成銀|なりぎん}", "", "{馬|うま}", "{龍|りゅう}",
  ];
  const RANKS = "一二三四五六七八九";
  const CASTLE_TEXT = {
    mino: ["みのがこい", "よこからの せめに つよい、ふりびしゃの きほんの かこいだよ。上からと はしからの せめには 気をつけよう"],
    takamino: ["たかみの", "みのがこいより 上からの せめに つよくなった かたちだよ"],
    ginkan: ["ぎんかんむり", "{王|おう}さまの 上に {銀|ぎん}を のせた かたち。上からの せめに とても つよいよ"],
    furiana: ["ふりびしゃ あなぐま", "{王|おう}さまが はしの おくに いるから、{王手|おうて}が かかりにくくて とても かたいよ"],
    kinmuso: ["きんむそう", "{金|きん}が 2まい ならぶ かこい。上からの せめに つよいけど、よこと はしは よわめだよ"],
    yagura: ["やぐら", "上からの せめに つよい、いびしゃの きほんの かこいだよ。よこからの せめには 気をつけよう"],
    funa: ["ふながこい", "はやく できる かこい。早めに せめたい ときに ぴったりだけど、すこし うすいよ"],
    hidarimino: ["ひだりみの", "みのがこいを 左右 はんたいに した かたち。よこからの せめに つよいよ"],
    ibiana: ["いびしゃ あなぐま", "{王|おう}さまが はしの おくに いるから、{王手|おうて}が かかりにくくて とても かたいよ"],
    gangi: ["がんぎ", "{銀|ぎん}と {金|きん}で まん中を まもる かこい。{角|かく}を うちこまれにくいよ"],
  };
  const ROOK_TEXT = {
    2: ["いびしゃ", "2すじから まっすぐ せめる さくせんだよ"],
    3: ["そでびしゃ", "3すじから あいての {角|かく}や {桂馬|けいま}の 頭を ねらうよ"],
    4: ["みぎ{四間飛車|しけんびしゃ}", "4すじに {飛車|ひしゃ}・{角|かく}・{銀|ぎん}・{桂馬|けいま}を あつめて せめるよ"],
    5: ["{中飛車|なかびしゃ}", "まん中の 5すじから せめるよ。{王|おう}さまは 右がわに かこおう"],
    6: ["{四間飛車|しけんびしゃ}", "まもりながら カウンターを ねらう さくせんだよ。{王|おう}さまを 右がわの みのがこいに 入れよう"],
    7: ["{三間飛車|さんけんびしゃ}", "7すじの {歩|ふ}を のばして せめるよ。{王|おう}さまは 右がわに かこおう"],
    8: ["むかいびしゃ", "あいての {飛車|ひしゃ}と むかいあって、ぎゃくに 8すじから せめかえすよ"],
  };

  const sq = S.sideSquare;
  const relFile = (c, s) => (c ? 10 - S.FILE[s] : S.FILE[s]);
  const label = (s) => `${S.FILE[s]}${RANKS[S.RANK[s] - 1]}`;
  const typeAt = (pos, s) => pos.board[s] & 15;
  const has = (pos, c, t, f, r) => pos.board[sq(c, f, r)] === ((c << 4) | t);
  const find = (pos, c, t) => S.SQUARES.filter((s) => pos.board[s] === ((c << 4) | t));
  const homeRook = (pos, c) => find(pos, c, HI).find((s) => S.relRank(c, s) >= 7);
  const ranging = (pos, c) => { const r = homeRook(pos, c); return r !== undefined && relFile(c, r) >= 5; };
  const matched = (pos, c, castle) => castle.men.filter(([t, f, r]) => has(pos, c, t, f, r)).length;

  /** まだ駒組みの段階か（大駒以外の持ち駒が少なく、敵陣への侵入もない）。囲いや作戦の話はこの間だけにする。 */
  function calm(pos) {
    let big = 0;
    for (const h of pos.hands) for (let t = KE; t <= HI; t++) if (t !== KA) big += h[t];
    return big <= 1 && !S.SQUARES.some((s) => typeAt(pos, s) > 8);
  }

  /** 今の飛車の位置と相手の戦法に合う囲い（目標にしやすい順）。 */
  function candidates(pos, c) {
    const me = ranging(pos, c), foe = ranging(pos, c ^ 1);
    const rook = homeRook(pos, c);
    if (!me && (rook === undefined || relFile(c, rook) !== 2)) return []; // 飛車が2筋を離れた居飛車には、決まった囲いを勧めない
    const ids = me ? (foe ? ["mino", "kinmuso", "furiana"] : ["mino", "takamino", "ginkan", "furiana"])
      : foe ? ["funa", "hidarimino", "ibiana"] : ["yagura", "gangi"];
    return ids.map((id) => S.CASTLES.find((k) => k.id === id));
  }
  /** 完成している囲い。 */
  const castleOf = (pos, c) => S.CASTLES.find((k) => matched(pos, c, k) === k.men.length) || null;

  /** 囲いに足りない駒を「銀を 3八」の形で並べる。 */
  function missing(pos, c, castle) {
    return castle.men.filter(([t, f, r]) => !has(pos, c, t, f, r)).map(([t, f, r]) => `${NAME[t]}を ${label(sq(c, f, r))}`);
  }

  /** 移動・打った駒 to が、価値の高い敵駒を玉の前で動けなくしているか（くぎづけ）。 */
  function pins(pos, to, me) {
    const king = pos.kings[me ^ 1], p = pos.board[to], t = p & 15;
    if (![KY, KA, HI, S.UM, S.RY].includes(t)) return 0;
    const df = S.FILE[king] - S.FILE[to], dr = S.RANK[king] - S.RANK[to];
    const straight = !df || !dr, diagonal = Math.abs(df) === Math.abs(dr);
    const slidesHere = t === KY ? !df && dr * (me ? -1 : 1) < 0 : t === KA || t === S.UM ? diagonal : straight;
    if (!slidesHere) return 0;
    const d = Math.sign(dr) * 11 + Math.sign(df);
    let found = 0;
    for (let s = to + d; s !== king; s += d) {
      if (!pos.board[s]) continue;
      if (found || pos.board[s] >> 4 === me) return 0;
      found = s;
    }
    return found && typeAt(pos, found) !== FU ? found : 0;
  }

  /** 相手が何もしなければ次に詰むか（詰めろ）。make 済みの局面で呼ぶ。 */
  function threatensMate(pos) {
    pos.makeNull();
    let yes = false;
    if (!pos.isAttacked(pos.kings[pos.turn ^ 1], pos.turn)) {
      for (const m of pos.legalMoves()) {
        pos.make(m);
        yes = pos.inCheck() && !pos.hasLegalMove();
        pos.unmake();
        if (yes) break;
      }
    }
    pos.unmakeNull();
    return yes;
  }

  /**
   * 指し手 m に当てはまる戦法・囲い・手筋の解説。大事なものから順に返す。
   *   safe    … 動かした駒がすぐに取られて損をしない
   *   targets … 動かした駒が次に取れる（取ると得をする）敵駒のマス。価値の高い順
   */
  function themes(pos, m, { safe = true, targets = [], check = false } = {}) {
    const me = pos.turn, foe = me ^ 1, to = S.moveTo(m), from = S.moveFrom(m), drop = S.moveDrop(m);
    const type = drop || typeAt(pos, from), captured = typeAt(pos, to), promo = S.movePromo(m);
    const f = relFile(me, to), r = S.relRank(me, to), checked = pos.inCheck(), quiet = calm(pos) && !checked;
    const f0 = drop ? 0 : relFile(me, from), r0 = drop ? 0 : S.relRank(me, from);
    const ahead = to + (me ? 11 : -11), front = pos.board[ahead];
    const out = [];
    const add = (key, text) => out.push({ key, text });
    const hit = targets.map((s) => typeAt(pos, s));
    const facing = front && front < S.WALL && front >> 4 === foe ? front & 15 : 0;

    pos.make(m);
    const pinned = safe ? pins(pos, to, me) : 0;
    const checkers = check ? pos.attackers(pos.kings[foe], me) : [];
    const mating = safe && !check && threatensMate(pos);
    const done = castleOf(pos, me);
    pos.unmake();

    // ---- 手筋 ----
    if (checkers.length >= 2) add("double-check", "りょう{王手|おうて}だよ！ 2つの こまで いっぺんに {王手|おうて}しているから、あいては {王|おう}さまを うごかすしか ないよ");
    else if (checkers.length === 1 && checkers[0] !== to) add("open-check", `あき{王手|おうて}だよ！ こまが どいて、うしろの ${NAME[typeAt(pos, checkers[0])]}で {王手|おうて}しているよ`);
    if (safe && check && hit.some((t) => t === HI || t === S.RY)) add("fork", "{王手飛車|おうてびしゃ}だよ！ あいてが {王手|おうて}を ふせいだら、{飛車|ひしゃ}を とれるよ");
    else if (safe && check && hit.length) add("fork", `{王手|おうて}と ${NAME[hit[0]]}とりを いっぺんに かけているよ`);
    else if (safe && hit.length >= 2) {
      const both = `${NAME[hit[0]]}と ${NAME[hit[1]]}`;
      const behind = targets.filter((s) => S.relRank(me, s) === r + 1).length >= 2;
      if (type === GI && drop && behind) add("fork", `「わりうちの {銀|ぎん}」だよ。ななめ うしろの ${both}を いっぺんに ねらう 手すじだよ`);
      else if (type === KE && !promo) add("fork", `「ふんどしの {桂|けい}」だよ。${both}を いっぺんに ねらう 手すじだよ`);
      else add("fork", `${both}の りょうどりだよ。どちらか かたほうしか にげられないよ`);
    }
    if (type === KY && drop && safe && facing !== FU) {
      const line = [];
      for (let s = ahead; pos.board[s] < S.WALL; s += me ? 11 : -11) {
        if (!pos.board[s]) continue;
        if (pos.board[s] >> 4 === me) break;
        line.push(typeAt(pos, s));
        if (line.length === 2) break;
      }
      if (line.length === 2 && line.every((t) => t !== FU && t !== OU)) add("skewer", `「でんがくざし」だよ。たてに ならんだ ${NAME[line[0]]}と ${NAME[line[1]]}を くしざしに しているよ`);
    }
    if (mating) add("threatmate", "「つめろ」だよ。あいてが うけないと、つぎに つみに なるよ");
    if (checked && drop) add("block", `「あいごま」だよ。あいだに ${NAME[type]}を うって、{王手|おうて}を とめるよ`);
    if (pinned) add("pin", `あいての ${NAME[typeAt(pos, pinned)]}は、うごくと {王|おう}さまを とられるから うごけなくなるよ（くぎづけ）`);
    if (type === FU && drop && !checked) {
      if (r === 9 && has(pos, me, KI, f, 8)) add("bottom-pawn", "「{金|きん}ぞこの {歩|ふ}」だよ。{金|きん}の 下に {歩|ふ}を うつと、よこからの せめに とても つよくなるよ");
      else if ([GI, KI, KA, HI, S.UM, S.RY].includes(facing)) add("strike-pawn", `「たたきの {歩|ふ}」だよ。${NAME[facing]}に とらせて、あいての かたちを くずす 手すじだよ`);
      else if (r <= 4 && safe && !facing && !(front && front >> 4 === me)) add("dangle-pawn", "「たれ{歩|ふ}」だよ。つぎに と{金|きん}を つくる ねらいだよ");
    }
    if (type === KA && captured === KA) add("bishop-trade", "{角|かく}こうかんだよ。おたがいに {角|かく}を もつから、うちこまれる すきを つくらないように しよう");

    // ---- 囲いと作戦（駒組みの間だけ） ----
    if (!quiet || drop || captured) return out;
    const myRook = homeRook(pos, me), range = type === HI ? f >= 5 : ranging(pos, me);
    if (type === HI && r === 8 && r0 >= 7 && ROOK_TEXT[f] && f !== f0) add("rook", `${ROOK_TEXT[f][0]}に するよ。${ROOK_TEXT[f][1]}`);

    if ([OU, KI, GI, KY].includes(type) || (type === FU && done && !castleOf(pos, me))) {
      const list = candidates(pos, me);
      pos.make(m);
      const after = list.map((k) => ({ k, n: matched(pos, me, k), left: missing(pos, me, k) }));
      pos.unmake();
      const grown = after.filter(({ k, n }) => n > matched(pos, me, k)).sort((a, b) => b.n - a.n)[0];
      if (done && castleOf(pos, me)?.id !== done.id) add("castle", `「${CASTLE_TEXT[done.id][0]}」の かんせい！ ${CASTLE_TEXT[done.id][1]}`);
      else if (grown && grown.n >= 2) add("castle", `「${CASTLE_TEXT[grown.k.id][0]}」を つくる {手|て}だよ。あと ${grown.left.join("、")}に うごかせば かんせいだよ`);
      else if (type === OU && r >= 8 && r0 >= 8 && list.length) {
        const goal = list[0], gf = goal.men[0][1];
        if (Math.abs(f - gf) < Math.abs(f0 - gf)) add("castle", `${f0 === 5 && r0 === 9 ? "いぎょく（さいしょの ばしょの まま）だと せめられた ときに あぶないよ。" : ""}{王|おう}さまを ${label(sq(me, gf, goal.men[0][2]))}に はこんで「${CASTLE_TEXT[goal.id][0]}」を めざそう`);
      }
    }
    const now = castleOf(pos, me);
    if (type === FU) {
      const bishop = find(pos, me, KA)[0];
      const onDiagonal = bishop !== undefined && Math.abs(relFile(me, bishop) - f) === Math.abs(S.relRank(me, bishop) - r);
      const kf = relFile(me, pos.kings[me]);
      if (f === 7 && r === 6 && has(pos, me, KA, 8, 8)) add("pawn", "{角|かく}の みちを あける だいじな {手|て}だよ。ここから いびしゃにも ふりびしゃにも できるよ");
      else if (f === 6 && r === 6 && onDiagonal && !has(pos, me, FU, 7, 7)) add("pawn", "{角|かく}の みちを とめて、{角|かく}こうかんを ふせぐよ。じっくり かこいたい ときの {手|て}で、{四間飛車|しけんびしゃ}で よく つかうよ");
      else if (f === 6 && r === 5 && myRook !== undefined && relFile(me, myRook) === 6) add("pawn", bishop !== undefined && has(pos, me, FU, 6, 6) && Math.abs(relFile(me, bishop) - 6) === Math.abs(S.relRank(me, bishop) - 6)
        ? "とめていた {角|かく}の みちを もう 1ど あけて、{飛車|ひしゃ}と {角|かく}で いっしょに せめるよ。{四間飛車|しけんびしゃ}の「さばき」だよ"
        : "{飛車|ひしゃ}の まえの {歩|ふ}を のばして、6すじから せめる じゅんびだよ");
      else if (myRook !== undefined && relFile(me, myRook) === f && f !== 1 && f !== 9) add("pawn", `{飛車|ひしゃ}の まえの {歩|ふ}を のばすよ。${f}すじから あいての じんちを やぶる ねらいだよ`);
      else if ((f === 1 && kf <= 3) || (f === 9 && kf >= 7)) add("pawn", "はしの {歩|ふ}を ついて {王|おう}さまの にげみちを つくるよ。おわりの ほうで つまされにくく なるよ");
      else if (f === 4 && r === 6 && now?.id === "mino") add("pawn", `つぎに {金|きん}を ${label(sq(me, 4, 7))}に あげて「たかみの」に する じゅんびだよ`);
      else if (f === 3 && r === 6 && has(pos, me, KE, 2, 9)) add("pawn", `{桂馬|けいま}が ${label(sq(me, 3, 7))}に とべるように なるよ`);
      else if (f === 1 || f === 9) add("pawn", "はしの {歩|ふ}は、あとで {王|おう}さまの にげみちにも、はしからの せめにも つかえるよ");
      else if (f === 5 && r === 6 && !range) add("pawn", "まん中の {歩|ふ}を ついて、{銀|ぎん}や {角|かく}を うごきやすく するよ");
    }
    if (type === GI && !out.some((x) => x.key === "castle")) {
      if (f <= 3 && r <= 7 && r >= 4 && r < r0 && myRook !== undefined && relFile(me, myRook) === 2 && [5, 6].some((k) => has(pos, me, FU, 2, k))) add("silver", "「ぼうぎん」だよ。{飛車|ひしゃ}と {銀|ぎん}を いっしょに つかって、2すじを やぶる さくせんだよ");
      else if (f === 5 && r === 6 && has(pos, me, FU, 5, 7)) add("silver", "「こしかけ{銀|ぎん}」だよ。{銀|ぎん}を まん中に おいて、4すじにも 6すじにも せめられるように するよ");
      else if (f === 7 && r === 8 && f0 === 7 && r0 === 9 && (has(pos, me, KA, 8, 8) || has(pos, me, KA, 7, 7))) add("silver", range ? `{銀|ぎん}で 7すじと 8すじを まもるよ。ふりびしゃの 左の {銀|ぎん}は、つぎに ${label(sq(me, 6, 7))}に うごいて せめにも つかえるよ` : `{角|かく}の 頭（${label(sq(me, 8, 7))}）は せめられやすいから、{銀|ぎん}で まもるよ`);
      else if (f === 6 && r === 7 && range) add("silver", `左の {銀|ぎん}を うごきやすい ばしょに 出すよ。つぎに ${label(sq(me, 5, 6))}に 出て せめる じゅんびだよ`);
    }
    if (type === KI && f === 7 && r === 8 && !range && !out.length && has(pos, me, KA, 8, 8)) add("gold", `{角|かく}の 頭（${label(sq(me, 8, 7))}）は せめられやすいから、{金|きん}で まもるよ`);
    if (type === KI && f >= 7 && r === 8 && range && !out.length) add("gold", "左の {金|きん}で 7すじと 8すじを まもるよ。あいての {飛車|ひしゃ}が 入って こられなく なるよ");
    if (type === KA && f === 7 && r === 7 && f0 === 8 && r0 === 8) add("bishop", range ? `{角|かく}を 上がって、8すじを まもるよ。{飛車|ひしゃ}を よこに うごかす みちも できるよ` : "{角|かく}を 上がって、8すじの {歩|ふ}の こうかんを ふせぐよ");
    if (type === KE && r === 7 && r0 === 9) add("knight", `{桂馬|けいま}を とんで せめに つかう じゅんびだよ。まえに 出しすぎると {歩|ふ}で ねらわれるから 気をつけよう`);
    return out;
  }

  /** 駒組みの間に、玉を囲いへ近づける手か。おすすめの順番を決めるときに使う。 */
  const buildsCastle = (pos, m) => calm(pos) && !pos.inCheck() && !pos.board[S.moveTo(m)] && !S.moveDrop(m) && themes(pos, m).some((t) => t.key === "castle");

  /** 手 m で崩れてしまう、完成済みの囲いの名前（無ければ空文字）。 */
  function breaksCastle(pos, m) {
    const me = pos.turn, before = castleOf(pos, me);
    if (!before) return "";
    pos.make(m);
    const after = castleOf(pos, me);
    pos.unmake();
    return after ? "" : CASTLE_TEXT[before.id][0];
  }

  return { NAME, RANKS, CASTLE_TEXT, themes, castleOf, breaksCastle, buildsCastle, calm, label, relFile };
});
