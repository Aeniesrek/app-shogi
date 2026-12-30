/*
 * 局面を調べるエンジンの窓口。
 *   やねうら王（vendor/yaneuraou）… 強い。SharedArrayBuffer が使える環境（localhost か HTTPS で、COOP/COEP ヘッダーあり）だけで動く
 *   やねうら王（Android アプリ）  … WebView では SharedArrayBuffer が使えないため、アプリが同じ版の実行ファイルを起動する
 *   自作エンジン（worker.js）     … 上が使えない環境での代わり
 * どちらも、この端末の中だけで計算する。外部のサービスには接続しない。
 */
"use strict";
const Brain = (() => {
  const S = Shogi, LETTER = ["", "P", "L", "N", "S", "G", "B", "R"], ROW = "abcdefghi";
  const sq = (s) => S.FILE[s] + ROW[S.RANK[s] - 1];
  const toUsi = (m) => (S.moveDrop(m) ? `${LETTER[S.moveDrop(m)]}*${sq(S.moveTo(m))}` : sq(S.moveFrom(m)) + sq(S.moveTo(m)) + (S.movePromo(m) ? "+" : ""));
  const at = (t) => S.square(+t[0], ROW.indexOf(t[1]) + 1);
  const fromUsi = (u) => (u[1] === "*" ? S.mkDrop(LETTER.indexOf(u[0]), at(u.slice(2))) : S.mkMove(at(u), at(u.slice(2)), u[4] === "+"));

  // ---- やねうら王 ----
  /** Android アプリ内のやねうら王。android/ の MainActivity が window.ShogiNative を提供する。 */
  function nativeEngine() {
    let listener = null;
    window.__engineLine = (line) => listener?.(line);
    if (!window.ShogiNative.start()) throw new Error("アプリ内のやねうら王を起動できない");
    return { postMessage: (cmd) => window.ShogiNative.send(cmd), addMessageListener: (f) => { listener = f; } };
  }
  async function wasmEngine() {
    if (!self.crossOriginIsolated || typeof SharedArrayBuffer === "undefined") throw new Error("SharedArrayBuffer が使えない環境");
    await new Promise((ok, ng) => {
      const s = document.createElement("script");
      s.src = "vendor/yaneuraou/yaneuraou.k-p.js"; s.onload = ok; s.onerror = () => ng(new Error("やねうら王を読み込めない"));
      document.head.append(s);
    });
    return YaneuraOu_K_P();
  }
  async function yaneuraou() {
    const engine = window.ShogiNative ? nativeEngine() : await wasmEngine();
    let listener = null;
    engine.addMessageListener((l) => listener?.(l));
    const until = (cmd, word) => new Promise((ok, ng) => {
      setTimeout(() => ng(new Error(`やねうら王が ${cmd} に応答しない`)), 30000); // 応答後の呼び出しは無視される
      listener = (l) => l.startsWith(word) && ok(); engine.postMessage(cmd);
    });
    await until("usi", "usiok");
    const threads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    for (const [k, v] of [["Threads", threads], ["USI_Hash", 64], ["FV_SCALE", 24], ["GenerateAllLegalMoves", "true"], ["PvInterval", 0]]) engine.postMessage(`setoption name ${k} value ${v}`);
    await until("isready", "readyok");

    return {
      name: "yaneuraou",
      stop: () => engine.postMessage("stop"),
      run({ sfen, moves = [], ms, multi = 1, only }, onInfo) {
        return new Promise((done) => {
          const rows = new Map(); // multipv の番号 → 最新の結果
          let depth = 0;
          const collect = () => {
            const seen = new Map();
            for (const e of rows.values()) if (!seen.has(e.move) || seen.get(e.move).depth < e.depth) seen.set(e.move, e);
            return { depth, moves: [...seen.values()].sort((a, b) => b.score - a.score) };
          };
          listener = (l) => {
            if (l.startsWith("bestmove")) { listener = null; return done(collect()); }
            const m = l.match(/^info depth (\d+).* score (cp|mate) (\S+)(.*) pv (.+)$/);
            if (!m || /bound/.test(l)) return;
            const line = m[5].trim().split(/\s+/).filter((u) => /^[1-9PLNSGBR][a-i*][1-9][a-i]\+?$/.test(u)).map(fromUsi);
            if (!line.length) return;
            // 「勝ちはほぼ確実」のときに非常に大きな cp を返すことがあるため、詰みの点数と混ざらない範囲に収める
            const limit = S.MATE_BOUND - 1;
            const n = parseInt(m[3], 10), score = m[2] === "cp" ? Math.max(-limit, Math.min(limit, n)) : m[3][0] === "-" ? -S.MATE + (Math.abs(n) || 1) : S.MATE - (n || 1);
            depth = +m[1];
            const idx = +(l.match(/ multipv (\d+)/)?.[1] ?? 1);
            rows.set(idx, { move: line[0], score, reply: line[1] || 0, line: line.slice(1), depth, bound: false });
            if (idx === 1) onInfo?.(score, depth);
          };
          engine.postMessage(`setoption name MultiPV value ${multi}`);
          engine.postMessage(`position sfen ${sfen}${/ \d+$/.test(sfen) ? "" : " 1"}${moves.length ? " moves " + moves.map(toUsi).join(" ") : ""}`);
          engine.postMessage(`go movetime ${ms}${only ? " searchmoves " + only.map(toUsi).join(" ") : ""}`);
        });
      },
    };
  }

  // ---- 自作エンジン ----
  function fallback() {
    const w = new Worker("worker.js");
    let id = 0, finish = null;
    w.onmessage = ({ data }) => { if (data.id === id && data.type === "analysis") { const f = finish; finish = null; f?.(data); } };
    return {
      name: "own",
      stop() { w.postMessage({ type: "stop", id: ++id }); const f = finish; finish = null; f?.({ depth: 0, moves: [] }); },
      run({ sfen, moves = [], ms, multi = 1, only }) {
        return new Promise((done) => { finish = done; w.postMessage({ type: "analyze", id: ++id, start: sfen, moves, ms, wide: multi > 1, only }); });
      },
    };
  }

  /** 1つずつ順番に調べる。cancel すると、待っているものも含めてすべて null で終わる。 */
  function create() {
    let engine = null, generation = 0, running = false, tail = Promise.resolve();
    const ready = yaneuraou().catch((e) => { console.info("自作エンジンを使います:", e.message); return fallback(); }).then((e) => (engine = e));
    return {
      ready: ready.then((e) => e.name),
      get name() { return engine?.name; },
      cancel() { generation++; if (running) engine.stop(); },
      search(req, onInfo) {
        const gen = generation;
        const job = tail.then(() => ready).then(async () => {
          if (gen !== generation) return null;
          running = true;
          const r = await engine.run(req, (s, d) => gen === generation && onInfo?.(s, d));
          running = false;
          return gen === generation && r.moves.length ? r : null;
        });
        tail = job.catch(() => { running = false; });
        return job;
      },
    };
  }
  return { create, toUsi, fromUsi };
})();
