'use strict';

/*
 * Rubik's Cube solver: Kociemba's two-phase algorithm, implemented from scratch.
 *
 * Plain JavaScript in a .ts file (Node 22 type stripping, no packages, built-ins only).
 *
 * Reads  <inputDir>/i001..i010/cube.txt  (54 facelet letters, Kociemba order, faces U R F D L B)
 * Writes <outputDir>/<id>/solution.txt    (space separated half-turn metric moves)
 *
 * inputDir  = MAKEFUN_INPUT_DIR  || process.argv[2] || '/input'
 * outputDir = MAKEFUN_OUTPUT_DIR || process.argv[3] || '/output'
 *
 * Deterministic: no clock, no randomness. All search is bounded by fixed node-expansion counts,
 * so two runs produce byte-identical output.
 */

const fs = require('node:fs');
const path = require('node:path');

/* ================================ cubie model ================================ */

// Face order of the facelet string and of the move letters.
const FACES = 'URFDLB';
// Opposite face of each face (U<->D, R<->L, F<->B).
const OPPOSITE = [3, 4, 5, 0, 1, 2];

// Corner positions URF UFL ULB UBR DFR DLF DBL DRB and edge positions
// UR UF UL UB DR DF DL DB FR FL BL BR (Kociemba's cubie numbering).
// A turn is stored as, for every slot, the slot it takes its cubie from, plus the twist/flip it adds.
const CP_TURN = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_TURN = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_TURN = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO_TURN = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// The 18 moves: face f turned p times is move f*3 + p (p = 1 is a half turn, p = 2 a counter turn).
// MOVES[m] is the cube m produces from the solved cube.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const ncp = new Array(8);
    const nco = new Array(8);
    const nep = new Array(12);
    const neo = new Array(12);
    for (let t = 0; t < 8; t++) {
      const s = CP_TURN[f][t];
      ncp[t] = cp[s];
      nco[t] = (co[s] + CO_TURN[f][t]) % 3;
    }
    for (let t = 0; t < 12; t++) {
      const s = EP_TURN[f][t];
      nep[t] = ep[s];
      neo[t] = (eo[s] + EO_TURN[f][t]) % 2;
    }
    cp = ncp;
    co = nco;
    ep = nep;
    eo = neo;
    MOVES.push({ cp, co, ep, eo });
  }
}

// Phase 2 turns: U, D quarters, and half turns of R, F, L, B.
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

/* -------------------------- facelets to cubies -------------------------- */

const facelet = (face, n) => FACES.indexOf(face) * 9 + n - 1;

// The three facelets of each corner position, first the U/D facelet slot.
const CORNER_FACELET = [
  ['U9', 'R1', 'F3'],
  ['U7', 'F1', 'L3'],
  ['U1', 'L1', 'B3'],
  ['U3', 'B1', 'R3'],
  ['D3', 'F9', 'R7'],
  ['D1', 'L9', 'F7'],
  ['D7', 'B9', 'L7'],
  ['D9', 'R9', 'B7'],
].map((t) => t.map((s) => facelet(s[0], Number(s.slice(1)))));

// The two facelets of each edge position.
const EDGE_FACELET = [
  ['U6', 'R2'],
  ['U8', 'F2'],
  ['U4', 'L2'],
  ['U2', 'B2'],
  ['D6', 'R8'],
  ['D2', 'F8'],
  ['D4', 'L8'],
  ['D8', 'B8'],
  ['F6', 'R4'],
  ['F4', 'L6'],
  ['B6', 'L4'],
  ['B4', 'R6'],
].map((t) => t.map((s) => facelet(s[0], Number(s.slice(1)))));

const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseCube(s) {
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);

  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[f[ori]] !== 'U' && s[f[ori]] !== 'D') ori++;
    if (ori === 3) throw new Error('corner without a U/D sticker');
    const c = s[f[ori]] + s[f[(ori + 1) % 3]] + s[f[(ori + 2) % 3]];
    const j = CORNER_COLOR.indexOf(c);
    if (j < 0) throw new Error('corner names no cubie');
    cp[i] = j;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELET[i];
    const a = s[f[0]];
    const b = s[f[1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let ori = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      ori = 1;
    }
    if (j < 0) throw new Error('edge names no cubie');
    ep[i] = j;
    eo[i] = ori;
  }
  return { cp, co, ep, eo };
}

/* ============================ coordinates ============================ */

const N_TWIST = 2187; // 3^7 corner orientations
const N_FLIP = 2048; // 2^11 edge orientations
const N_SLICE = 495; // C(12,4) E-slice edge positions
const N_PERM8 = 40320; // 8!
const N_SPERM = 24; // 4!
const N_MOVE = 18;

function getTwist(co) {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
}
function setTwist(idx, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    const d = idx % 3;
    co[i] = d;
    sum += d;
    idx = (idx - d) / 3;
  }
  co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(eo) {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
}
function setFlip(idx, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    const d = idx & 1;
    eo[i] = d;
    sum += d;
    idx = (idx - d) / 2;
  }
  eo[11] = sum & 1;
}

// Binomials.
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Float64Array(5));
  for (let k = 0; k <= 4; k++) {
    let v = 0;
    if (k <= n) {
      v = 1;
      for (let i = 0; i < k; i++) v = (v * (n - i)) / (i + 1);
      v = Math.round(v);
    }
    CNK[n][k] = v;
  }
}
const cnk = (n, k) => (k < 0 || k > n ? 0 : CNK[n][k]);

// The E-slice coordinate: where the four slice edges sit, indexed 0..494 in colex order.
function getSlice(ep) {
  let a = 0;
  let x = 0;
  for (let j = 11; j >= 0; j--) {
    if (ep[j] >= 8) {
      a += cnk(11 - j, x + 1);
      x++;
    }
  }
  return a;
}

// All 495 slice position sets, so that decoding a slice coordinate is a table read.
const SLICE_SETS = (() => {
  const sets = new Array(N_SLICE);
  const ep = new Int8Array(12);
  const pos = [0, 0, 0, 0];
  for (let a = 0; a < 12; a++) {
    for (let b = a + 1; b < 12; b++) {
      for (let c = b + 1; c < 12; c++) {
        for (let d = c + 1; d < 12; d++) {
          pos[0] = a;
          pos[1] = b;
          pos[2] = c;
          pos[3] = d;
          let ri = 0;
          for (let p = 0; p < 12; p++) {
            if (p === a || p === b || p === c || p === d) ep[p] = 8 + ri++;
            else ep[p] = 0;
          }
          let oi = 0;
          for (let p = 0; p < 12; p++) if (ep[p] === 0) ep[p] = oi++;
          // ep now holds slice edges at the chosen positions and 0..7 elsewhere.
          sets[getSlice(ep)] = Int8Array.from(pos);
        }
      }
    }
  }
  return sets;
})();

function setSlice(idx, ep) {
  const s = SLICE_SETS[idx];
  for (let p = 0; p < 12; p++) ep[p] = -1;
  for (let k = 0; k < 4; k++) ep[s[k]] = 8 + k;
  let oi = 0;
  for (let p = 0; p < 12; p++) if (ep[p] === -1) ep[p] = oi++;
}

/* permutation encoding (Lehmer code) */
const FACT8 = [5040, 720, 120, 24, 6, 2, 1];
const FACT4 = [6, 2, 1];

function encodePerm8(p) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    const pi = p[i];
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < pi) c++;
    idx = idx * (8 - i) + c;
  }
  return idx;
}
function encodePerm8At(p, off) {
  let idx = 0;
  for (let i = 0; i < 7; i++) {
    const pi = p[off + i];
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[off + j] < pi) c++;
    idx = idx * (8 - i) + c;
  }
  return idx;
}
const PERM_AVAIL = new Int8Array(8);
function decodePerm8(idx, p) {
  for (let i = 0; i < 8; i++) PERM_AVAIL[i] = i;
  let n = 8;
  for (let i = 0; i < 7; i++) {
    const f = FACT8[i];
    const c = (idx / f) | 0;
    idx -= c * f;
    p[i] = PERM_AVAIL[c];
    for (let k = c; k < n - 1; k++) PERM_AVAIL[k] = PERM_AVAIL[k + 1];
    n--;
  }
  p[7] = PERM_AVAIL[0];
}
function encodePerm4(p) {
  let idx = 0;
  for (let i = 0; i < 3; i++) {
    const pi = p[i];
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < pi) c++;
    idx = idx * (4 - i) + c;
  }
  return idx;
}
const PERM4_AVAIL = new Int8Array(4);
function decodePerm4(idx, p) {
  for (let i = 0; i < 4; i++) PERM4_AVAIL[i] = i;
  let n = 4;
  for (let i = 0; i < 3; i++) {
    const f = FACT4[i];
    const c = (idx / f) | 0;
    idx -= c * f;
    p[i] = PERM4_AVAIL[c];
    for (let k = c; k < n - 1; k++) PERM4_AVAIL[k] = PERM4_AVAIL[k + 1];
    n--;
  }
  p[3] = PERM4_AVAIL[0];
}

/* ============================ move tables ============================ */

let twistMove;
let flipMove;
let sliceMove;
let cpMove;
let udMove;
let spMove;

function buildTwistMove() {
  const t = new Int16Array(N_TWIST * N_MOVE);
  const co = new Int8Array(8);
  const nco = new Int8Array(8);
  for (let i = 0; i < N_TWIST; i++) {
    setTwist(i, co);
    for (let m = 0; m < N_MOVE; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 8; to++) nco[to] = (co[M.cp[to]] + M.co[to]) % 3;
      t[i * N_MOVE + m] = getTwist(nco);
    }
  }
  return t;
}

function buildFlipMove() {
  const t = new Int16Array(N_FLIP * N_MOVE);
  const eo = new Int8Array(12);
  const neo = new Int8Array(12);
  for (let i = 0; i < N_FLIP; i++) {
    setFlip(i, eo);
    for (let m = 0; m < N_MOVE; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 12; to++) neo[to] = (eo[M.ep[to]] + M.eo[to]) & 1;
      t[i * N_MOVE + m] = getFlip(neo);
    }
  }
  return t;
}

function buildSliceMove() {
  const t = new Int16Array(N_SLICE * N_MOVE);
  const ep = new Int8Array(12);
  const nep = new Int8Array(12);
  for (let i = 0; i < N_SLICE; i++) {
    setSlice(i, ep);
    for (let m = 0; m < N_MOVE; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 12; to++) nep[to] = ep[M.ep[to]];
      t[i * N_MOVE + m] = getSlice(nep);
    }
  }
  return t;
}

function buildCpMove() {
  const t = new Uint16Array(N_PERM8 * N_MOVE);
  const cp = new Int8Array(8);
  const ncp = new Int8Array(8);
  for (let i = 0; i < N_PERM8; i++) {
    decodePerm8(i, cp);
    for (let m = 0; m < N_MOVE; m++) {
      const M = MOVES[m];
      for (let to = 0; to < 8; to++) ncp[to] = cp[M.cp[to]];
      t[i * N_MOVE + m] = encodePerm8(ncp);
    }
  }
  return t;
}

function buildUdMove() {
  const t = new Uint16Array(N_PERM8 * N_MOVE);
  const ep = new Int8Array(8);
  const nep = new Int8Array(8);
  for (let i = 0; i < N_PERM8; i++) {
    decodePerm8(i, ep);
    for (let k = 0; k < PHASE2_MOVES.length; k++) {
      const m = PHASE2_MOVES[k];
      const M = MOVES[m];
      for (let to = 0; to < 8; to++) nep[to] = ep[M.ep[to]];
      t[i * N_MOVE + m] = encodePerm8(nep);
    }
  }
  return t;
}

function buildSpMove() {
  const t = new Uint8Array(N_SPERM * N_MOVE);
  const sp = new Int8Array(4);
  const nsp = new Int8Array(4);
  for (let i = 0; i < N_SPERM; i++) {
    decodePerm4(i, sp);
    for (let k = 0; k < PHASE2_MOVES.length; k++) {
      const m = PHASE2_MOVES[k];
      const M = MOVES[m];
      for (let to = 0; to < 4; to++) nsp[to] = sp[M.ep[8 + to] - 8];
      t[i * N_MOVE + m] = encodePerm4(nsp);
    }
  }
  return t;
}

/* ============================ pruning tables ============================ */

let FRONTIER_A = null;
let FRONTIER_B = null;

function fillPrune(size1, size2, move1, move2, moves) {
  const N = size1 * size2;
  const dist = new Uint8Array(N).fill(255);
  if (FRONTIER_A === null || FRONTIER_A.length < N) {
    FRONTIER_A = new Int32Array(N);
    FRONTIER_B = new Int32Array(N);
  }
  let cur = FRONTIER_A;
  let next = FRONTIER_B;
  dist[0] = 0;
  cur[0] = 0;
  let curLen = 1;
  let depth = 0;
  const nm = moves.length;
  while (curLen > 0) {
    let nextLen = 0;
    const nd = depth + 1;
    for (let i = 0; i < curLen; i++) {
      const s = cur[i];
      const u = (s / size2) | 0;
      const v = s - u * size2;
      const b1 = u * N_MOVE;
      const b2 = v * N_MOVE;
      for (let k = 0; k < nm; k++) {
        const m = moves[k];
        const ns = move1[b1 + m] * size2 + move2[b2 + m];
        if (dist[ns] === 255) {
          dist[ns] = nd;
          next[nextLen++] = ns;
        }
      }
    }
    const swap = cur;
    cur = next;
    next = swap;
    curLen = nextLen;
    depth++;
  }
  return dist;
}

const ALL_MOVES = (() => {
  const a = new Array(N_MOVE);
  for (let i = 0; i < N_MOVE; i++) a[i] = i;
  return a;
})();

let tsPrune; // twist x slice
let fsPrune; // flip x slice
let cpPrune; // corner permutation x slice-edge permutation
let udPrune; // U/D edge permutation x slice-edge permutation

function buildTables() {
  twistMove = buildTwistMove();
  flipMove = buildFlipMove();
  sliceMove = buildSliceMove();
  cpMove = buildCpMove();
  udMove = buildUdMove();
  spMove = buildSpMove();

  tsPrune = fillPrune(N_TWIST, N_SLICE, twistMove, sliceMove, ALL_MOVES);
  fsPrune = fillPrune(N_FLIP, N_SLICE, flipMove, sliceMove, ALL_MOVES);
  cpPrune = fillPrune(N_PERM8, N_SPERM, cpMove, spMove, PHASE2_MOVES);
  udPrune = fillPrune(N_PERM8, N_SPERM, udMove, spMove, PHASE2_MOVES);

  FRONTIER_A = null;
  FRONTIER_B = null;
}

/* ================================ search ================================ */

// Work is budgeted in node expansions only, never in time: this keeps every run identical.
const MAX_DEPTH1 = 13; // deepest phase 1 search
const PHASE2_CAP = 13; // phase 2 length allowed while no solution is known
const FIRST_PASS_BUDGET = 10000000; // node expansions to find a first solution, per cube
const NODE_BUDGET = 55000000; // node expansions per cube in total
const HIT_NODE_CAP = 200000; // node cap of one G1 hit's phase 2 search, so one hit cannot spend the budget
const FALLBACK_BUDGET = 6000000; // used only if the main pass found nothing
const FALLBACK_CAP = 15;
const FALLBACK_HIT_CAP = 800000;

const INF = 1 << 30;

let nodeCount = 0;
let nodeLimit = 0;
let hitLimit = 0; // node cap of the phase 2 search in progress
let stopAll = false;
let bestLen = INF;
let bestSol = null;
let phase2Cap = PHASE2_CAP;
let hitNodeCap = HIT_NODE_CAP;
// Total length the search may still return. While no solution is known this is infinite, so the
// phase 2 cap governs; afterwards every pass is bounded by "one move shorter than the best".
let bound = INF;

// The cube being solved, in phase 1 coordinates.
let startTwist = 0;
let startFlip = 0;
let startSlice = 0;
let startH1 = 0;

const p1 = new Int8Array(24); // phase 1 path
const p2 = new Int8Array(24); // phase 2 path, filled back to front
let p2len = 0;

const cpA = new Int8Array(8);
const epA = new Int8Array(12);
const cpB = new Int8Array(8);
const epB = new Int8Array(12);
const spA = new Int8Array(4);
// Permutations of the cube being solved, the start of every phase 1 path.
const rootCp = new Int8Array(8);
const rootEp = new Int8Array(12);

// The permutation of the cube reached by the phase 1 path (orientations are zero once in G1,
// and permutations are unaffected by orientation, so replaying permutations is enough).
function replayPerms(depth) {
  for (let i = 0; i < 8; i++) cpA[i] = rootCp[i];
  for (let i = 0; i < 12; i++) epA[i] = rootEp[i];
  for (let k = 0; k < depth; k++) {
    const M = MOVES[p1[k]];
    for (let to = 0; to < 8; to++) cpB[to] = cpA[M.cp[to]];
    for (let to = 0; to < 12; to++) epB[to] = epA[M.ep[to]];
    for (let to = 0; to < 8; to++) cpA[to] = cpB[to];
    for (let to = 0; to < 12; to++) epA[to] = epB[to];
  }
}

function dfs2(cp, ud, sp, remaining, lastFace) {
  nodeCount++;
  if (nodeCount > hitLimit) return false;
  if (remaining === 0) return cp === 0 && ud === 0 && sp === 0;
  if (cpPrune[cp * N_SPERM + sp] > remaining) return false;
  if (udPrune[ud * N_SPERM + sp] > remaining) return false;

  const lastOpp = lastFace >= 0 ? OPPOSITE[lastFace] : -1;
  for (let k = 0; k < PHASE2_MOVES.length; k++) {
    const m = PHASE2_MOVES[k];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === lastOpp && f < lastFace) continue;
    if (dfs2(cpMove[cp * N_MOVE + m], udMove[ud * N_MOVE + m], spMove[sp * N_MOVE + m], remaining - 1, f)) {
      p2[p2len++] = m;
      return true;
    }
    if (nodeCount > hitLimit) return false;
  }
  return false;
}

// Tries to finish the cube in phase 2 after the phase 1 path of length `depth`.
function tryPhase2(depth, lastFace) {
  if (stopAll) return;
  const limit = bound === INF ? phase2Cap : bound - depth;
  if (limit < 0) return;

  replayPerms(depth);
  const cpIdx = encodePerm8(cpA);
  const udIdx = encodePerm8At(epA, 0);
  for (let i = 0; i < 4; i++) spA[i] = epA[8 + i] - 8;
  const spIdx = encodePerm4(spA);

  const h2 = Math.max(cpPrune[cpIdx * N_SPERM + spIdx], udPrune[udIdx * N_SPERM + spIdx]);
  if (h2 > limit) return;
  if (depth + h2 > bound) return;

  hitLimit = Math.min(nodeLimit, nodeCount + hitNodeCap);
  for (let l = h2; l <= limit; l++) {
    p2len = 0;
    if (dfs2(cpIdx, udIdx, spIdx, l, lastFace)) {
      const total = depth + p2len;
      if (total < bestLen) {
        const sol = new Int8Array(total);
        for (let i = 0; i < depth; i++) sol[i] = p1[i];
        for (let i = 0; i < p2len; i++) sol[depth + i] = p2[p2len - 1 - i];
        bestSol = sol;
        bestLen = total;
        if (bestLen <= 15) stopAll = true;
      }
      return;
    }
    if (nodeCount > hitLimit || stopAll) return;
  }
}

function dfs1(twist, flip, slice, depth, limit1, lastFace) {
  nodeCount++;
  if (nodeCount > nodeLimit) return;

  if (twist === 0 && flip === 0 && slice === 0) {
    tryPhase2(depth, lastFace);
    if (stopAll || nodeCount > nodeLimit) return;
  }
  if (depth === limit1) return;

  const h = Math.max(tsPrune[twist * N_SLICE + slice], fsPrune[flip * N_SLICE + slice]);
  if (h > limit1 - depth) return;
  if (depth + h > bound) return;

  const lastOpp = lastFace >= 0 ? OPPOSITE[lastFace] : -1;
  for (let m = 0; m < N_MOVE; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (f === lastOpp && f < lastFace) continue;
    p1[depth] = m;
    dfs1(twistMove[twist * N_MOVE + m], flipMove[flip * N_MOVE + m], sliceMove[slice * N_MOVE + m], depth + 1, limit1, f);
    if (stopAll || nodeCount > nodeLimit) return;
  }
}

function searchOnce(startTwist, startFlip, startSlice, h1, budget, cap, hitCap) {
  nodeCount = 0;
  nodeLimit = budget;
  stopAll = false;
  phase2Cap = cap;
  hitNodeCap = hitCap;
  for (let l1 = h1; l1 <= MAX_DEPTH1; l1++) {
    // Every pass may only return a solution shorter than the best one found so far.
    bound = bestLen === INF ? INF : bestLen - 1;
    if (bound !== INF && l1 > bound) return;
    dfs1(startTwist, startFlip, startSlice, 0, l1, -1);
    if (stopAll || nodeCount > nodeLimit) return;
  }
}

// One pass that only accepts solutions of `target` moves or fewer, over the whole phase 1 tree
// down to MAX_DEPTH1. Returns whether the best solution got shorter.
function searchTarget(target) {
  bound = target;
  phase2Cap = target; // only consulted while no solution is known, which cannot happen here
  const top = Math.min(MAX_DEPTH1, target);
  for (let l1 = startH1; l1 <= top; l1++) {
    dfs1(startTwist, startFlip, startSlice, 0, l1, -1);
    if (stopAll || nodeCount > nodeLimit) break;
  }
  return bestLen <= target;
}

function solveCube(state) {
  const tw = getTwist(state.co);
  const fl = getFlip(state.eo);
  const sl = getSlice(state.ep);

  bestLen = INF;
  bestSol = null;
  for (let i = 0; i < 8; i++) rootCp[i] = state.cp[i];
  for (let i = 0; i < 12; i++) rootEp[i] = state.ep[i];

  const h1 = Math.max(tsPrune[tw * N_SLICE + sl], fsPrune[fl * N_SLICE + sl]);
  startTwist = tw;
  startFlip = fl;
  startSlice = sl;
  startH1 = h1;

  searchOnce(tw, fl, sl, h1, FIRST_PASS_BUDGET, PHASE2_CAP, HIT_NODE_CAP);
  if (bestSol === null) {
    // Divergence guard: a longer phase 2 and a wider per-hit cap close any cube.
    searchOnce(tw, fl, sl, h1, FALLBACK_BUDGET, FALLBACK_CAP, FALLBACK_HIT_CAP);
  }

  // With a solution of length L in hand, spend the rest of the cube's budget trying to find
  // L-1, then L-2, and so on, stopping as soon as a target length turns out unreachable.
  nodeLimit = NODE_BUDGET;
  if (bestSol !== null) {
    while (!stopAll && nodeCount <= nodeLimit) {
      const target = bestLen - 1;
      if (target <= 0) break;
      if (!searchTarget(target)) break;
    }
  }
  return bestSol;
}

/* ================================= main ================================= */

function moveName(m) {
  const f = FACES[(m / 3) | 0];
  const p = m % 3;
  return p === 0 ? f : p === 1 ? f + '2' : f + "'";
}

function main() {
  const args = process.argv.slice(2);
  const inputDir = process.env.MAKEFUN_INPUT_DIR || args[0] || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || args[1] || '/output';

  buildTables();

  let ids = [];
  try {
    ids = fs
      .readdirSync(inputDir)
      .filter((d) => /^i\d{3}$/.test(d))
      .sort();
  } catch (e) {
    ids = [];
  }
  if (ids.length === 0) {
    for (let k = 1; k <= 10; k++) ids.push('i' + String(k).padStart(3, '0'));
  }

  for (const id of ids) {
    const cubeFile = path.join(inputDir, id, 'cube.txt');
    let raw;
    try {
      raw = fs.readFileSync(cubeFile, 'utf8');
    } catch (e) {
      continue;
    }
    const state = parseCube(raw.trim());
    const sol = solveCube(state);
    const moves = [];
    for (let i = 0; i < sol.length; i++) moves.push(moveName(sol[i]));
    const text = moves.join(' ');
    fs.mkdirSync(path.join(outputDir, id), { recursive: true });
    fs.writeFileSync(path.join(outputDir, id, 'solution.txt'), text + '\n');
    process.stdout.write(`${id} ${moves.length} ${text}\n`);
  }
}

main();
