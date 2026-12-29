/* 思考用 Web Worker。画面を止めずに、ヒントの解析と CPU の指し手を計算する。 */
importScripts("engine.js", "levels.js");

const searcher = new Shogi.Searcher();
let current = 0; // 最新の依頼番号。古い依頼は途中で打ち切る

function replay({ start, moves }) {
  const pos = new Shogi.Position(start);
  for (const m of moves) pos.make(m);
  return pos;
}

/** 解析を少しずつ進め、合間に新しい依頼を受け取れるようにする。 */
async function runSliced(id, pos, options, onIteration) {
  const gen = searcher.analyze(pos, options);
  let slice = performance.now();
  for (;;) {
    const { value, done } = gen.next();
    if (done) return value;
    if (value) onIteration?.(value);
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
  if (data.type === "hint") {
    const t0 = performance.now();
    let early = false;
    const send = (r, final) => postMessage({ type: "hint", id: data.id, final, depth: r.depth, moves: r.moves });
    const r = await runSliced(data.id, pos, { timeMs: data.timeMs, wide: true }, (it) => {
      if (!early && it.depth >= 3 && performance.now() - t0 > 250) { early = true; send(it, false); }
    });
    if (r) {
      // 上位の手には、その後の読み筋も付ける
      for (const e of r.moves.slice(0, 3)) e.line = searcher.line(pos, e, 4);
      send(r, true);
    }
  } else if (data.type === "cpu") {
    const lv = Levels.get(data.level);
    const r = await runSliced(data.id, pos, lv.search);
    if (r) postMessage({ type: "cpu", id: data.id, move: Levels.choose(lv, r.moves, data.moves.length) });
  }
};
