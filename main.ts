// Two-phase Rubik's cube solver (Kociemba style), written from scratch.
// Phase 1 drives twist/flip/UD-slice coordinates to zero (into the G1 subgroup);
// phase 2 solves inside G1 with corner/UD-edge/slice-edge permutation coordinates.
// Six views (3 axes x normal/inverse cube), node-budgeted streaming IDA* search,
// phase-2 transposition cache, and premove rounds for the hardest cubes.
// All budgets are node counts, never wall-clock, so two runs agree byte for byte.

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const FACES = 'URFDLB';

// ---------- cubie model (facelet order U,R,F,D,L,B; corners URF..DRB, edges UR..BR) ----------
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Six clockwise quarter turns as cubie permutations + orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function applyCubie(s, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = s.cp[f]; co[to] = (s.co[f] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = s.ep[f]; eo[to] = (s.eo[f] + m.eo[to]) & 1; }
  return { cp, co, ep, eo };
}
const IDENTITY = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// 18 moves: index = face*3 + power (0 quarter, 1 half, 2 counter-quarter)
const MOVES18 = [];
for (let face = 0; face < 6; face++) {
  let cur = IDENTITY;
  for (let p = 0; p < 3; p++) { cur = applyCubie(cur, BASIC[face]); MOVES18.push(cur); }
}
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };

function cubieFromFacelets(s) {
  const c = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const a = s[CORNER_FACELET[i][ori]], b = s[CORNER_FACELET[i][(ori + 1) % 3]], d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    c.cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === d);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    if (j >= 0) { c.ep[i] = j; c.eo[i] = 0; }
    else { c.ep[i] = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); c.eo[i] = 1; }
  }
  return c;
}
function faceletsFromCubie(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function invertCubie(c) {
  const r = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
function isSolvedCubie(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function replayOk(cubie, moves) {
  let c = cubie;
  for (const m of moves) c = applyCubie(c, MOVES18[m]);
  return isSolvedCubie(c);
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function rankPerm(p, n) {
  let r = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; r = r * (n - i) + c; }
  return r;
}
function unrankPerm(rank, n, out) {
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let d = (rank / f) | 0; rank -= d * f;
    let k = -1;
    for (let v = 0; v < n; v++) if (!used[v]) { k++; if (k === d) { out[i] = v; used[v] = true; break; } }
  }
}
const NCK = [];
for (let n = 0; n <= 12; n++) { NCK.push(new Array(5).fill(0)); for (let k = 0; k <= 4 && k <= n; k++) NCK[n][k] = k === 0 ? 1 : (NCK[n - 1][k - 1] + (n - 1 >= k ? NCK[n - 1][k] : 0)); }
function sliceCoordOf(ep) {
  let rank = 0, idx = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { rank += NCK[i][idx + 1]; idx++; }
  return 494 - rank;
}
function twistCoordOf(co) { let r = 0, m = 1; for (let i = 0; i < 7; i++) { r += co[i] * m; m *= 3; } return r; }
function flipCoordOf(eo) { let r = 0; for (let i = 0; i < 11; i++) r += eo[i] << i; return r; }

// ---------- move + pruning tables (deterministic BFS) ----------
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const cornerMove = new Uint16Array(40320 * 18);
const udEdgeMove = new Uint16Array(40320 * 18);
const sliceEdgeMove = new Uint16Array(24 * 18);
const pruneTS = new Int8Array(2187 * 495);
const pruneFS = new Int8Array(2048 * 495);
const pruneCS = new Int8Array(40320 * 24);
const pruneES = new Int8Array(40320 * 24);
const distCS1 = new Int8Array(40320 * 495); // (cornerPerm, slice) joint distance: total-length bound
const pruneTF = new Int8Array(2187 * 2048); // (twist, flip) joint phase-1 distance

function buildTables() {
  const co = new Array(8), eo = new Array(12), ep = new Array(12), perm = new Array(8);
  for (let t = 0; t < 2187; t++) {
    let x = t, sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m]; let r = 0, mul = 1;
      for (let to = 0; to < 7; to++) { r += ((co[mv.cp[to]] + mv.co[to]) % 3) * mul; mul *= 3; }
      twistMove[t * 18 + m] = r;
    }
  }
  for (let t = 0; t < 2048; t++) {
    let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (t >> i) & 1; sum += eo[i]; }
    eo[11] = sum & 1;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m]; let r = 0;
      for (let to = 0; to < 11; to++) r += ((eo[mv.ep[to]] + mv.eo[to]) & 1) << to;
      flipMove[t * 18 + m] = r;
    }
  }
  const pos = new Array(4);
  for (let s = 0; s < 495; s++) {
    let rank = 494 - s;
    for (let i = 3; i >= 0; i--) {
      let p = i;
      while (p + 1 <= 11 && NCK[p + 1][i + 1] <= rank) p++;
      pos[i] = p; rank -= NCK[p][i + 1];
    }
    let ud = 0, sl = 0;
    for (let i = 0; i < 12; i++) ep[i] = (sl < 4 && pos[sl] === i) ? 8 + (sl++) : ud++;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m]; const ep2 = new Array(12);
      for (let to = 0; to < 12; to++) ep2[to] = ep[mv.ep[to]];
      sliceMove[s * 18 + m] = sliceCoordOf(ep2);
    }
  }
  for (let c = 0; c < 40320; c++) {
    unrankPerm(c, 8, perm);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m]; const p2 = new Array(8);
      for (let to = 0; to < 8; to++) p2[to] = perm[mv.cp[to]];
      cornerMove[c * 18 + m] = rankPerm(p2, 8);
    }
  }
  for (let c = 0; c < 40320; c++) {
    unrankPerm(c, 8, perm);
    for (let i = 0; i < 8; i++) ep[i] = perm[i];
    ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
    for (const m of PHASE2_MOVES) {
      const mv = MOVES18[m]; const p2 = new Array(8);
      for (let to = 0; to < 8; to++) p2[to] = ep[mv.ep[to]];
      udEdgeMove[c * 18 + m] = rankPerm(p2, 8);
    }
  }
  const perm4 = new Array(4);
  for (let c = 0; c < 24; c++) {
    unrankPerm(c, 4, perm4);
    for (let i = 0; i < 8; i++) ep[i] = i;
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + perm4[i];
    for (const m of PHASE2_MOVES) {
      const mv = MOVES18[m]; const p2 = new Array(4);
      for (let to = 0; to < 4; to++) p2[to] = ep[mv.ep[8 + to]] - 8;
      sliceEdgeMove[c * 18 + m] = rankPerm(p2, 4);
    }
  }
  bfs(pruneTS, 2187, 495, twistMove, sliceMove, null);
  bfs(pruneFS, 2048, 495, flipMove, sliceMove, null);
  bfs(pruneCS, 40320, 24, cornerMove, sliceEdgeMove, PHASE2_MOVES);
  bfs(pruneES, 40320, 24, udEdgeMove, sliceEdgeMove, PHASE2_MOVES);
  bfs(pruneTF, 2187, 2048, twistMove, flipMove, null);
  buildMitm();
  // (cornerPerm, slice) joint BFS distance
  distCS1.fill(-1);
  {
    const cm495 = new Uint32Array(40320 * 18);
    for (let i = 0; i < 40320 * 18; i++) cm495[i] = cornerMove[i] * 495;
    const q = new Int32Array(40320 * 495);
    let head = 0, tail = 0;
    distCS1[0] = 0; q[tail++] = 0;
    while (head < tail) {
      const cur = q[head++];
      const cp = (cur / 495) | 0, sl = cur - cp * 495;
      const d = distCS1[cur] + 1;
      const cbase = cp * 18, sbase = sl * 18;
      for (let m = 0; m < 18; m++) {
        const n = cm495[cbase + m] + sliceMove[sbase + m];
        if (distCS1[n] < 0) { distCS1[n] = d; q[tail++] = n; }
      }
    }
  }
}
// Meet-in-the-middle table for phase 2: exact distance + move sequence for every
// G1 state within 6 phase-2 moves of solved. Key (cp*40320+ue)*24+sp.
const MITM = new Map();
function buildMitm() {
  MITM.set(0, 1);
  let frontier = [0];
  for (let depth = 0; depth < 7; depth++) {
    const next = [];
    for (const key of frontier) {
      const sp = key % 24;
      const t = (key - sp) / 24;
      const ue = t % 40320;
      const cp = (t - ue) / 40320;
      const code = MITM.get(key);
      for (const m of PHASE2_MOVES) {
        const nk = (cornerMove[cp * 18 + m] * 40320 + udEdgeMove[ue * 18 + m]) * 24 + sliceEdgeMove[sp * 18 + m];
        if (!MITM.has(nk)) { MITM.set(nk, code * 19 + (m + 1)); next.push(nk); }
      }
    }
    frontier = next;
  }
}
function mitmDecode(code, out) {
  // returns length; out[0..len-1] = solving moves (inverse of the stored sequence)
  const seq = [];
  let c = code;
  while (c > 1) { seq.push((c % 19) - 1); c = (c / 19) | 0; }
  for (let i = 0; i < seq.length; i++) out[i] = invMove(seq[i]);
  return seq.length;
}
function bfs(table, na, nb, moveA, moveB, moves) {
  table.fill(-1);
  const q = new Int32Array(na * nb);
  let head = 0, tail = 0;
  table[0] = 0; q[tail++] = 0;
  const ms = moves ?? ALL_MOVES;
  const mA = new Int32Array(na * 18);
  for (let i = 0; i < na * 18; i++) mA[i] = moveA[i] * nb;
  while (head < tail) {
    const cur = q[head++];
    const a = (cur / nb) | 0, b = cur - a * nb;
    const d = table[cur] + 1;
    const ab = a * 18, bb = b * 18;
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      const n = mA[ab + m] + moveB[bb + m];
      if (table[n] < 0) { table[n] = d; q[tail++] = n; }
    }
  }
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);

// ---------- move lists with face/axis pruning (index 6 = no previous face) ----------
const MOVES1 = [], MOVES2 = [];
for (let pf = 0; pf <= 6; pf++) {
  const l1 = [], l2 = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (pf !== 6) {
      if (f === pf) continue;
      if (f % 3 === pf % 3 && f < pf) continue; // opposite faces only in increasing order
    }
    l1.push(m);
    if (PHASE2_MOVES.includes(m)) l2.push(m);
  }
  MOVES1.push(Int8Array.from(l1)); MOVES2.push(Int8Array.from(l2));
}

// ---------- solution normalisation (merge same-face and opposite-face sandwiches) ----------
function combinePowers(p1, p2) { const s = (p1 + 1 + p2 + 1) % 4; return s === 0 ? -1 : s - 1; }
function normalize(moves) {
  const a = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i + 1 < a.length; i++) {
      const f1 = (a[i] / 3) | 0, f2 = (a[i + 1] / 3) | 0;
      if (f1 === f2) {
        const np = combinePowers(a[i] % 3, a[i + 1] % 3);
        if (np < 0) a.splice(i, 2); else a.splice(i, 2, f1 * 3 + np);
        changed = true; break;
      }
      if (i + 2 < a.length && ((a[i + 2] / 3) | 0) === f1 && f2 % 3 === f1 % 3) {
        const np = combinePowers(a[i] % 3, a[i + 2] % 3);
        const mid = a[i + 1];
        if (np < 0) a.splice(i, 3, mid); else a.splice(i, 3, f1 * 3 + np, mid);
        changed = true; break;
      }
    }
  }
  return a;
}

// ---------- views: 3 axes via 3D facelet rotation + colour rename, x normal/inverse ----------
const FACE_DIR = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const FL_POS = [], FL_NOR = [];
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  let p;
  if (f === 0) p = [c - 1, 1, r - 1];
  else if (f === 1) p = [1, 1 - r, 1 - c];
  else if (f === 2) p = [c - 1, 1 - r, 1];
  else if (f === 3) p = [c - 1, -1, 1 - r];
  else if (f === 4) p = [-1, 1 - r, c - 1];
  else p = [1 - c, 1 - r, -1];
  FL_POS.push(p); FL_NOR.push(FACE_DIR[f]);
}
const ROT = [
  (v) => v,                              // Y axis (identity)
  (v) => [v[1], -v[0], v[2]],            // X axis: (x,y,z)->(y,-x,z)
  (v) => [v[0], -v[2], v[1]],            // Z axis: (x,y,z)->(x,-z,y)
];
const ROT_INV = [
  (v) => v,
  (v) => [-v[1], v[0], v[2]],
  (v) => [v[0], v[2], -v[1]],
];
function faceOfDir(d) { return FACE_DIR.findIndex((x) => x[0] === d[0] && x[1] === d[1] && x[2] === d[2]); }
const AXIS_VIEW = ROT.map((R, ai) => {
  const Ri = ROT_INV[ai];
  const srcIdx = new Array(54);
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  const byKey = new Map();
  for (let i = 0; i < 54; i++) byKey.set(key(FL_POS[i], FL_NOR[i]), i);
  for (let j = 0; j < 54; j++) srcIdx[j] = byKey.get(key(Ri(FL_POS[j]), Ri(FL_NOR[j])));
  const rename = FACE_DIR.map((d) => FACES[faceOfDir(R(d))]);
  const moveFaceBack = FACE_DIR.map((d) => faceOfDir(Ri(d)));
  return { srcIdx, rename, moveFaceBack };
});
function viewCubieOf(origCubie, axis, inv) {
  const fl = faceletsFromCubie(origCubie);
  const V = AXIS_VIEW[axis];
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = V.rename[FACES.indexOf(fl[V.srcIdx[j]])];
  const c = cubieFromFacelets(out.join(''));
  return inv ? invertCubie(c) : c;
}
function convertViewMoves(viewMoves, axis, inv) {
  let ms = viewMoves;
  if (inv) ms = ms.slice().reverse().map(invMove);
  const back = AXIS_VIEW[axis].moveFaceBack;
  return ms.map((m) => back[(m / 3) | 0] * 3 + (m % 3));
}

// ---------- search ----------
let NODES = 0, LIMIT = 0, ABORT = false, STOPFIRST = false;
let D1CUR = 0, F2LEN = 0;
let CUR = null; // current solver state
const path1 = new Int8Array(40), path2 = new Int8Array(40);
const ORD = [], ORDH = [], CTW = [], CFL = [], CSL = [];
for (let d = 0; d < 40; d++) { ORD.push(new Int8Array(18)); ORDH.push(new Int16Array(18)); CTW.push(new Int16Array(18)); CFL.push(new Int16Array(18)); CSL.push(new Int16Array(18)); }
const CCP = [];
for (let d = 0; d < 40; d++) CCP.push(new Int32Array(18));
const LC = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
const LE1 = new Array(12), LE2 = new Array(12);
const SP4 = [0, 0, 0, 0];
const LC2 = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
function applyInPlace(dst, src, m) {
  const mv = MOVES18[m];
  for (let to = 0; to < 8; to++) { const f = mv.cp[to]; dst.cp[to] = src.cp[f]; dst.co[to] = (src.co[f] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = mv.ep[to]; dst.ep[to] = src.ep[f]; dst.eo[to] = (src.eo[f] + mv.eo[to]) & 1; }
}

function acceptCandidate(view, g, moves2) {
  const full = [];
  for (let i = 0; i < g; i++) full.push(path1[i]);
  for (const m of moves2) full.push(m);
  const norm = normalize(full);
  if (norm.length >= CUR.best) return;
  const orig = convertViewMoves(norm, view.axis, view.inv);
  if (!replayOk(CUR.cubie, orig)) return;
  CUR.best = orig.length;
  CUR.bestMoves = orig;
}

function leaf(view, g, cpR) {
  // reconstruct edge permutation to get the UD-edge permutation rank
  let epSrc = view.cubie.ep;
  let epDst = LE1;
  for (let i = 0; i < g; i++) {
    const mv = MOVES18[path1[i]];
    for (let to = 0; to < 12; to++) epDst[to] = epSrc[mv.ep[to]];
    const t = epSrc; epSrc = epDst; epDst = t === view.cubie.ep ? LE2 : t;
  }
  const ueR = rankPerm(epSrc, 8);
  SP4[0] = epSrc[8] - 8; SP4[1] = epSrc[9] - 8; SP4[2] = epSrc[10] - 8; SP4[3] = epSrc[11] - 8;
  const spR = rankPerm(SP4, 4);
  let maxB2 = CUR.best - g;
  if (maxB2 > 18) maxB2 = 18;
  if (maxB2 < 0) return;
  const key = (cpR * 40320 + ueR) * 24 + spR;
  const cached = view.cache.get(key);
  if (Array.isArray(cached)) { acceptCandidate(view, g, cached); return; }
  if (cached !== undefined && -cached - 1 >= maxB2) return;
  const a = pruneCS[cpR * 24 + spR], b = pruneES[ueR * 24 + spR];
  const h2 = a > b ? a : b;
  if (h2 > maxB2) { if (view.cache.size < 800000) view.cache.set(key, -maxB2 - 1); return; }
  for (let bound2 = h2; bound2 <= maxB2; bound2++) {
    if (dfs2(cpR, ueR, spR, 0, bound2, 6)) {
      const moves2 = Array.from(path2.slice(0, F2LEN));
      if (view.cache.size < 800000) view.cache.set(key, moves2);
      acceptCandidate(view, g, moves2);
      return;
    }
    if (ABORT) return;
  }
  if (view.cache.size < 800000) view.cache.set(key, -maxB2 - 1);
}

const MITM_OUT = new Int8Array(8);
function dfs2(cp, ue, sp, g2, bound2, prevFace) {
  if (ABORT) return false;
  if (++NODES > LIMIT) { ABORT = true; return false; }
  const a = pruneCS[cp * 24 + sp], b = pruneES[ue * 24 + sp];
  const h2 = a > b ? a : b;
  if (g2 + h2 > bound2) return false;
  if (h2 === 0) { F2LEN = g2; return true; }
  const mv = MITM.get((cp * 40320 + ue) * 24 + sp);
  if (mv !== undefined) {
    const len = mitmDecode(mv, MITM_OUT);
    if (g2 + len > bound2) return false;
    for (let i = 0; i < len; i++) path2[g2 + i] = MITM_OUT[i];
    F2LEN = g2 + len;
    return true;
  }
  const cands = MOVES2[prevFace];
  const ord = ORD[g2 + 20], ordH = ORDH[g2 + 20];
  const ctw = CTW[g2 + 20], cfl = CFL[g2 + 20], csl = CSL[g2 + 20];
  let cnt = 0;
  for (let i = 0; i < cands.length; i++) {
    const m = cands[i];
    const ncp = cornerMove[cp * 18 + m], nue = udEdgeMove[ue * 18 + m], nsp = sliceEdgeMove[sp * 18 + m];
    const aa = pruneCS[ncp * 24 + nsp], bb = pruneES[nue * 24 + nsp];
    const hh = aa > bb ? aa : bb;
    if (g2 + 1 + hh > bound2) continue;
    let k = cnt++;
    while (k > 0 && (ordH[k - 1] > hh || (ordH[k - 1] === hh && ord[k - 1] > m))) {
      ord[k] = ord[k - 1]; ordH[k] = ordH[k - 1]; ctw[k] = ctw[k - 1]; cfl[k] = cfl[k - 1]; csl[k] = csl[k - 1]; k--;
    }
    ord[k] = m; ordH[k] = hh; ctw[k] = ncp; cfl[k] = nue; csl[k] = nsp;
  }
  for (let k = 0; k < cnt; k++) {
    path2[g2] = ord[k];
    if (dfs2(ctw[k], cfl[k], csl[k], g2 + 1, bound2, (ord[k] / 3) | 0)) return true;
    if (ABORT) return false;
  }
  return false;
}

// Phase-1 search as IDA* on the phase-1 depth D1 (shallow leaves first), over
// an explicit depth-indexed stack so a view can pause at any node budget and
// resume exactly where it stopped. Prunes: g+h1>D1, and total-length bounds
// g+h1>=best and g+distCS1>=best. Leaves at exact depth D1 go
// straight into phase 2.
let MAXD1 = 12;
function h1Of(tw, fl, sl) {
  const a = pruneTS[tw * 495 + sl], b = pruneFS[fl * 495 + sl], c = pruneTF[tw * 2048 + fl];
  let h = a > b ? a : b;
  if (c > h) h = c;
  return h;
}
function runView(S, view, maxNodes) {
  if (view.done) return;
  CUR = S;
  LIMIT = NODES + maxNodes;
  ABORT = false;
  const maxD1 = S.maxD1;
  const Ftw = view.Ftw, Ffl = view.Ffl, Fsl = view.Fsl, Fcp = view.Fcp;
  const Fidx = view.Fidx, Fcnt = view.Fcnt, Fmove = view.Fmove, Fleaf = view.Fleaf;
  const Cord = view.Cord, Ctw = view.Ctw, Cfl = view.Cfl, Csl = view.Csl, Ccp = view.Ccp, Cmv = view.Cmv;
  const pack = view.pack;
  while (true) {
    if (!view.started) {
      if (view.D1next > maxD1 || view.D1next >= CUR.best) { view.done = true; return; }
      view.D1cur = view.D1next;
      view.started = true;
      view.depth = 0;
      NODES++;
      genFrame(view, view.tw, view.fl, view.sl, view.cpR, 0, 6, -1);
    }
    let depth = view.depth;
    let aborted = false;
    while (true) {
      if (depth < 0) break;
      if (NODES >= LIMIT) { aborted = true; break; }
      if (Fleaf[depth]) {
        for (let i = 1; i <= depth; i++) path1[i - 1] = Fmove[i];
        leaf(view, depth, Fcp[depth]);
        if (ABORT) { aborted = true; break; }
        Fleaf[depth] = 0;
        depth--;
        if (STOPFIRST && S.bestMoves) break;
        continue;
      }
      if (Fidx[depth] < Fcnt[depth]) {
        const slot = Cord[depth][Fidx[depth]++];
        const m = Cmv[depth][slot];
        NODES++;
        depth++;
        genFrame(view, Ctw[depth - 1][slot], Cfl[depth - 1][slot], Csl[depth - 1][slot], Ccp[depth - 1][slot], depth, (m / 3) | 0, m);
      } else {
        depth--;
      }
    }
    view.depth = depth;
    if (aborted || (STOPFIRST && S.bestMoves)) return;
    if (depth < 0) {
      view.started = false;
      view.D1next++;
      if (NODES >= LIMIT) return;
      continue;
    }
    return;
  }
}
function genFrame(view, tw, fl, sl, cpR, g, prevFace, moveIn) {
  view.Ftw[g] = tw; view.Ffl[g] = fl; view.Fsl[g] = sl; view.Fcp[g] = cpR; view.Fmove[g] = moveIn;
  view.Fidx[g] = 0; view.Fcnt[g] = 0; view.Fleaf[g] = 0;
  const TM = twistMove, FM = flipMove, SM = sliceMove, CM = cornerMove;
  const PTS = pruneTS, PFS = pruneFS, DCS = distCS1, PTF = pruneTF;
  const a = PTS[tw * 495 + sl], b = PFS[fl * 495 + sl], c = pruneTF[tw * 2048 + fl];
  let h = a > b ? a : b;
  if (c > h) h = c;
  if (h === 0) { if (g === view.D1cur) view.Fleaf[g] = 1; return; }
  const D1 = view.D1cur;
  const best = CUR.best;
  if (g + h > D1 || g + h >= best) return;
  const ord = view.Cord[g], ctw = view.Ctw[g], cfl = view.Cfl[g], csl = view.Csl[g], ccp = view.Ccp[g], cmv = view.Cmv[g];
  const pack = view.pack;
  const cands = MOVES1[prevFace];
  const clen = cands.length;
  const slBase = sl * 18, twBase = tw * 18, flBase = fl * 18, cpBase = cpR * 18;
  let cnt = 0;
  for (let i = 0; i < clen; i++) {
    const m = cands[i];
    const ntw = TM[twBase + m], nfl = FM[flBase + m], nsl = SM[slBase + m];
    const aa = PTS[ntw * 495 + nsl], bb = PFS[nfl * 495 + nsl];
    let hh = aa > bb ? aa : bb;
    if (g + 1 + hh > D1 || g + 1 + hh >= best) continue;
    const cc = PTF[ntw * 2048 + nfl];
    if (cc > hh) { hh = cc; if (g + 1 + hh > D1 || g + 1 + hh >= best) continue; }
    const ncp = CM[cpBase + m];
    const dc1 = DCS[ncp * 495 + nsl];
    if (g + 1 + dc1 >= best) continue;
    const mx = hh > dc1 ? hh : dc1;
    const pk = (mx * 128 + hh * 8 + dc1) * 32 + cnt;
    let k = cnt++;
    while (k > 0 && pack[k - 1] > pk) { pack[k] = pack[k - 1]; k--; }
    pack[k] = pk;
    ctw[cnt - 1] = ntw; cfl[cnt - 1] = nfl; csl[cnt - 1] = nsl; ccp[cnt - 1] = ncp; cmv[cnt - 1] = m;
  }
  for (let k = 0; k < cnt; k++) ord[k] = pack[k] % 32;
  view.Fcnt[g] = cnt;
}

// ---------- per-cube solver ----------
function makeSolver(cubie) {
  const views = [];
  for (const inv of [false, true]) for (let axis = 0; axis < 3; axis++) {
    const vc = viewCubieOf(cubie, axis, inv);
    const tw = twistCoordOf(vc.co), fl = flipCoordOf(vc.eo), sl = sliceCoordOf(vc.ep);
    const cpR = rankPerm(vc.cp, 8);
    const h1root = h1Of(tw, fl, sl);
    const mk = (Ctor, n) => { const a = []; for (let d = 0; d < 16; d++) a.push(new Ctor(n)); return a; };
    const view = {
      cubie: vc, axis, inv, tw, fl, sl, cpR, h1root, D1next: h1root, D1cur: 0,
      started: false, depth: 0, done: false, cache: new Map(),
      Ftw: new Int16Array(16), Ffl: new Int16Array(16), Fsl: new Int16Array(16),
      Fcp: new Int32Array(16), Fidx: new Int8Array(16),
      Fcnt: new Int8Array(16), Fmove: new Int8Array(16), Fleaf: new Int8Array(16),
      Cord: mk(Int8Array, 18), Ctw: mk(Int16Array, 18), Cfl: mk(Int16Array, 18),
      Csl: mk(Int16Array, 18), Ccp: mk(Int32Array, 18), Cmv: mk(Int8Array, 18),
      pack: new Int32Array(18),
    };
    views.push(view);
  }
  views.sort((x, y) => Math.max(x.h1root, distCS1[x.cpR * 495 + x.sl]) - Math.max(y.h1root, distCS1[y.cpR * 495 + y.sl]));
  return { cubie, best: 999, bestMoves: null, views, maxD1: 12 };
}
function quickFirst(S, budget) {
  STOPFIRST = true;
  const end = NODES + budget;
  for (const view of S.views) {
    while (!S.bestMoves && NODES < end && !view.done) {
      runView(S, view, Math.min(2000000, end - NODES));
    }
    if (S.bestMoves || NODES >= end) break;
  }
  STOPFIRST = false;
}
function solverRun(S, budgetEnd, stopLen) {
  while (NODES < budgetEnd && S.best > stopLen) {
    let progressed = false;
    for (const view of S.views) {
      if (view.done) continue;
      progressed = true;
      runView(S, view, Math.min(500000, budgetEnd - NODES));
      if (S.best <= stopLen || NODES >= budgetEnd) break;
    }
    if (!progressed) break;
  }
}
const PREMOVE_ORDER = [11, 2, 10, 0, 16, 9, 1, 4, 13, 7]; // D', U', D2, U, B2, D, U2, R2, L2, F2
// ---------- main ----------
const TOTAL_CAP = 36000000;
buildTables();
let ids = [];
try { ids = readdirSync(INPUT_DIR).filter((x) => /^i\d{3}$/.test(x)).sort(); } catch { ids = []; }
if (ids.length === 0) ids = Array.from({ length: 10 }, (_, i) => 'i' + String(i + 1).padStart(3, '0'));

const solvers = ids.map((id) => {
  const s = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').replace(/\s+/g, '');
  return makeSolver(cubieFromFacelets(s));
});

function writeOutputs() {
  for (let i = 0; i < ids.length; i++) {
    const dir = join(OUTPUT_DIR, ids[i]);
    mkdirSync(dir, { recursive: true });
    const moves = solvers[i].bestMoves ?? [];
    const text = moves.map((m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]).join(' ');
    writeFileSync(join(dir, 'solution.txt'), text === '' ? '' : text + '\n');
  }
}

// Stage A: guaranteed first solution for every cube.
for (const S of solvers) quickFirst(S, 8000000);
writeOutputs();
// Pass 1: moderate budget per cube.
for (const S of solvers) solverRun(S, NODES + 1000000, 15);
writeOutputs();
// Pass 2: premove sweeps over the worst cubes (one premove across all of
// them, then the next), then phase-1 depth-13 continuation.
for (const m of PREMOVE_ORDER) {
  if (NODES >= TOTAL_CAP) break;
  const targets = solvers.filter((S) => S.best >= 19).sort((a, b) => b.best - a.best);
  for (const S of targets) {
    if (NODES >= TOTAL_CAP || S.best < 19) continue;
    const sub = makeSolver(applyCubie(S.cubie, MOVES18[m]));
    sub.best = S.best - 1;
    solverRun(sub, Math.min(NODES + 1600000, TOTAL_CAP), S.best - 2);
    if (sub.bestMoves) {
      const cand = normalize([m, ...sub.bestMoves]);
      if (cand.length < S.best && replayOk(S.cubie, cand)) {
        S.best = cand.length;
        S.bestMoves = cand;
      }
    }
  }
  writeOutputs();
}
while (NODES < TOTAL_CAP) {
  let worst = null;
  for (const S of solvers) if (S.best > 14 && (worst === null || S.best > worst.best)) worst = S;
  if (!worst) break;
  if (worst.maxD1 < 13) {
    worst.maxD1 = 13;
    for (const v of worst.views) if (v.done && v.D1next <= 13) v.done = false;
  }
  solverRun(worst, Math.min(NODES + 4000000, TOTAL_CAP), 14);
}
writeOutputs();
