// 読み筋を文章にする部分のテスト。実行: node --test tests/js/
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../../app/static/engine.js");
const Story = require("../../app/static/story.js");

const sq = (s) => S.square(+s[0], +s[1]);
const mv = (t) => S.mkMove(sq(t.slice(0, 2)), sq(t.slice(2, 4)), t[4] === "+");
const line = (t) => t.split(" ").map(mv);
const plain = (t) => t.replace(/\{([^|]*)\|[^}]*\}/g, "$1");

test("角交換は、損得なしの交換として説明する", () => {
  const p = new S.Position();
  for (const m of line("7776 3334")) p.make(m);
  const key = p.key(), o = Story.outcome(p, line("8822+ 3122"), S.BLACK);
  assert.equal(p.key(), key);
  assert.equal(o.net, 0);
  assert.match(plain(Story.tell(o, true)), /角の こうかん/);
});
test("取り合いの途中で切れた読み筋から、駒得と言わない", () => {
  const p = new S.Position();
  for (const m of line("7776 3334")) p.make(m);
  assert.equal(Story.outcome(p, line("8822+"), S.BLACK), null); // 次に同銀と取り返される
});
test("どの手で駒を取れるかを言う。成り駒も数える", () => {
  const p = new S.Position("4k4/9/9/4g4/9/9/9/4R4/4K4 b - 1");
  const text = plain(Story.tell(Story.outcome(p, line("5854 5141 5453+ 4131"), S.BLACK), true));
  assert.match(text, /この 手で 金を とれて/);
  assert.match(text, /龍が できる/);
});
test("詰みまでの手数を数える", () => {
  const p = new S.Position("4k4/9/4P4/9/9/9/9/9/4K4 b G 1");
  const o = Story.outcome(p, [S.mkDrop(S.KI, sq("52"))], S.BLACK);
  assert.deepEqual([o.mate, o.plies], ["side", 1]);
});
test("ねらい：得が具体的なときだけ言う", () => {
  const p = new S.Position("4k4/9/9/4g4/9/9/9/4R4/4K4 b - 1");
  assert.match(plain(Story.threat(p, line("5854 5141"), 600).what), /金を とる/);
  assert.equal(Story.threat(p, line("5854 5141"), 50), null);
  assert.equal(Story.threat(new S.Position(), line("7776 3334"), 300), null);
});
test("不正な手が混ざった読み筋は、そこで打ち切る", () => {
  const p = new S.Position(), key = p.key();
  Story.outcome(p, [mv("7776"), mv("7776"), mv("3334")], S.BLACK);
  assert.equal(p.key(), key);
});
