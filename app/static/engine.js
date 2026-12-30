/*
 * 将棋のルールと探索エンジン（依存ライブラリなし）。
 * ブラウザのメインスレッド・Web Worker・Node.js（テスト）で同じファイルを使う。
 *
 * 盤面は番兵付きの1次元配列（11列×13行）。idx = (段 + 1) * 11 + 筋。
 *   筋 1〜9（右端が1筋）、段 1〜9（上端が一段目＝後手陣）
 * 駒コードは (手番 << 4) | 駒種。0 は空マス、32 は盤外。
 * 指し手は整数：移動先 | 移動元 << 8 | 成り << 16 | 打つ駒種 << 17
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Shogi = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const W = 11, SIZE = 143, WALL = 32;
  const BLACK = 0, WHITE = 1; // 先手, 後手
  const FU = 1, KY = 2, KE = 3, GI = 4, KI = 5, KA = 6, HI = 7, OU = 8;
  const TO = 9, NY = 10, NK = 11, NG = 12, UM = 14, RY = 15;
  const INF = 32000, MATE = 30000, MATE_BOUND = 29000;

  const RANK = new Int8Array(SIZE), FILE = new Int8Array(SIZE);
  const SQUARES = [];
  for (let r = 1; r <= 9; r++) {
    for (let f = 1; f <= 9; f++) {
      const i = (r + 1) * W + f;
      RANK[i] = r; FILE[i] = f; SQUARES.push(i);
    }
  }
  const square = (file, rank) => (rank + 1) * W + file;
  const relRank = (c, sq) => (c === BLACK ? RANK[sq] : 10 - RANK[sq]); // 手番側から見た段（1＝敵陣の最奥）

  // ---- 駒の動き（先手から見た向き。後手は符号を反転する） ----
  const GOLD = [-11, -12, -10, -1, 1, 11];
  const DIAG = [-12, -10, 10, 12], ORTH = [-11, -1, 1, 11];
  const STEPS = [], SLIDES = [];
  for (let t = 0; t < 16; t++) { STEPS[t] = []; SLIDES[t] = []; }
  STEPS[FU] = [-11]; STEPS[KE] = [-23, -21]; STEPS[GI] = [-11, -12, -10, 10, 12];
  for (const t of [KI, TO, NY, NK, NG]) STEPS[t] = GOLD;
  STEPS[OU] = [...DIAG, ...ORTH]; STEPS[UM] = ORTH; STEPS[RY] = DIAG;
  SLIDES[KY] = [-11]; SLIDES[KA] = SLIDES[UM] = DIAG; SLIDES[HI] = SLIDES[RY] = ORTH;
  const STEP = [], SLIDE = []; // 駒コード（手番込み）→ 移動量
  for (let c = 0; c < 2; c++) {
    for (let t = 0; t < 16; t++) {
      const s = c === BLACK ? 1 : -1;
      STEP[(c << 4) | t] = Int8Array.from(STEPS[t], (d) => d * s);
      SLIDE[(c << 4) | t] = Int8Array.from(SLIDES[t], (d) => d * s);
    }
  }
  const DIRS = [-12, -11, -10, -1, 1, 10, 11, 12]; // DIRS[7 - i] === -DIRS[i]
  const CAN_STEP = new Uint8Array(32 * 8), CAN_SLIDE = new Uint8Array(32 * 8);
  for (let p = 0; p < 32; p++) {
    if (!STEP[p]) continue;
    for (let i = 0; i < 8; i++) {
      if (STEP[p].includes(DIRS[i])) CAN_STEP[p * 8 + i] = 1;
      if (SLIDE[p].includes(DIRS[i])) CAN_SLIDE[p * 8 + i] = 1;
    }
  }

  // ---- 駒の価値 ----
  const VAL = [0, 100, 300, 320, 500, 560, 800, 1000, 0, 560, 540, 545, 555, 0, 1120, 1320, 0];
  const HAND_VAL = [0, 110, 320, 350, 530, 600, 860, 1080];
  const baseType = (t) => (t === OU ? OU : t & 7);
  const CAPTURE_VAL = VAL.map((v, t) => (t === OU ? 20000 : v + (HAND_VAL[t & 7] || 0)));
  const PROMOTABLE = [0, 1, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];

  // ---- 位置の評価（先手視点。[駒コード * SIZE + マス]） ----
  const PST = new Int16Array(32 * SIZE);
  function pstValue(t, f, r) {
    const center = 4 - Math.abs(5 - f);
    switch (t) {
      case FU: {
        let v = [0, 0, 45, 35, 22, 14, 6, 0, 0, 0][r];
        if (f === 7 && r === 6) v += 26;
        if (f === 3 && r === 6) v += 4;
        if (f === 6 && r === 6) v += 6;
        return v;
      }
      case KY: return r === 9 ? 6 : 0;
      case KE: return r === 7 ? 8 : r <= 5 && r > 3 ? -10 : 0;
      case GI: return [0, 6, 8, 10, 14, 18, 20, 14, 4, -10][r] + center * 2;
      case KI: return r === 8 ? 12 + center : r === 7 ? 6 + center : r === 9 ? center : r <= 3 ? 10 : -14;
      case KA: return r === 8 && f === 8 ? 4 : r <= 3 ? 10 : r === 7 ? 6 : 0;
      case HI: return r <= 3 ? 30 : r === 8 ? 10 : r === 9 ? 2 : r <= 6 ? 0 : -12;
      case RY: return r <= 4 ? 40 : 10;
      case UM: return r <= 4 || r >= 7 ? 25 : 10;
      case OU: {
        if (r <= 3) return 20;
        if (r <= 7) return [0, 0, 0, 0, -110, -130, -110, -65][r];
        const row9 = [0, 18, 26, 22, 6, -10, 4, 22, 28, 20], row8 = [0, 20, 44, 34, 12, -24, 14, 38, 46, 22];
        return r === 8 ? row8[f] : row9[f];
      }
      default: return 0;
    }
  }
  for (const s of SQUARES) {
    for (let t = 1; t < 16; t++) {
      PST[t * SIZE + s] = pstValue(t, FILE[s], RANK[s]);
      PST[(16 + t) * SIZE + s] = -pstValue(t, 10 - FILE[s], 10 - RANK[s]);
    }
  }
  //                0 歩 香 桂 銀  金  角 飛 王 と  杏  圭  全    馬  龍
  const ATTACK_W = [0, 2, 2, 5, 11, 13, 5, 7, 0, 13, 12, 12, 13, 0, 13, 15]; // 敵玉への近さ
  const GUARD_W = [0, 3, 1, 2, 10, 13, 2, 0, 0, 10, 9, 9, 10, 0, 13, 4]; // 自玉への近さ
  const NEAR = [0, 3, 2, 1, 0, 0, 0, 0, 0, 0];
  const HAND_THREAT = [0, 1, 2, 3, 6, 8, 6, 9];

  // ---- 囲い（先手から見た座標 [駒種, 筋, 段]。先頭は玉）。評価と、解説（strategy.js）の両方で使う ----
  // camp: R＝右側（振り飛車）/ L＝左側（居飛車）。weight: 駒が1つそろうごとの加点
  const CASTLES = [
    { id: "mino", weight: 13, camp: "R", men: [[OU, 2, 8], [GI, 3, 8], [KI, 4, 9], [KI, 5, 8]] },
    { id: "takamino", weight: 13, camp: "R", men: [[OU, 2, 8], [GI, 3, 8], [KI, 4, 9], [KI, 4, 7]] },
    { id: "ginkan", weight: 13, camp: "R", men: [[OU, 2, 8], [GI, 2, 7], [KI, 3, 8], [KI, 4, 7]] },
    { id: "furiana", weight: 10, camp: "R", men: [[OU, 1, 9], [KY, 1, 8], [GI, 2, 8], [KI, 3, 9]] },
    { id: "kinmuso", weight: 4, camp: "R", men: [[OU, 3, 8], [GI, 2, 8], [KI, 4, 8], [KI, 5, 8]] },
    { id: "yagura", weight: 11, camp: "L", men: [[OU, 8, 8], [GI, 7, 7], [KI, 7, 8], [KI, 6, 7]] },
    { id: "funa", weight: 9, camp: "L", men: [[OU, 7, 8], [GI, 7, 9], [KI, 6, 9], [KI, 5, 8]] },
    { id: "hidarimino", weight: 10, camp: "L", men: [[OU, 8, 8], [GI, 7, 8], [KI, 6, 9], [KI, 5, 8]] },
    { id: "ibiana", weight: 10, camp: "L", men: [[OU, 9, 9], [KY, 9, 8], [GI, 8, 8], [KI, 7, 9]] },
    { id: "gangi", weight: 9, camp: "L", men: [[OU, 6, 9], [GI, 6, 7], [KI, 7, 8], [KI, 5, 8]] },
  ];
  /** 手番 c から見た筋・段 → マス。 */
  const sideSquare = (c, f, r) => (c === BLACK ? square(f, r) : square(10 - f, 10 - r));
  // 駒組みの評価用に、手番ごとに [マス, 駒コード] へ展開しておく
  const flat = (c, men) => men.flatMap(([t, f, r]) => [sideSquare(c, f, r), (c << 4) | t]);
  const CASTLE_AT = [0, 1].map((c) => {
    const at = {};
    for (const k of CASTLES) { const key = sideSquare(c, k.men[0][1], k.men[0][2]); (at[key] = at[key] ?? []).push(Int16Array.from([k.weight, ...flat(c, k.men.slice(1))])); }
    return at;
  });
  // [駒種, 筋, 段, 点数]
  const SHAPE_R = [[GI, 3, 8, 9], [KI, 5, 8, 8], [KI, 4, 9, 6], [GI, 7, 8, 8], [GI, 6, 7, 10], [GI, 2, 8, -14], [KA, 7, 7, 8], [FU, 6, 6, 10], [FU, 1, 6, 9], [FU, 2, 6, -16], [FU, 3, 6, -6], [FU, 8, 6, -10]];
  const SHAPE_L = [[KI, 7, 8, 8], [GI, 7, 7, 8], [GI, 6, 8, 5], [GI, 4, 8, 7], [KI, 5, 8, 7], [FU, 8, 6, -14], [FU, 9, 6, 2], [FU, 1, 6, 2], [FU, 6, 6, -6]];
  const SHAPES = [SHAPE_R, SHAPE_L].map((list) => [0, 1].map((c) =>
    Int16Array.from(list.flatMap(([t, f, r, v]) => [sideSquare(c, f, r), (c << 4) | t, v]))));

  // ---- Zobrist ハッシュ（32bit × 2） ----
  let seed = 20261230;
  const rnd32 = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) | 0;
  };
  const ZP = [new Int32Array(32 * SIZE), new Int32Array(32 * SIZE)];
  const ZH = [new Int32Array(2 * 8 * 19), new Int32Array(2 * 8 * 19)];
  for (const z of [...ZP, ...ZH]) for (let i = 0; i < z.length; i++) z[i] = rnd32();
  const ZS = [rnd32(), rnd32()];

  const mkMove = (from, to, promo) => to | (from << 8) | (promo ? 1 << 16 : 0);
  const mkDrop = (t, to) => to | (t << 17);
  const moveTo = (m) => m & 255;
  const moveFrom = (m) => (m >> 8) & 255;
  const movePromo = (m) => (m >> 16) & 1;
  const moveDrop = (m) => m >> 17;

  const SFEN_CH = ["", "P", "L", "N", "S", "G", "B", "R", "K"];
  const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

  class Position {
    constructor(sfen = START) {
      this.board = new Uint8Array(SIZE);
      this.hands = [new Uint8Array(8), new Uint8Array(8)];
      this.kings = [0, 0];
      this.undoMove = []; this.undoCap = []; this.undoH0 = []; this.undoH1 = [];
      this.load(sfen);
    }

    load(sfen) {
      const [rows, side, hand] = sfen.trim().split(/\s+/);
      this.board.fill(WALL);
      for (const s of SQUARES) this.board[s] = 0;
      this.hands[0].fill(0); this.hands[1].fill(0);
      this.kings = [0, 0];
      this.undoMove.length = this.undoCap.length = this.undoH0.length = this.undoH1.length = 0;
      rows.split("/").forEach((row, ri) => {
        let f = 9, promo = 0;
        for (const ch of row) {
          if (ch === "+") promo = 8;
          else if (ch >= "1" && ch <= "9") f -= +ch;
          else {
            const t = SFEN_CH.indexOf(ch.toUpperCase());
            const c = ch === ch.toUpperCase() ? BLACK : WHITE;
            const s = square(f, ri + 1);
            this.board[s] = (c << 4) | (t + promo);
            if (t === OU) this.kings[c] = s;
            promo = 0; f--;
          }
        }
      });
      if (hand && hand !== "-") {
        let n = "";
        for (const ch of hand) {
          if (ch >= "0" && ch <= "9") n += ch;
          else {
            this.hands[ch === ch.toUpperCase() ? BLACK : WHITE][SFEN_CH.indexOf(ch.toUpperCase())] = n ? +n : 1;
            n = "";
          }
        }
      }
      this.turn = side === "w" ? WHITE : BLACK;
      this.refresh();
      return this;
    }

    refresh() {
      let mat = 0, h0 = 0, h1 = 0;
      for (const s of SQUARES) {
        const p = this.board[s];
        if (!p) continue;
        mat += p >> 4 ? -VAL[p & 15] : VAL[p & 15];
        h0 ^= ZP[0][p * SIZE + s]; h1 ^= ZP[1][p * SIZE + s];
      }
      for (let c = 0; c < 2; c++) {
        for (let t = 1; t < 8; t++) {
          const n = this.hands[c][t];
          mat += (c ? -1 : 1) * HAND_VAL[t] * n;
          h0 ^= ZH[0][(c * 8 + t) * 19 + n]; h1 ^= ZH[1][(c * 8 + t) * 19 + n];
        }
      }
      if (this.turn) { h0 ^= ZS[0]; h1 ^= ZS[1]; }
      this.mat = mat; this.h0 = h0; this.h1 = h1;
    }

    /** 手数を除いた SFEN。同一局面の判定（千日手）にも使う。 */
    key() {
      const rows = [];
      for (let r = 1; r <= 9; r++) {
        let row = "", gap = 0;
        for (let f = 9; f >= 1; f--) {
          const p = this.board[square(f, r)];
          if (!p) { gap++; continue; }
          if (gap) { row += gap; gap = 0; }
          const t = p & 15, ch = SFEN_CH[t > 8 ? t - 8 : t];
          row += (t > 8 ? "+" : "") + (p >> 4 ? ch.toLowerCase() : ch);
        }
        rows.push(row + (gap || ""));
      }
      let hand = "";
      for (let c = 0; c < 2; c++) {
        for (let t = 7; t >= 1; t--) {
          const n = this.hands[c][t], ch = SFEN_CH[t];
          if (n) hand += (n > 1 ? n : "") + (c ? ch.toLowerCase() : ch);
        }
      }
      return `${rows.join("/")} ${this.turn ? "w" : "b"} ${hand || "-"}`;
    }

    _hand(c, t, delta) {
      const h = this.hands[c], k = (c * 8 + t) * 19;
      this.h0 ^= ZH[0][k + h[t]]; this.h1 ^= ZH[1][k + h[t]];
      h[t] += delta;
      this.h0 ^= ZH[0][k + h[t]]; this.h1 ^= ZH[1][k + h[t]];
    }

    make(m) {
      const c = this.turn, sign = c ? -1 : 1, to = m & 255, drop = m >> 17, b = this.board;
      this.undoMove.push(m); this.undoH0.push(this.h0); this.undoH1.push(this.h1);
      let cap = 0;
      if (drop) {
        const p = (c << 4) | drop;
        this._hand(c, drop, -1);
        b[to] = p;
        this.h0 ^= ZP[0][p * SIZE + to]; this.h1 ^= ZP[1][p * SIZE + to];
        this.mat += sign * (VAL[drop] - HAND_VAL[drop]);
      } else {
        const from = (m >> 8) & 255, p = b[from], np = m & 65536 ? p | 8 : p;
        cap = b[to];
        this.h0 ^= ZP[0][p * SIZE + from] ^ ZP[0][np * SIZE + to];
        this.h1 ^= ZP[1][p * SIZE + from] ^ ZP[1][np * SIZE + to];
        if (cap) {
          const t = cap & 15;
          this.h0 ^= ZP[0][cap * SIZE + to]; this.h1 ^= ZP[1][cap * SIZE + to];
          this._hand(c, t & 7, 1);
          this.mat += sign * CAPTURE_VAL[t];
        }
        if (np !== p) this.mat += sign * (VAL[np & 15] - VAL[p & 15]);
        b[from] = 0; b[to] = np;
        if ((p & 15) === OU) this.kings[c] = to;
      }
      this.undoCap.push(cap);
      this.turn = c ^ 1;
      this.h0 ^= ZS[0]; this.h1 ^= ZS[1];
    }

    unmake() {
      const m = this.undoMove.pop(), cap = this.undoCap.pop();
      const c = (this.turn ^= 1), sign = c ? -1 : 1, to = m & 255, drop = m >> 17, b = this.board;
      if (drop) {
        b[to] = 0; this.hands[c][drop]++;
        this.mat -= sign * (VAL[drop] - HAND_VAL[drop]);
      } else {
        const from = (m >> 8) & 255, np = b[to], p = m & 65536 ? np & ~8 : np;
        b[from] = p; b[to] = cap;
        if (np !== p) this.mat -= sign * (VAL[np & 15] - VAL[p & 15]);
        if (cap) { this.hands[c][cap & 7]--; this.mat -= sign * CAPTURE_VAL[cap & 15]; }
        if ((p & 15) === OU) this.kings[c] = from;
      }
      this.h0 = this.undoH0.pop(); this.h1 = this.undoH1.pop();
    }

    makeNull() {
      this.undoMove.push(0); this.undoCap.push(0); this.undoH0.push(this.h0); this.undoH1.push(this.h1);
      this.turn ^= 1; this.h0 ^= ZS[0]; this.h1 ^= ZS[1];
    }
    unmakeNull() {
      this.undoMove.pop(); this.undoCap.pop();
      this.turn ^= 1; this.h0 = this.undoH0.pop(); this.h1 = this.undoH1.pop();
    }

    isAttacked(sq, by) {
      const b = this.board;
      for (let i = 0; i < 8; i++) {
        const d = DIRS[i];
        let s = sq + d, p = b[s];
        if (p) {
          if (p < WALL && p >> 4 === by && (CAN_STEP[p * 8 + 7 - i] | CAN_SLIDE[p * 8 + 7 - i])) return true;
          continue;
        }
        do { s += d; p = b[s]; } while (!p);
        if (p < WALL && p >> 4 === by && CAN_SLIDE[p * 8 + 7 - i]) return true;
      }
      return by === BLACK
        ? b[sq + 21] === KE || b[sq + 23] === KE
        : b[sq - 21] === (16 | KE) || b[sq - 23] === (16 | KE);
    }

    /** sq に利いている by 側の駒の位置をすべて返す。 */
    attackers(sq, by) {
      const b = this.board, out = [];
      for (let i = 0; i < 8; i++) {
        const d = DIRS[i];
        let s = sq + d, near = true;
        while (!b[s]) { s += d; near = false; }
        const p = b[s];
        if (p < WALL && p >> 4 === by && (CAN_SLIDE[p * 8 + 7 - i] || (near && CAN_STEP[p * 8 + 7 - i]))) out.push(s);
      }
      const k = by === BLACK ? 1 : -1;
      for (const d of [21, 23]) if (b[sq + d * k] === ((by << 4) | KE)) out.push(sq + d * k);
      return out;
    }

    inCheck(c = this.turn) { return this.kings[c] !== 0 && this.isAttacked(this.kings[c], c ^ 1); }

    /** s の駒が動ける（利いている）マス。味方の駒があるマスは withOwn のときだけ含める。 */
    reach(s, withOwn = false) {
      const b = this.board, p = b[s], c = p >> 4, out = [];
      const add = (t) => { if (b[t] < WALL && (withOwn || !b[t] || b[t] >> 4 !== c)) out.push(t); };
      for (const d of STEP[p]) add(s + d);
      for (const d of SLIDE[p]) {
        let t = s + d;
        while (!b[t]) { out.push(t); t += d; }
        add(t);
      }
      return out;
    }

    /**
     * 疑似合法手（自玉の王手放置を除外していない手）を out[n..] に書き込み、末尾の位置を返す。
     * mode 0: 探索用（歩・角・飛の不成を省く） / 1: 駒を取る手と歩の成り / 2: すべて
     */
    generate(out, n, mode) {
      const b = this.board, c = this.turn, enemy = c ^ 1;
      let pawnFiles = 0;
      for (let r = 2; r <= 10; r++) {
        for (let s = r * W + 1, e = s + 9; s < e; s++) {
          const p = b[s];
          if (!p || p >> 4 !== c) continue;
          const t = p & 15;
          if (t === FU) pawnFiles |= 1 << FILE[s];
          const fromZone = relRank(c, s) <= 3, can = PROMOTABLE[t];
          const steps = STEP[p], slides = SLIDE[p];
          for (let i = 0; i < steps.length; i++) {
            const to = s + steps[i], q = b[to];
            if (q >= WALL || (q && q >> 4 === c)) continue;
            n = this._push(out, n, mode, s, to, t, q, can, fromZone, c);
          }
          for (let i = 0; i < slides.length; i++) {
            const d = slides[i];
            let to = s + d;
            for (;;) {
              const q = b[to];
              if (q >= WALL || (q && q >> 4 === c)) break;
              n = this._push(out, n, mode, s, to, t, q, can, fromZone, c);
              if (q) break;
              to += d;
            }
          }
        }
      }
      if (mode === 1) return n;
      const h = this.hands[c];
      if (!(h[1] | h[2] | h[3] | h[4] | h[5] | h[6] | h[7])) return n;
      for (let r = 2; r <= 10; r++) {
        for (let s = r * W + 1, e = s + 9; s < e; s++) {
          if (b[s]) continue;
          const rr = relRank(c, s);
          for (let t = 1; t < 8; t++) {
            if (!h[t]) continue;
            if (t <= KY && rr === 1) continue;
            if (t === KE && rr <= 2) continue;
            if (t === FU && pawnFiles & (1 << FILE[s])) continue; // 二歩
            out[n++] = s | (t << 17);
          }
        }
      }
      return n;
    }

    _push(out, n, mode, from, to, t, captured, can, fromZone, c) {
      const rr = relRank(c, to), base = to | (from << 8);
      if (can && (fromZone || rr <= 3)) {
        if (mode !== 1 || captured || t === FU || t >= KA) out[n++] = base | 65536;
        const must = (t <= KY && rr === 1) || (t === KE && rr <= 2);
        if (must) return n;
        if (mode !== 2 && (t === FU || t >= KA)) return n;
        if (mode === 1 && !captured) return n;
        out[n++] = base;
      } else if (mode !== 1 || captured) out[n++] = base;
      return n;
    }

    /** 直前に make した手が、王手放置・打ち歩詰めの反則でないか。 */
    lastMoveLegal() {
      const mover = this.turn ^ 1;
      if (this.kings[mover] && this.isAttacked(this.kings[mover], this.turn)) return false;
      const m = this.undoMove[this.undoMove.length - 1];
      if (m >> 17 === FU) {
        const king = this.kings[this.turn];
        if (king && (m & 255) + (mover ? W : -W) === king && !this.hasLegalMove()) return false; // 打ち歩詰め
      }
      return true;
    }

    hasLegalMove() {
      const buf = [], n = this.generate(buf, 0, 2);
      for (let i = 0; i < n; i++) {
        this.make(buf[i]);
        const mover = this.turn ^ 1;
        // 王手されている側が歩を打って詰ますことはできるが、判定の再帰は1段で十分（lastMoveLegal を使う）
        const ok = !(this.kings[mover] && this.isAttacked(this.kings[mover], this.turn)) &&
          (buf[i] >> 17 !== FU || this.lastMoveLegal());
        this.unmake();
        if (ok) return true;
      }
      return false;
    }

    legalMoves() {
      const buf = [], n = this.generate(buf, 0, 2), out = [];
      for (let i = 0; i < n; i++) {
        this.make(buf[i]);
        if (this.lastMoveLegal()) out.push(buf[i]);
        this.unmake();
      }
      return out;
    }

    /** 手 m のあと、移動先で駒の取り合いになったときの損得（静的交換評価）。 */
    see(m) {
      const b = this.board, to = m & 255, from = (m >> 8) & 255, drop = m >> 17;
      let side = this.turn;
      const saved = [];
      const put = (s, v) => { saved.push(s, b[s]); b[s] = v; };
      const mover = drop ? (side << 4) | drop : b[from];
      const placed = m & 65536 ? mover | 8 : mover;
      const gain = [CAPTURE_VAL[b[to] & 15] * (b[to] ? 1 : 0) + VAL[placed & 15] - VAL[mover & 15]];
      let onSq = CAPTURE_VAL[placed & 15];
      if (!drop) put(from, 0);
      put(to, placed);
      side ^= 1;
      let d = 0;
      for (; d < 30; ) {
        let best = 0, bv = 1e9;
        for (const s of this.attackers(to, side)) {
          const v = CAPTURE_VAL[b[s] & 15];
          if (v < bv) { bv = v; best = s; }
        }
        if (!best) break;
        d++;
        gain[d] = onSq - gain[d - 1];
        onSq = bv;
        const p = b[best];
        put(best, 0); b[to] = p;
        side ^= 1;
      }
      while (d > 0) { gain[d - 1] = -Math.max(-gain[d - 1], gain[d]); d--; }
      for (let i = saved.length - 2; i >= 0; i -= 2) b[saved[i]] = saved[i + 1];
      return gain[0];
    }

    /**
     * 駒組みの評価。飛車の位置で居飛車・振り飛車を見分け、それぞれに合う玉の位置と囲いを高く評価する。
     * これが無いと、振り飛車にしたあとも居飛車向けの手（2筋の歩を突く・飛車を戻す）を勧めてしまう。
     */
    formation(c, rook, king) {
      const b = this.board, kr = relRank(c, king);
      let v = 0;
      if (kr >= 8) {
        const list = CASTLE_AT[c][king];
        if (list) {
          let top = 0;
          for (let i = 0; i < list.length; i++) {
            const m = list[i];
            let n = 0;
            for (let j = 1; j < m.length; j += 2) if (b[m[j]] === m[j + 1]) n++;
            const got = n * m[0] + (n === 3 ? m[0] : 0);
            if (got > top) top = got;
          }
          v += top;
        }
      }
      if (!rook || relRank(c, rook) < 7) return v;
      const rf = c ? 10 - FILE[rook] : FILE[rook], kf = c ? 10 - FILE[king] : FILE[king];
      const ranging = rf >= 5, up = c ? W : -W;
      if (kr >= 7) {
        if (ranging) v += kf <= 2 ? 46 : kf === 3 ? 32 : kf === 4 ? 16 : kf >= 6 ? -42 : 0;
        else v += kf >= 7 ? 16 : kf === 6 ? 8 : kf <= 4 ? -40 : 0;
        if (Math.abs(rf - kf) <= 2) v -= 24; // 玉と飛車が近いと、いっしょに攻められやすい
      }
      if (ranging && relRank(c, rook) === 8) v += 22;
      // 飛車の前の歩
      const pawn = (c << 4) | FU, r6 = sideSquare(c, rf, 6);
      if (b[r6] === pawn) v += ranging ? 10 : 24;
      else if (b[r6 + up] === pawn) v += ranging ? 14 : 34;
      else if (b[r6 + up * 2] === pawn) v += 26;
      const sh = SHAPES[ranging ? 0 : 1][c];
      for (let i = 0; i < sh.length; i += 3) if (b[sh[i]] === sh[i + 1]) v += sh[i + 2];
      return v;
    }

    /** 手番側から見た評価値（歩1枚 ≒ 100）。 */
    evaluate() {
      const b = this.board, k0 = this.kings[0], k1 = this.kings[1];
      const f0 = FILE[k0], r0 = RANK[k0], f1 = FILE[k1], r1 = RANK[k1];
      let v = this.mat, shield0 = 0, shield1 = 0, rook0 = 0, rook1 = 0;
      for (let r = 1; r <= 9; r++) {
        for (let f = 1, s = (r + 1) * W + 1; f <= 9; f++, s++) {
          const p = b[s];
          if (!p) continue;
          v += PST[p * SIZE + s];
          const t = p & 15, white = p >> 4;
          if (t === OU) continue;
          let df = f - f0, dr = r - r0;
          if (df < 0) df = -df;
          if (dr < 0) dr = -dr;
          const d0 = df > dr ? df : dr;
          df = f - f1; dr = r - r1;
          if (df < 0) df = -df;
          if (dr < 0) dr = -dr;
          const d1 = df > dr ? df : dr;
          if (white) {
            v -= NEAR[d0] * ATTACK_W[t] + NEAR[d1] * GUARD_W[t];
            if (d1 === 1) shield1++;
            if (t === HI) rook1 = s;
          } else {
            v += NEAR[d1] * ATTACK_W[t] + NEAR[d0] * GUARD_W[t];
            if (d0 === 1) shield0++;
            if (t === HI) rook0 = s;
          }
          const sl = SLIDE[p];
          if (sl.length) {
            let mob = 0;
            for (let i = 0; i < sl.length; i++) {
              const d = sl[i];
              let q = s + d;
              while (!b[q]) { mob++; q += d; }
            }
            const w = t === KA || t === UM ? 4 : t === KY ? 1 : 3;
            v += white ? -mob * w : mob * w;
          }
        }
      }
      if (k0) v += this.formation(BLACK, rook0, k0);
      if (k1) v -= this.formation(WHITE, rook1, k1);
      // 守りがうすい玉は、相手の持ち駒が多いほど危ない
      const h0 = this.hands[0], h1 = this.hands[1];
      let t0 = 0, t1 = 0;
      for (let t = 1; t < 8; t++) {
        t0 += HAND_THREAT[t] * (h1[t] > 2 ? 2 : h1[t]);
        t1 += HAND_THREAT[t] * (h0[t] > 2 ? 2 : h0[t]);
      }
      if (shield0 < 4) v -= (4 - shield0) * (6 + t0);
      if (shield1 < 4) v += (4 - shield1) * (6 + t1);
      return (this.turn ? -v : v) + 12;
    }
  }

  // ==================================================================
  // 探索（反復深化 + αβ + 静止探索）
  // ==================================================================
  const TT_BITS = 18, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const MAX_PLY = 40, MOVE_CAP = 620;
  const ABORT = { abort: true };
  const now = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();
  const EXACT = 0, LOWER = 1, UPPER = 2;

  class Searcher {
    constructor() {
      this.tk0 = new Int32Array(TT_SIZE); this.tk1 = new Int32Array(TT_SIZE);
      this.tm = new Int32Array(TT_SIZE); this.ts = new Int16Array(TT_SIZE);
      this.td = new Int8Array(TT_SIZE); this.tf = new Uint8Array(TT_SIZE);
      this.moves = new Int32Array(MAX_PLY * MOVE_CAP);
      this.scores = new Int32Array(MAX_PLY * MOVE_CAP);
      this.killers = new Int32Array(MAX_PLY * 2);
      this.history = new Int32Array(2 * 32 * SIZE);
      this.reply = 0;
      this.nodes = 0;
      this.deadline = Infinity;
    }

    tick() {
      if ((++this.nodes & 1023) === 0 && now() > this.deadline) throw ABORT;
    }

    repeated(pos) {
      const a = pos.undoH0, b = pos.undoH1, n = a.length;
      for (let i = n - 4, stop = Math.max(0, n - 16); i >= stop; i -= 2) {
        if (a[i] === pos.h0 && b[i] === pos.h1) return true;
      }
      return false;
    }

    scoreMoves(pos, base, end, ttMove, ply) {
      const b = pos.board, c = pos.turn, mv = this.moves, sc = this.scores;
      const k0 = this.killers[ply * 2], k1 = this.killers[ply * 2 + 1];
      const king = pos.kings[c ^ 1];
      for (let i = base; i < end; i++) {
        const m = mv[i], to = m & 255;
        let s;
        if (m === ttMove) s = 1 << 28;
        else {
          const cap = b[to], drop = m >> 17;
          const p = drop ? (c << 4) | drop : b[(m >> 8) & 255];
          if (cap) s = 1000000 + CAPTURE_VAL[cap & 15] * 8 - VAL[p & 15] + (m & 65536 ? 2000 : 0);
          else if (m === k0) s = 900000;
          else if (m === k1) s = 890000;
          else {
            s = this.history[(p * SIZE + to)];
            if (m & 65536) s += 60000;
            if (drop && Math.abs(FILE[to] - FILE[king]) <= 1 && Math.abs(RANK[to] - RANK[king]) <= 2) s += 8000;
          }
        }
        sc[i] = s;
      }
    }

    pick(i, end) {
      const mv = this.moves, sc = this.scores;
      let best = i;
      for (let j = i + 1; j < end; j++) if (sc[j] > sc[best]) best = j;
      const m = mv[best], s = sc[best];
      mv[best] = mv[i]; sc[best] = sc[i]; mv[i] = m; sc[i] = s;
      return m;
    }

    quiesce(pos, alpha, beta, ply, depth) {
      this.tick();
      const check = depth < 4 && pos.inCheck();
      let best = -INF;
      if (!check) {
        best = pos.evaluate();
        if (best >= beta || ply >= MAX_PLY - 1 || depth > 8) return best;
        if (best > alpha) alpha = best;
      } else if (ply >= MAX_PLY - 1) return pos.evaluate();
      const stand = best, base = ply * MOVE_CAP;
      const end = pos.generate(this.moves, base, check ? 0 : 1);
      this.scoreMoves(pos, base, end, 0, ply);
      let legal = 0;
      for (let i = base; i < end; i++) {
        const m = this.pick(i, end);
        if (!check) {
          const cap = pos.board[m & 255];
          const promo = m & 65536 ? 400 : 0;
          if (stand + CAPTURE_VAL[cap & 15] * (cap ? 1 : 0) + promo + 120 <= alpha) continue;
          if (pos.see(m) < 0) continue;
        }
        pos.make(m);
        if (!pos.lastMoveLegal()) { pos.unmake(); continue; }
        legal++;
        const v = -this.quiesce(pos, -beta, -alpha, ply + 1, depth + 1);
        pos.unmake();
        if (v > best) {
          best = v;
          if (ply === 1) this.reply = m;
          if (v > alpha) { alpha = v; if (v >= beta) break; }
        }
      }
      if (check && !legal) return -(MATE - ply);
      return best;
    }

    search(pos, depth, alpha, beta, ply, allowNull) {
      if (ply > 0 && this.repeated(pos)) return 0;
      const check = pos.inCheck();
      if (check && ply < 16) depth++;
      if (depth <= 0 || ply >= MAX_PLY - 2) return this.quiesce(pos, alpha, beta, ply, 0);
      this.tick();

      const slot = pos.h0 & TT_MASK;
      let ttMove = 0;
      if (this.tk0[slot] === pos.h0 && this.tk1[slot] === pos.h1) {
        ttMove = this.tm[slot];
        if (this.td[slot] >= depth) {
          let s = this.ts[slot];
          if (s > MATE_BOUND) s -= ply; else if (s < -MATE_BOUND) s += ply;
          const f = this.tf[slot];
          if (f === EXACT || (f === LOWER && s >= beta) || (f === UPPER && s <= alpha)) {
            if (ply === 1) this.reply = ttMove;
            return s;
          }
        }
      }

      const stand = check ? -INF : pos.evaluate();
      if (allowNull && ply > 1 && !check && depth >= 2 && stand >= beta && beta < MATE_BOUND) {
        pos.makeNull();
        const v = -this.search(pos, depth - 3, -beta, -beta + 1, ply + 1, false);
        pos.unmakeNull();
        if (v >= beta) return v > MATE_BOUND ? beta : v;
      }

      const base = ply * MOVE_CAP, end = pos.generate(this.moves, base, 0), a0 = alpha;
      this.scoreMoves(pos, base, end, ttMove, ply);
      let best = -INF, bestMove = 0, legal = 0;
      for (let i = base; i < end; i++) {
        const m = this.pick(i, end), quiet = !pos.board[m & 255] && !(m & 65536);
        const mover = m >> 17 ? (pos.turn << 4) | (m >> 17) : pos.board[(m >> 8) & 255];
        pos.make(m);
        if (!pos.lastMoveLegal()) { pos.unmake(); continue; }
        legal++;
        const gives = quiet && depth <= 3 ? pos.inCheck() : false;
        if (quiet && !gives && !check && legal > 1 && best > -MATE_BOUND) {
          if ((depth === 1 && stand + 180 <= alpha) || (depth === 2 && stand + 420 <= alpha)) { pos.unmake(); continue; }
        }
        let v;
        if (legal === 1) v = -this.search(pos, depth - 1, -beta, -alpha, ply + 1, true);
        else {
          const red = quiet && !gives && !check && depth >= 3 && legal > 6 ? (legal > 24 ? 2 : 1) : 0;
          v = -this.search(pos, depth - 1 - red, -alpha - 1, -alpha, ply + 1, true);
          if (v > alpha && (red || v < beta)) v = -this.search(pos, depth - 1, -beta, -alpha, ply + 1, true);
        }
        pos.unmake();
        if (v > best) {
          best = v; bestMove = m;
          if (v > alpha) {
            alpha = v;
            if (v >= beta) {
              if (quiet) {
                if (this.killers[ply * 2] !== m) {
                  this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m;
                }
                const h = mover * SIZE + (m & 255);
                this.history[h] = Math.min(50000, this.history[h] + depth * depth * 8);
              }
              break;
            }
          }
        }
      }
      if (!legal) return -(MATE - ply);
      if (ply === 1) this.reply = bestMove;
      let st = best;
      if (st > MATE_BOUND) st += ply; else if (st < -MATE_BOUND) st -= ply;
      this.tk0[slot] = pos.h0; this.tk1[slot] = pos.h1; this.tm[slot] = bestMove;
      this.ts[slot] = st; this.td[slot] = depth;
      this.tf[slot] = best >= beta ? LOWER : best > a0 ? EXACT : UPPER;
      return best;
    }

    /**
     * ルート局面の合法手すべてに点数を付ける（反復深化）。
     * ジェネレーター：1手読むごとに null、1つの深さが終わるごとに { depth, moves, final } を yield する。
     * 呼び出し側が途中で中断できるようにするため、同期関数にしていない。
     *
     *   timeMs    … 使ってよい時間
     *   maxDepth  … 深さの上限
     *   only      … 調べる手を限定する（省略時はすべての合法手）
     *   wide      … true: 最善手以外にも正確な点数を付ける（ヒント用）。false: 最善手だけを求める（CPU 用）
     *
     * moves の要素: { move, score, bound（true＝score は上限値で、実際はそれ以下）, reply（相手の最善の返し） }
     */
    *analyze(pos, { timeMs = 1000, maxDepth = 12, wide = false, only = null } = {}) {
      const t0 = now(), base = pos.undoMove.length;
      this.killers.fill(0);
      for (let i = 0; i < this.history.length; i++) this.history[i] >>= 2;
      this.nodes = 0;
      let list = pos.legalMoves().filter((m) => !only || only.includes(m)).map((move) => ({ move, score: 0, bound: false, reply: 0, depth: 0 }));
      if (!list.length) return { depth: 0, moves: [], final: true };
      let done = 0;
      const deepenOnly = 8; // 全手を読み終えた後、上位の手だけをさらに深く読む
      const wideUntil = t0 + timeMs * 0.55;
      let narrow = false;

      for (let depth = 1; depth <= maxDepth; depth++) {
        if (wide && !narrow && depth > 2 && now() > wideUntil) narrow = true;
        for (;;) {
          const target = narrow ? list.slice(0, deepenOnly) : list;
          const next = [];
          let best = -INF, aborted = false;
          this.deadline = depth === 1 ? Infinity : t0 + timeMs;
          if (wide && !narrow && depth > 2) this.deadline = t0 + timeMs * 0.75;
          for (const e of target) {
            const floor = best === -INF ? -INF : wide ? lowerWindow(best) : best;
            try {
              pos.make(e.move);
              this.reply = 0;
              let v;
              if (floor === -INF || wide) v = -this.search(pos, depth - 1, -INF, -floor, 1, true);
              else {
                v = -this.search(pos, depth - 1, -floor - 1, -floor, 1, true);
                if (v > floor) v = -this.search(pos, depth - 1, -INF, -floor, 1, true);
              }
              pos.unmake();
              next.push({ move: e.move, score: v, bound: v <= floor, reply: this.reply, depth });
              if (v > best) best = v;
            } catch (err) {
              if (err !== ABORT) throw err;
              while (pos.undoMove.length > base) pos.undoMove[pos.undoMove.length - 1] ? pos.unmake() : pos.unmakeNull();
              aborted = true;
              break;
            }
            yield null;
          }
          if (aborted) {
            if (wide && !narrow && now() < t0 + timeMs) { narrow = true; continue; } // 残り時間は上位の手に使う
            this.deadline = Infinity;
            return { depth: done, moves: list, final: true };
          }
          next.sort((a, b) => b.score - a.score || a.bound - b.bound);
          if (narrow) {
            // 深く読んだ手を先に並べる。浅い読みの手が、読み直しで下がった手を追い越さないようにする
            const worst = next[next.length - 1].score;
            const rest = list.slice(deepenOnly);
            for (const e of rest) if (e.score > worst) { e.score = worst; e.bound = true; }
            list = next.concat(rest);
          } else list = next;
          done = depth;
          break;
        }
        yield { depth: done, moves: list, final: false };
        const top = list[0].score;
        if (list.length === 1 || (Math.abs(top) > MATE_BOUND && MATE - Math.abs(top) <= done)) break;
        if (now() - t0 > timeMs * (wide ? 0.85 : 0.6)) break;
      }
      this.deadline = Infinity;
      return { depth: done, moves: list, final: true };
    }

    /**
     * 読み筋：entry の手から始まる、お互いに最善の手順（entry の手自身は含まない）。
     * 置換表をたどるため、途中で途切れることがある。
     */
    line(pos, entry, length = 4) {
      const out = [];
      pos.make(entry.move);
      let next = entry.reply, made = 1;
      while (out.length < length && next && pos.legalMoves().includes(next)) {
        pos.make(next); made++; out.push(next);
        const slot = pos.h0 & TT_MASK;
        next = this.tk0[slot] === pos.h0 && this.tk1[slot] === pos.h1 ? this.tm[slot] : 0;
      }
      while (made--) pos.unmake();
      return out;
    }

    /** analyze を最後まで実行して結果だけを返す（テスト用）。 */
    run(pos, opt) {
      const g = this.analyze(pos, opt);
      for (;;) { const r = g.next(); if (r.done) return r.value; }
    }
  }

  // ---- 勝ちやすさ（0〜1） ----
  const winRate = (s) => (s > MATE_BOUND ? 1 : s < -MATE_BOUND ? 0 : 1 / (1 + Math.exp(-s / 700)));
  /** 勝ちやすさが 0.22 以上下がる手は正確な点数が不要なため、探索窓の下限をそこに置く。 */
  function lowerWindow(best) {
    const w = winRate(best) - 0.22;
    if (w <= 0.01) return -INF;
    return Math.min(best - 700, Math.round(-700 * Math.log(1 / w - 1)));
  }

  return {
    BLACK, WHITE, FU, KY, KE, GI, KI, KA, HI, OU, TO, NY, NK, NG, UM, RY,
    SQUARES, RANK, FILE, CASTLES, sideSquare, VAL, HAND_VAL, CAPTURE_VAL, START, MATE, MATE_BOUND, WALL,
    Position, Searcher, square, relRank, baseType, winRate,
    mkMove, mkDrop, moveTo, moveFrom, movePromo, moveDrop,
  };
});
