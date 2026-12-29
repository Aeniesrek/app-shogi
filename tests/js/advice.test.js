// 評価（◎○△×）と説明文のテスト。実行: node --test tests/js/
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../../app/static/engine.js");
const A = require("../../app/static/advice.js");
const L = require("../../app/static/levels.js");

const sq = (s) => S.square(+s[0], +s[1]);
const analyze = (sfen) => {
  const pos = new S.Position(sfen), r = new S.Searcher().run(pos, { timeMs: 800, wide: true });
  const grades = A.grade(r.moves);
  return { pos, moves: r.moves, grades, find: (m) => r.moves.find((e) => e.move === m) };
};

test("すべての合法手に評価が付き、◎は1〜3個", () => {
  for (const sfen of [S.START, "l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1"]) {
    const { pos, grades } = analyze(sfen);
    assert.deepEqual([...grades.keys()].sort(), pos.legalMoves().sort());
    const best = [...grades.values()].filter((g) => g === "best").length;
    assert.ok(best >= 1 && best <= 3);
  }
});
test("詰みの手は◎で、つみと説明する", () => {
  const { pos, grades, find } = analyze("4k4/9/4P4/9/9/9/9/9/4K4 b G 1");
  const mate = S.mkDrop(S.KI, sq("52"));
  assert.equal(grades.get(mate), "best");
  assert.match(A.whyGood(pos, find(mate))[0], /つみ/);
});
test("飛車をただで取られる手は×で、理由に飛車が出る", () => {
  // 28の飛車を24へ動かすと、23の歩に取られる
  const { pos, grades, find } = analyze("lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1");
  const m = S.mkMove(sq("28"), sq("24"), false);
  assert.equal(grades.get(m), "bad");
  assert.match(A.whyBad(pos, find(m)), /歩.*飛車.*とられちゃう/);
});
test("どの合法手でも、説明文の生成で局面が変わらない", () => {
  for (const sfen of [S.START, "l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1"]) {
    const { pos, moves } = analyze(sfen), before = pos.key(), depth = pos.undoMove.length;
    for (const e of moves) {
      for (const t of [...A.whyGood(pos, e), A.whyBad(pos, e), A.notation(pos, e.move)]) assert.ok(t && !/undefined|null/.test(t), t);
      assert.equal(pos.key(), before);
    }
    assert.equal(pos.undoMove.length, depth);
  }
});
test("動かせない理由：二歩・動けない場所・王手放置", () => {
  const p = new S.Position("4k4/9/9/9/9/9/4P4/9/4K4 b P 1");
  assert.match(A.whyIllegal(p, { drop: S.FU }, sq("55")), /はんそく/);
  assert.match(A.whyIllegal(p, { drop: S.FU }, sq("11")), /うごけなくなる/);
  assert.match(A.whyIllegal(p, { from: sq("57") }, sq("55")), /1マス/);
  const pinned = new S.Position("4k4/4r4/9/9/9/9/4G4/9/4K4 b - 1");
  assert.match(A.whyIllegal(pinned, { from: sq("57") }, sq("47")), /とられちゃう/);
});
test("CPU は必ず合法手を返す", () => {
  const { pos, moves } = analyze(S.START), legal = new Set(pos.legalMoves());
  for (const lv of L.LEVELS) for (let i = 0; i < 50; i++) assert.ok(legal.has(L.choose(lv, moves, 0)));
});
