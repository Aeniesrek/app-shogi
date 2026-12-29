// ルールとエンジンのテスト。実行: node --test tests/js/
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../../app/static/engine.js");

function perft(pos, depth) {
  const moves = pos.legalMoves();
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) { pos.make(m); n += perft(pos, depth - 1); pos.unmake(); }
  return n;
}
const sq = (s) => S.square(+s[0], +s[1]);
const mv = (from, to, promo) => S.mkMove(sq(from), sq(to), promo);

// 広く公開されている perft の値と照合する
test("perft: 初期局面", () => {
  const p = new S.Position();
  assert.deepEqual([1, 2, 3, 4].map((d) => perft(p, d)), [30, 900, 25470, 719731]);
});
test("perft: 合法手が最多（593手）の局面", () => {
  const p = new S.Position("R8/2K1S1SSk/4B4/9/9/9/9/9/1L1L1L3 b RBGSNLP3g3n17p 1");
  assert.deepEqual([1, 2].map((d) => perft(p, d)), [593, 105677]);
});
test("perft: 持ち駒の多い中終盤の局面", () => {
  const p = new S.Position("l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1");
  assert.deepEqual([1, 2].map((d) => perft(p, d)), [207, 28684]);
});

test("make / unmake で局面・ハッシュ・駒得が元に戻り、再計算とも一致する", () => {
  const p = new S.Position();
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const trail = [];
  for (let i = 0; i < 300; i++) {
    const ms = p.legalMoves();
    if (!ms.length) break;
    trail.push([p.key(), p.h0, p.h1, p.mat]);
    p.make(ms[rnd(ms.length)]);
    const q = new S.Position(p.key());
    assert.deepEqual([q.h0, q.h1, q.mat, q.kings], [p.h0, p.h1, p.mat, p.kings]);
  }
  while (trail.length) { p.unmake(); assert.deepEqual([p.key(), p.h0, p.h1, p.mat], trail.pop()); }
});

test("二歩・行き所のない駒は打てない", () => {
  const p = new S.Position("4k4/9/9/9/9/9/4P4/9/4K4 b PLN 1");
  const drops = p.legalMoves().filter((m) => S.moveDrop(m));
  assert.ok(!drops.some((m) => S.moveDrop(m) === S.FU && S.FILE[S.moveTo(m)] === 5));
  assert.ok(!drops.some((m) => S.moveDrop(m) <= S.KY && S.RANK[S.moveTo(m)] === 1));
  assert.ok(!drops.some((m) => S.moveDrop(m) === S.KE && S.RANK[S.moveTo(m)] <= 2));
});
test("打ち歩詰めは反則。同じ場所でも突き歩詰めは指せる", () => {
  // 後手玉11。12歩を打つと詰む形（22金が13の飛車にひもで守られ、逃げ道がない）
  const drop = new S.Position("7nk/9/7G1/9/9/9/9/9/K7L b P 1");
  const at12 = S.mkDrop(S.FU, sq("12"));
  drop.make(at12); assert.ok(drop.inCheck()); drop.unmake();
  assert.ok(!drop.legalMoves().includes(at12));
  const push = new S.Position("7nk/9/7GP/9/9/9/9/9/K7L b - 1");
  assert.ok(push.legalMoves().includes(mv("13", "12", false)));
});

test("1手詰めを見つける", () => {
  const one = new S.Position("4k4/9/4P4/9/9/9/9/9/4K4 b G 1");
  const r = new S.Searcher().run(one, { timeMs: 1000, wide: true });
  assert.equal(r.moves[0].move, S.mkDrop(S.KI, sq("52")));
  assert.equal(r.moves[0].score, S.MATE - 1);
});
test("ただで取れる飛車を取る", () => {
  const p = new S.Position("4k4/9/9/4r4/9/4L4/9/9/4K4 b - 1");
  assert.equal(new S.Searcher().run(p, { timeMs: 500 }).moves[0].move, mv("56", "54", false));
});
test("ヒント用の解析は、合法手すべてに点数を付ける", () => {
  const r = new S.Searcher().run(new S.Position(), { timeMs: 800, wide: true });
  assert.equal(new Set(r.moves.map((e) => e.move)).size, 30);
  assert.ok(r.depth >= 3);
});
test("静的交換評価は局面を変えない", () => {
  const p = new S.Position("l6nl/5+P1gk/2np1S3/p1p4Pp/3P2Sp1/1PPb2P1P/P5GS1/R8/LN4bKL w RGgsn5p 1");
  const before = p.key();
  for (const m of p.legalMoves()) p.see(m);
  assert.equal(p.key(), before);
});
