/*
 * CPU の強さの定義。
 *   search … エンジンに渡す探索条件
 *   noise  … 点数に加える乱数の大きさ（歩1枚 ≒ 100）。大きいほど間違えやすい
 *   random … 何も考えずに指す確率
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Levels = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const LEVELS = [
    { id: 1, name: "はじめて", note: "よく まちがえるよ", search: { maxDepth: 1, timeMs: 300, wide: true }, noise: 420, random: 0.4 },
    { id: 2, name: "やさしい", note: "ときどき まちがえるよ", search: { maxDepth: 1, timeMs: 300, wide: true }, noise: 200, random: 0.12 },
    { id: 3, name: "ふつう", note: "すこし さきを よむよ", search: { maxDepth: 2, timeMs: 500, wide: true }, noise: 90, random: 0 },
    { id: 4, name: "つよい", note: "しっかり よむよ", search: { maxDepth: 4, timeMs: 900, wide: true }, noise: 25, random: 0 },
    { id: 5, name: "とても つよい", note: "ほんきで よむよ", search: { maxDepth: 12, timeMs: 2500, wide: false }, noise: 0, random: 0 },
  ];
  const get = (id) => LEVELS.find((l) => l.id === id) || LEVELS[0];
  const gauss = (rng) => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());

  function choose(level, moves, ply, rng = Math.random) {
    if (!moves.length) return 0;
    if (rng() < level.random) return moves[Math.floor(rng() * moves.length)].move;
    // 序盤は、差が小さい手から選んで毎回ちがう将棋になるようにする
    const noise = Math.max(level.noise, level.search.wide && ply < 12 ? 15 : 0);
    if (!noise) return moves[0].move;
    let best = null, top = -Infinity;
    for (const e of moves) {
      const v = e.score + gauss(rng) * noise;
      if (v > top) { top = v; best = e; }
    }
    return best.move;
  }
  return { LEVELS, get, choose };
});
