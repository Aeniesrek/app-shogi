/* 自作エンジン用の Web Worker。CPU の指し手と、やねうら王が使えない環境での解析を計算する。 */
importScripts("engine.js", "levels.js");

const searcher = new Shogi.Searcher();
let current = 0; // 最新の依頼番号。古い依頼は途中で打ち切る

function replay({ start, moves }) {
  const pos = new Shogi.Position(start);
  for (const m of moves) pos.make(m);
  return pos;
}

/** 解析を少しずつ進め、合間に新しい依頼を受け取れるようにする。 */
async function runSliced(id, pos, options) {
  const gen = searcher.analyze(pos, options);
  let slice = performance.now();
  for (;;) {
    const { value, done } = gen.next();
    if (done) return value;
    if (performance.now() - slice > 40) {
      await new Promise((r) => setTimeout(r));
      if (current !== id) return null;
      slice = performance.now();
    }
  }
}

self.onmessage = async ({ data }) => {
  current = data.id;
  if (data.type === "stop") return;
  const pos = replay(data);
  if (data.type === "analyze") {
    const r = await runSliced(data.id, pos, { timeMs: data.ms, wide: data.wide, only: data.only });
    if (!r) return;
    // 上位の手には、その後の読み筋も付ける
    r.moves.forEach((e, i) => { e.line = i < 4 ? searcher.line(pos, e, 8) : e.reply ? [e.reply] : []; });
    postMessage({ type: "analysis", id: data.id, depth: r.depth, moves: r.moves });
  } else if (data.type === "cpu") {
    const lv = Levels.get(data.level);
    const r = await runSliced(data.id, pos, lv.search);
    if (r) postMessage({ type: "cpu", id: data.id, move: Levels.choose(lv, r.moves, data.moves.length) });
  }
};
