// 戦法・囲い・手筋の見分けと、解説文のテスト。実行: node --test tests/js/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "../../app/static");
const S = require(path.join(dir, "engine.js"));
const A = require(path.join(dir, "advice.js"));
const T = require(path.join(dir, "strategy.js"));

const sq = (s) => S.square(+s[0], +s[1]);
const mv = (t) => S.mkMove(sq(t.slice(0, 2)), sq(t.slice(2, 4)), t[4] === "+");
const drop = (type, s) => S.mkDrop(type, sq(s));
const after = (moves, sfen) => { const p = new S.Position(sfen); for (const m of moves.split(" ").filter(Boolean)) p.make(mv(m)); return p; };
/** 解説文をふりがな無しの文字列にして返す。 */
const why = (pos, m) => {
  assert.ok(pos.legalMoves().includes(m), "テストの手が合法でない");
  return A.whyGood(pos, { move: m, score: 0 }).join("／").replace(/\{([^|]*)\|[^}]*\}/g, "$1");
};

test("戦法：飛車を振った筋で名前が決まる（後手でも同じ）", () => {
  const p = after("7776 3334 6766 8384");
  assert.match(why(p, mv("2868")), /四間飛車/);
  assert.match(why(p, mv("2858")), /中飛車/);
  assert.match(why(p, mv("2878")), /三間飛車/);
  assert.match(why(p, mv("2848")), /みぎ四間飛車/);
  assert.match(why(after("2726 3334 7776"), mv("8242")), /四間飛車/);
});
test("四間飛車の出だし：角道を止める意味を説明する", () => {
  assert.match(why(after("7776 3334"), mv("6766")), /みちを とめて/);
  assert.match(why(after(""), mv("7776")), /みちを あける/);
});
test("囲い：居玉のままだと危ないことと、玉の行き先を説明する", () => {
  const p = after("7776 3334 6766 8384 2868 7162");
  assert.match(why(p, mv("5948")), /いぎょく.*2八.*みのがこい/);
});
test("囲い：美濃囲いの途中と完成を見分ける", () => {
  const half = new S.Position("lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1B1R3K1/LNSG1GSNL b - 1");
  assert.match(why(half, mv("3938")), /みのがこい.*あと 金を 5八/);
  const last = new S.Position("lnsgkgsnl/1r5b1/p1pppp1pp/6p2/1p7/2PP5/PP2PPPPP/1B1R2SK1/LNSG1G1NL b - 1");
  assert.match(why(last, mv("6958")), /みのがこい.*かんせい/);
  last.make(mv("6958"));
  assert.equal(T.castleOf(last, S.BLACK).id, "mino");
});
test("後手の囲いは、後手から見た座標で案内する", () => {
  const p = new S.Position("lnsg1gsnl/1k3r1b1/pp2ppppp/2pp5/7P1/2P6/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1");
  assert.match(why(p, mv("7172")), /みのがこい.*金を 5二/);
});
test("手筋：割り打ちの銀・ふんどしの桂・田楽刺し", () => {
  assert.match(why(new S.Position("k8/4g1r2/9/9/9/9/9/9/4K4 b S 1"), drop(S.GI, "41")), /わりうち/);
  assert.match(why(new S.Position("k8/9/3g1s3/9/9/9/9/9/4K4 b N 1"), drop(S.KE, "55")), /ふんどし/);
  assert.match(why(new S.Position("k3r4/9/4s4/9/9/9/9/9/K8 b L 1"), drop(S.KY, "57")), /でんがくざし/);
});
test("手筋：王手飛車・あき王手・あいごま・くぎづけ", () => {
  assert.match(why(new S.Position("4k4/9/9/9/r8/9/9/9/8K b B 1"), drop(S.KA, "73")), /王手飛車/);
  assert.match(why(new S.Position("4k4/9/9/4S4/9/9/9/4R4/K8 b - 1"), mv("5463")), /あき王手/);
  assert.match(why(new S.Position("4k4/9/9/9/4r4/9/9/9/4K4 b G 1"), drop(S.KI, "58")), /あいごま/);
  assert.match(why(new S.Position("4k4/4s4/9/9/9/9/9/9/K8 b R 1"), drop(S.HI, "58")), /くぎづけ/);
});
test("手筋：垂れ歩・たたきの歩・金底の歩", () => {
  assert.match(why(new S.Position("4k4/9/9/9/9/9/9/9/4K4 b P 1"), drop(S.FU, "24")), /たれ歩/);
  assert.match(why(new S.Position("4k4/6g2/9/9/9/9/9/9/4K4 b P 1"), drop(S.FU, "33")), /たたきの 歩/);
  assert.match(why(new S.Position("4k4/9/9/9/9/9/9/6G2/K8 b P 1"), drop(S.FU, "39")), /ぞこの 歩/);
});
test("つめろを見分け、詰みがないときは言わない", () => {
  assert.match(why(new S.Position("4k4/9/9/4P4/9/9/9/9/K8 b G 1"), mv("5453")), /つめろ/);
  assert.doesNotMatch(why(new S.Position("4k4/9/9/9/4P4/9/9/9/K8 b G 1"), mv("5554")), /つめろ/);
});
test("駒の取り合いが始まったら、囲いや作戦の話はしない", () => {
  const p = new S.Position("ln1g1g1nl/1r5b1/p1pppp1pp/6p2/1p2k4/2PP5/PP2PPPPP/1B1R2SK1/LN1G1G1NL b 2S 1");
  assert.doesNotMatch(why(p, mv("6958")), /みのがこい/);
});
test("読み筋は合法な手順で、局面を変えない", () => {
  const p = after("7776 3334 6766 8384 2868"), key = p.key(), s = new S.Searcher();
  const r = s.run(p, { timeMs: 600, wide: true });
  for (const e of r.moves.slice(0, 3)) {
    const line = s.line(p, e, 4);
    assert.ok(line.length >= 1);
    p.make(e.move);
    for (const m of line) { assert.ok(p.legalMoves().includes(m)); p.make(m); }
    for (let i = 0; i <= line.length; i++) p.unmake();
    assert.equal(p.key(), key);
  }
});
test("四間飛車に振ったあと、飛車を戻す手や2筋の歩を最善にしない", () => {
  const p = after("7776 3334 6766 8384 2868 7162"), r = new S.Searcher().run(p, { timeMs: 1000, wide: true });
  const best = [...A.grade(r.moves)].filter(([, g]) => g === "best").map(([m]) => m);
  assert.ok(!best.includes(mv("6828")) && !best.includes(mv("2726")));
});
test("四間飛車から、美濃囲いまで自然に組み上がる", () => {
  const p = after("7776 3334 6766 8384 2868 7162"), s = new S.Searcher(), seen = [];
  const quiet = "5142 4232 6152 5354 5253 1314 9394".split(" ");
  for (const reply of quiet) {
    p.make(s.run(p, { timeMs: 700, wide: true }).moves[0].move);
    seen.push(T.castleOf(p, S.BLACK)?.id);
    p.make(mv(reply));
  }
  assert.ok(seen.some((id) => ["mino", "takamino"].includes(id)), p.key());
});
test("画面に出る文章の漢字は、駒の名前と低学年で習うものだけ", () => {
  const ok = "歩香桂馬銀金角飛車王成龍四間三中一二五六七八九十千日上下左右手頭出入気音先大小人名前百早";
  const bad = new Set();
  for (const name of ["strategy.js", "advice.js", "levels.js", "story.js", "app.js", "index.html"]) {
    const src = fs.readFileSync(path.join(dir, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "").replace(/<title>.*?<\/title>/g, "");
    for (const ch of src.match(/\p{Script=Han}/gu) || []) if (!ok.includes(ch)) bad.add(`${ch}(${name})`);
  }
  assert.deepEqual([...bad], []);
});
