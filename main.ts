// Rubik's cube solver for make.fun rubiks-cube-solver-01: Kociemba two-phase search over coordinate
// tables, written from the algorithm's standard theory. One run answers every instance under /input
// (or $MAKEFUN_INPUT_DIR), writing /output/<id>/solution.txt. Work is budgeted by search nodes,
// never by the clock, so two executions write the same bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7); edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A move m = face*3 + power, faces U R F D L B = 0..5, power 0/1/2 = quarter/half/counter-quarter.
const FACES = 'URFDLB';
const POW = ['', '2', "'"];
const moveName = (m) => FACES[(m / 3) | 0] + POW[m % 3];

// The six quarter turns as cubie permutations: applying move q to cube c gives
// cp'[i] = cp[q.cp[i]], co'[i] = (co[q.cp[i]] + q.co[i]) % 3, likewise for edges.
const QUARTER = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// All 18 moves as cubie permutations, built by composing quarter turns.
const MOVES = [];
{
  const ident = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  const compose = (c, q) => {
    const o = ident();
    for (let i = 0; i < 8; i++) { o.cp[i] = c.cp[q.cp[i]]; o.co[i] = (c.co[q.cp[i]] + q.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { o.ep[i] = c.ep[q.ep[i]]; o.eo[i] = (c.eo[q.ep[i]] + q.eo[i]) % 2; }
    return o;
  };
  for (let f = 0; f < 6; f++) {
    let c = ident();
    for (let p = 0; p < 3; p++) { c = compose(c, QUARTER[f]); MOVES.push(c); }
  }
}

function applyMove(c, m) {
  const q = MOVES[m];
  const cp = c.cp.slice(), co = c.co.slice(), ep = c.ep.slice(), eo = c.eo.slice();
  for (let i = 0; i < 8; i++) { c.cp[i] = cp[q.cp[i]]; c.co[i] = (co[q.cp[i]] + q.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { c.ep[i] = ep[q.ep[i]]; c.eo[i] = (eo[q.ep[i]] + q.eo[i]) % 2; }
}

const solvedCubie = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
const cloneCubie = (c) => ({ cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() });
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelets: 54 letters, faces U R F D L B in order, nine per face, row by row from outside
// (U up for the side faces, F at the bottom of U's picture and at the top of D's).
const CF = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EF = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CCOL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const ECOL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s) {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CF[i][ori]], b = s[CF[i][(ori + 1) % 3]], d = s[CF[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CCOL[k][0] === a && CCOL[k][1] === b && CCOL[k][2] === d) { j = k; break; }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (ECOL[k][0] === a && ECOL[k][1] === b) { j = k; break; }
    if (j < 0) { for (let k = 0; k < 12; k++) if (ECOL[k][0] === b && ECOL[k][1] === a) { j = k; o = 1; break; } }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CF[i][(n + c.co[i]) % 3]] = CCOL[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EF[i][(n + c.eo[i]) % 2]] = ECOL[c.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k])); }

const twistOf = (co) => { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; };
const flipOf = (eo) => { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; };
function sliceOf(ep) {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += CNK[i][k + 1]; k++; }
  return idx;
}
const SOLVED_SLICE = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 494
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let k = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) k++; idx += k * FACT[n - 1 - i]; }
  return idx;
}
const cpermOf = (cp) => permIndex(cp, 8);
function epermOf(ep) { return permIndex(ep.slice(0, 8), 8); }
function spermOf(ep) { let idx = 0; const p = [ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]; for (let i = 0; i < 4; i++) { let k = 0; for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) k++; idx += k * FACT[3 - i]; } return idx; }

function setTwist(co, v) { let par = 0; for (let i = 6; i >= 0; i--) { co[i] = v % 3; par += co[i]; v = (v / 3) | 0; } co[7] = (3 - (par % 3)) % 3; }
function setFlip(eo, v) { let par = 0; for (let i = 10; i >= 0; i--) { eo[i] = v % 2; par += eo[i]; v = (v / 2) | 0; } eo[11] = (2 - (par % 2)) % 2; }
function setSlice(ep, v) {
  const pos = [0, 0, 0, 0];
  let rem = v;
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (CNK[p + 1][k] <= rem) p++; pos[k - 1] = p; rem -= CNK[p][k]; }
  let u = 0, s = 8;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? s++ : u++;
}
function setPerm(p, n, v, base) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = (v / f) | 0; v -= k * f; p[i] = avail.splice(k, 1)[0]; }
}

// Edge half-coordinates: positions and order of three named edges among the 12 edge slots.
// eA tracks edges UR UF UL (0,1,2), eB tracks UB DR DF (3,4,5); each ranges over C(12,3)*6 = 1320.

// Corner-half coordinate: positions and order of the four U corners (0..3), 1680 states.

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;
const P2MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IS_P2 = new Uint8Array(18);
for (const m of P2MOVES) IS_P2[m] = 1;

// Move restrictions: never the same face twice running; opposite faces only in the order
// U before D, R before L, F before B. Index 6 is "no previous move".
const FACE_OF = new Int8Array(18);
for (let m = 0; m < 18; m++) FACE_OF[m] = (m / 3) | 0;
const NEXT1 = [], NEXT2 = [];
for (let last = 0; last <= 6; last++) {
  const a = [], b = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    a.push(m);
    if (IS_P2[m]) b.push(m);
  }
  NEXT1.push(Int8Array.from(a)); NEXT2.push(Int8Array.from(b));
}

let twistMove, flipMove, sliceMove, cpermMove, epermMove, spermMove;
let distSliceTwist, distSliceFlip, distTwistFlip, distCpermSperm, distEpermSperm, boundCorner, bcMove;
let cpermPhase2Min, boundCS2, ballPacked, ballDist, ballOff2;

function buildMoveTable(size, setCoord, getCoord) {
  const table = new Uint16Array(size * 18);
  const c = solvedCubie();
  const d = solvedCubie();
  for (let v = 0; v < size; v++) {
    setCoord(c, v);
    for (let m = 0; m < 18; m++) {
      const q = MOVES[m];
      for (let i = 0; i < 8; i++) { d.cp[i] = c.cp[q.cp[i]]; d.co[i] = (c.co[q.cp[i]] + q.co[i]) % 3; }
      for (let i = 0; i < 12; i++) { d.ep[i] = c.ep[q.ep[i]]; d.eo[i] = (c.eo[q.ep[i]] + q.eo[i]) % 2; }
      table[v * 18 + m] = getCoord(d);
    }
  }
  return table;
}

function initTables() {
  twistMove = buildMoveTable(N_TWIST, (c, v) => setTwist(c.co, v), (c) => twistOf(c.co));
  flipMove = buildMoveTable(N_FLIP, (c, v) => setFlip(c.eo, v), (c) => flipOf(c.eo));
  sliceMove = buildMoveTable(N_SLICE, (c, v) => setSlice(c.ep, v), (c) => sliceOf(c.ep));
  cpermMove = buildMoveTable(N_CPERM, (c, v) => setPerm(c.cp, 8, v, 0), (c) => cpermOf(c.cp));
  epermMove = buildMoveTable(N_EPERM, (c, v) => { setPerm(c.ep, 8, v, 0); c.ep[8] = 8; c.ep[9] = 9; c.ep[10] = 10; c.ep[11] = 11; }, (c) => epermOf(c.ep));
  spermMove = buildMoveTable(N_SPERM, (c, v) => { const p = [0, 0, 0, 0]; setPerm(p, 4, v, 8); c.ep[8] = p[0]; c.ep[9] = p[1]; c.ep[10] = p[2]; c.ep[11] = p[3]; }, (c) => spermOf(c.ep));

  // BFS pruning tables, specialized loops (no per-state closures).
  {
    const size = N_TWIST * N_SLICE;
    distSliceTwist = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    distSliceTwist[SOLVED_SLICE] = 0; q[0] = SOLVED_SLICE;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = q[head++], nd = distSliceTwist[cur] + 1;
      const twist = (cur / N_SLICE) | 0, slice = cur - twist * N_SLICE;
      const tRow = twist * 18, sRow = slice * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = twistMove[tRow + m] * N_SLICE + sliceMove[sRow + m];
        if (distSliceTwist[nxt] === 255) { distSliceTwist[nxt] = nd; q[tail++] = nxt; }
      }
    }
  }
  {
    const size = N_FLIP * N_SLICE;
    distSliceFlip = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    distSliceFlip[SOLVED_SLICE] = 0; q[0] = SOLVED_SLICE;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = q[head++], nd = distSliceFlip[cur] + 1;
      const flip = (cur / N_SLICE) | 0, slice = cur - flip * N_SLICE;
      const fRow = flip * 18, sRow = slice * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = flipMove[fRow + m] * N_SLICE + sliceMove[sRow + m];
        if (distSliceFlip[nxt] === 255) { distSliceFlip[nxt] = nd; q[tail++] = nxt; }
      }
    }
  }
  {
    const size = N_TWIST * N_FLIP;
    distTwistFlip = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    distTwistFlip[0] = 0; q[0] = 0;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = q[head++], nd = distTwistFlip[cur] + 1;
      const twist = (cur / N_FLIP) | 0, flip = cur - twist * N_FLIP;
      const tRow = twist * 18, fRow = flip * 18;
      for (let m = 0; m < 18; m++) {
        const nxt = twistMove[tRow + m] * N_FLIP + flipMove[fRow + m];
        if (distTwistFlip[nxt] === 255) { distTwistFlip[nxt] = nd; q[tail++] = nxt; }
      }
    }
  }
  {
    const size = N_CPERM * N_SPERM;
    distCpermSperm = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    distCpermSperm[0] = 0; q[0] = 0;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = q[head++], nd = distCpermSperm[cur] + 1;
      const cp = (cur / N_SPERM) | 0, sp = cur - cp * N_SPERM;
      const cRow = cp * 18, sRow = sp * 18;
      for (let k = 0; k < 10; k++) {
        const m = P2MOVES[k];
        const nxt = cpermMove[cRow + m] * N_SPERM + spermMove[sRow + m];
        if (distCpermSperm[nxt] === 255) { distCpermSperm[nxt] = nd; q[tail++] = nxt; }
      }
    }
  }
  {
    const size = N_EPERM * N_SPERM;
    distEpermSperm = new Uint8Array(size).fill(255);
    const q = new Int32Array(size);
    distEpermSperm[0] = 0; q[0] = 0;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = q[head++], nd = distEpermSperm[cur] + 1;
      const ep = (cur / N_SPERM) | 0, sp = cur - ep * N_SPERM;
      const eRow = ep * 18, sRow = sp * 18;
      for (let k = 0; k < 10; k++) {
        const m = P2MOVES[k];
        const nxt = epermMove[eRow + m] * N_SPERM + spermMove[sRow + m];
        if (distEpermSperm[nxt] === 255) { distEpermSperm[nxt] = nd; q[tail++] = nxt; }
      }
    }
  }
  // Phase-2-aware phase-1 bounds. boundCorner[cperm] lower-bounds (phase-1 moves still to come
  // plus phase-2 moves) from the corner permutation alone: the cheapest way to walk the corner
  // permutation to some entry permutation c' and then pay c' cheapest phase-2 corner cost.
  // boundEdge[eA*1320+eB] does the same from the arrangement of edges 0..5.
  {
    const init = new Uint8Array(N_CPERM);
    for (let c = 0; c < N_CPERM; c++) {
      let mn = 255;
      for (let s = 0; s < N_SPERM; s++) { const d = distCpermSperm[c * N_SPERM + s]; if (d < mn) mn = d; }
      init[c] = mn;
    }
    cpermPhase2Min = init;
    boundCorner = dial(N_CPERM, init, (cur, push) => {
      const row = cur * 18;
      for (let m = 0; m < 18; m++) push(cpermMove[row + m]);
    });
    bcMove = new Uint8Array(N_CPERM * 18);
    for (let i = 0; i < N_CPERM * 18; i++) bcMove[i] = boundCorner[cpermMove[i]];
  }

  // Joint lower bounds on remaining moves (phase-1 completion + phase 2), computed as
  // shortest paths on projected state graphs: walk the projection to slice-home, then pay
  // the cheapest phase-2 cost consistent with the projection. Valid because any real
  // completion projects to such a walk ending in a consistent subgroup state.
  boundCS2 = (() => {
    const cpermMove495 = new Uint32Array(N_CPERM * 18);
    for (let i = 0; i < N_CPERM * 18; i++) cpermMove495[i] = cpermMove[i] * N_SLICE;
    const dist = new Uint8Array(N_CPERM * N_SLICE).fill(255);
    const buckets = [];
    for (let d = 0; d < 64; d++) buckets.push([]);
    for (let c = 0; c < N_CPERM; c++) {
      const idx = c * N_SLICE + SOLVED_SLICE;
      dist[idx] = cpermPhase2Min[c];
      buckets[cpermPhase2Min[c]].push(idx);
    }
    for (let d = 0; d < 63; d++) {
      const bucket = buckets[d];
      for (let bi = 0; bi < bucket.length; bi++) {
        const idx = bucket[bi];
        if (dist[idx] !== d) continue;
        const c = (idx / N_SLICE) | 0;
        const s = idx - c * N_SLICE;
        const cRow = c * 18, sRow = s * 18;
        for (let m = 0; m < 18; m++) {
          const nidx = cpermMove495[cRow + m] + sliceMove[sRow + m];
          if (d + 1 < dist[nidx]) { dist[nidx] = d + 1; buckets[d + 1].push(nidx); }
        }
      }
    }
    return dist;
  })();

  {
  // Exact joint phase-1 distance ball: every (twist, flip, slice) state within 6 moves of
  // the subgroup goal, with its exact distance. Packed coord = twist*1013760 + flip*495 +
  // slice, stored sorted; a (twist, flip>>4) offset index gives short-segment lookups.
  {
    const R = 6;
    let cap = 1 << 20;
    let allPacked = new Uint32Array(cap);
    let allDist = new Uint8Array(cap);
    let count = 0;
    const ensure = (n) => {
      if (n <= cap) return;
      while (cap < n) cap *= 2;
      const np = new Uint32Array(cap); np.set(allPacked); allPacked = np;
      const nd = new Uint8Array(cap); nd.set(allDist); allDist = nd;
    };
    allPacked[0] = SOLVED_SLICE; allDist[0] = 0;
    count = 1;
    let visited = new Uint32Array([SOLVED_SLICE]);
    let levelStart = 0, levelEnd = 1;
    const CHUNK = 262144;
    for (let level = 1; level <= R; level++) {
      const newLevelStart = count;
      for (let cs = levelStart; cs < levelEnd; cs += CHUNK) {
        const ce = Math.min(levelEnd, cs + CHUNK);
        const nCand = (ce - cs) * 18;
        let candP = new Uint32Array(nCand);
        let ci = 0;
        for (let i = cs; i < ce; i++) {
          const packed0 = allPacked[i];
          const t = Math.floor(packed0 / 1013760);
          const rem = packed0 - t * 1013760;
          const f = Math.floor(rem / 495);
          const s = rem - f * 495;
          const tRow = t * 18, fRow = f * 18, sRow = s * 18;
          for (let m = 0; m < 18; m++) {
            candP[ci++] = twistMove[tRow + m] * 1013760 + flipMove[fRow + m] * 495 + sliceMove[sRow + m];
          }
        }
        {
          let srcP = candP;
          let dstP = new Uint32Array(nCand);
          const cnt = new Uint32Array(65536);
          for (let pass = 0; pass < 2; pass++) {
            cnt.fill(0);
            const shift = pass * 16;
            for (let i = 0; i < nCand; i++) cnt[(srcP[i] >>> shift) & 65535]++;
            let sum = 0;
            for (let i = 0; i < 65536; i++) { const c = cnt[i]; cnt[i] = sum; sum += c; }
            for (let i = 0; i < nCand; i++) {
              const key = (srcP[i] >>> shift) & 65535;
              dstP[cnt[key]++] = srcP[i];
            }
            const tP = srcP; srcP = dstP; dstP = tP;
          }
          candP = srcP;
        }
        const chunkStart = count;
        let vi = 0;
        let i = 0;
        while (i < nCand) {
          const packed = candP[i];
          while (vi < visited.length && visited[vi] < packed) vi++;
          const inVisited = vi < visited.length && visited[vi] === packed;
          let j = i;
          while (j < nCand && candP[j] === packed) j++;
          if (!inVisited) {
            ensure(count + 1);
            allPacked[count] = packed;
            allDist[count] = level;
            count++;
          }
          i = j;
        }
        if (count > chunkStart) {
          const merged = new Uint32Array(visited.length + (count - chunkStart));
          let a = 0, b = chunkStart, w = 0;
          while (a < visited.length && b < count) merged[w++] = visited[a] < allPacked[b] ? visited[a++] : allPacked[b++];
          while (a < visited.length) merged[w++] = visited[a++];
          while (b < count) merged[w++] = allPacked[b++];
          visited = merged;
        }
      }
      levelStart = newLevelStart;
      levelEnd = count;
    }
    const N = count;
    ballPacked = visited;
    ballDist = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const p = allPacked[i];
      let lo = 0, hi = N - 1, pos = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (visited[mid] === p) { pos = mid; break; }
        if (visited[mid] < p) lo = mid + 1; else hi = mid - 1;
      }
      ballDist[pos] = allDist[i];
    }
    ballOff2 = new Uint32Array(2187 * 128 + 1);
    for (let i = 0; i < N; i++) ballOff2[((ballPacked[i] / 7920) | 0) + 1]++;
    for (let i = 0; i < 2187 * 128; i++) ballOff2[i + 1] += ballOff2[i];
  }
  }
}

// Shortest-path distances on an unweighted graph whose states start at init[] (255 = unset):
// dist[x] = min over paths x -> y of (path length + init[y]). Dial's algorithm by buckets.
function dial(size, init, expand) {
  const dist = new Uint8Array(size).fill(255);
  const buckets = Array.from({ length: 64 }, () => []);
  for (let i = 0; i < size; i++) if (init[i] < 255) { dist[i] = init[i]; buckets[init[i]].push(i); }
  for (let d = 0; d < 64; d++) {
    const bucket = buckets[d];
    for (let bi = 0; bi < bucket.length; bi++) {
      const cur = bucket[bi];
      if (dist[cur] !== d) continue;
      expand(cur, (nxt) => {
        if (d + 1 < dist[nxt]) { dist[nxt] = d + 1; buckets[d + 1].push(nxt); }
      });
    }
  }
  return dist;
}

// ---------------------------------------------------------------- search
// The searcher captures the tables as closure constants so the hot loops read locals.
function makeSearcher() {
  const TM = twistMove, FM = flipMove, SM = sliceMove, CM = cpermMove, EM = epermMove, SPM = spermMove;
  const DST = distSliceTwist, DSF = distSliceFlip, DTF = distTwistFlip;
  const TM495 = new Uint32Array(N_TWIST * 18), FM495 = new Uint32Array(N_FLIP * 18), TM2048 = new Uint32Array(N_TWIST * 18);
  for (let i = 0; i < N_TWIST * 18; i++) { TM495[i] = TM[i] * 495; TM2048[i] = TM[i] * 2048; }
  for (let i = 0; i < N_FLIP * 18; i++) FM495[i] = FM[i] * 495;
  const DCS = distCpermSperm, DES = distEpermSperm;
  const BCS2 = boundCS2, BC = boundCorner, BCM = bcMove;
  const BP = ballPacked, BD = ballDist, BO2 = ballOff2, CPMIN = cpermPhase2Min;
  // Remaining-moves lower bound at a state about to be placed at depth `depth1`, refined
  // progressively: joint (twist, cornerHalf), then (cperm, slice), then the edge bounds.
  const remBound = (cperm, slice) => BCS2[cperm * 495 + slice];
  const N1 = NEXT1, N2 = NEXT2, ISP2 = IS_P2, FACE = FACE_OF;
  const path = new Int8Array(128);
  const bestPath = new Int8Array(128);
  const sM = new Int8Array(128 * 18), sP = new Int32Array(128 * 18),
    sA = new Int32Array(128 * 18), sB = new Int32Array(128 * 18), sC = new Int32Array(128 * 18),
    sD = new Int32Array(128 * 18), sDist = new Int32Array(128 * 18), sOrd = new Int8Array(128 * 18);
  const epWork = new Array(12), epTmp = new Array(12);

  let nodes = 0, nodeLimit = Infinity, stop = false, bestLen = 100, firstOnly = false;
  let viewEp = null;

  function dist1(twist, flip, slice) {
    let d = DST[twist * 495 + slice];
    const b = DSF[flip * 495 + slice];
    if (b > d) d = b;
    const c = DTF[twist * 2048 + flip];
    if (c > d) d = c;
    return d;
  }
  function dist2(cperm, eperm, sperm) {
    const a = DCS[cperm * 24 + sperm];
    const b = DES[eperm * 24 + sperm];
    return a > b ? a : b;
  }

  // Phase 2 by iterative deepening: shortest completion first, so bounds tighten early.
  function phase2(depth, togo, cperm, eperm, sperm, lastFace) {
    if (++nodes > nodeLimit) { stop = true; return false; }
    const d = dist2(cperm, eperm, sperm);
    if (d > togo) return false;
    if (togo === 0) return d === 0;
    const base = depth * 18;
    const next = N2[lastFace];
    const cRow = cperm * 18, eRow = eperm * 18, sRow = sperm * 18;
    let n = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nc = CM[cRow + m], ne = EM[eRow + m], ns = SPM[sRow + m];
      const nd = dist2(nc, ne, ns);
      if (nd > togo - 1) continue;
      sM[base + n] = m; sA[base + n] = nc; sB[base + n] = ne; sC[base + n] = ns; sDist[base + n] = nd; n++;
    }
    for (let i = 1; i < n; i++) {
      const m = sM[base + i], a = sA[base + i], b = sB[base + i], c = sC[base + i], dd = sDist[base + i];
      let j = i - 1;
      while (j >= 0 && (sDist[base + j] > dd || (sDist[base + j] === dd && sM[base + j] > m))) {
        sM[base + j + 1] = sM[base + j]; sA[base + j + 1] = sA[base + j]; sB[base + j + 1] = sB[base + j]; sC[base + j + 1] = sC[base + j]; sDist[base + j + 1] = sDist[base + j]; j--;
      }
      sM[base + j + 1] = m; sA[base + j + 1] = a; sB[base + j + 1] = b; sC[base + j + 1] = c; sDist[base + j + 1] = dd;
    }
    for (let k = 0; k < n; k++) {
      path[depth] = sM[base + k];
      if (phase2(depth + 1, togo - 1, sA[base + k], sB[base + k], sC[base + k], FACE[sM[base + k]])) return true;
      if (stop) return false;
    }
    return false;
  }

  // Branch-and-bound phase 2: one DFS seeking any completion with total depth < bestLen,
  // children ordered by phase-2 distance. Used when bestLen is already finite (tight limit),
  // where it avoids IDA*'s repeated re-search at each depth.
  function phase2B(depth, cperm, eperm, sperm, lastFace) {
    if (++nodes > nodeLimit) { stop = true; return; }
    const d = dist2(cperm, eperm, sperm);
    if (d === 0) {
      if (depth < bestLen) {
        bestLen = depth;
        for (let i = 0; i < depth; i++) bestPath[i] = path[i];
      }
      return;
    }
    if (depth + d >= bestLen) return;
    const base = depth * 18;
    const next = N2[lastFace];
    const cRow = cperm * 18, eRow = eperm * 18, sRow = sperm * 18;
    let n = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nc = CM[cRow + m], ne = EM[eRow + m], ns = SPM[sRow + m];
      const nd = dist2(nc, ne, ns);
      if (depth + 1 + nd >= bestLen) continue;
      sM[base + n] = m; sA[base + n] = nc; sB[base + n] = ne; sC[base + n] = ns; sDist[base + n] = nd; n++;
    }
    for (let i = 1; i < n; i++) {
      const m = sM[base + i], a = sA[base + i], b = sB[base + i], c = sC[base + i], dd = sDist[base + i];
      let j = i - 1;
      while (j >= 0 && (sDist[base + j] > dd || (sDist[base + j] === dd && sM[base + j] > m))) {
        sM[base + j + 1] = sM[base + j]; sA[base + j + 1] = sA[base + j]; sB[base + j + 1] = sB[base + j]; sC[base + j + 1] = sC[base + j]; sDist[base + j + 1] = sDist[base + j]; j--;
      }
      sM[base + j + 1] = m; sA[base + j + 1] = a; sB[base + j + 1] = b; sC[base + j + 1] = c; sDist[base + j + 1] = dd;
    }
    for (let k = 0; k < n; k++) {
      path[depth] = sM[base + k];
      phase2B(depth + 1, sA[base + k], sB[base + k], sC[base + k], FACE[sM[base + k]]);
      if (stop) return;
    }
  }

  function enterPhase2With(d1, cperm, eperm, sperm) {
    const lb2 = dist2(cperm, eperm, sperm);
    if (d1 + lb2 >= bestLen) return;
    const lastFace = d1 === 0 ? 6 : FACE[path[d1 - 1]];
    if (firstOnly || bestLen - d1 > 10) {
      for (let d2 = lb2; d1 + d2 < bestLen; d2++) {
        if (phase2(d1, d2, cperm, eperm, sperm, lastFace)) {
          bestLen = d1 + d2;
          for (let i = 0; i < bestLen; i++) bestPath[i] = path[i];
          if (firstOnly) stop = true;
          return;
        }
        if (stop) return;
      }
      return;
    }
    phase2B(d1, cperm, eperm, sperm, lastFace);
  }

  function enterPhase2(d1, cperm) {
    if (d1 + CPMIN[cperm] >= bestLen) return;
    for (let j = 0; j < 12; j++) epWork[j] = viewEp[j];
    for (let i = 0; i < d1; i++) {
      const q = MOVES[path[i]].ep;
      for (let j = 0; j < 12; j++) epTmp[j] = epWork[q[j]];
      for (let j = 0; j < 12; j++) epWork[j] = epTmp[j];
    }
    enterPhase2With(d1, cperm, epermOf(epWork), spermOf(epWork));
  }

  // Recursive phase-1 DFS: children are buffered per depth, pruned by the phase-1
  // distance tables and the remaining-moves bound, and visited best-first while the
  // incumbent is still loose.
  function phase1r(depth, g, twist, flip, slice, cperm, lastFace, d1) {
    if (++nodes > nodeLimit) { stop = true; return; }
    if (depth === g) {
      if (d1 === 0 && !ISP2[path[g - 1]]) enterPhase2(g, cperm);
      return;
    }
    const next = N1[lastFace];
    const tRow = twist * 18, fRow = flip * 18, sRow = slice * 18, cRow = cperm * 18;
    const togo1 = g - depth - 1, depth1 = depth + 1;
    const needDist = togo1 < 10;
    if (!(bestLen > 20 && depth < g - 3)) {
      // Direct recursion: no child buffering needed when ordering is off.
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        const nt = TM[tRow + m], ns = SM[sRow + m];
        let d1c = 10;
        if (needDist) {
          const dA = DST[TM495[tRow + m] + ns];
          if (dA > togo1) continue;
          const nf = FM[fRow + m];
          const dB = DSF[FM495[fRow + m] + ns];
          if (dB > togo1) continue;
          d1c = dA > dB ? dA : dB;
          if (togo1 <= 6) {
            if (d1c >= togo1 - 2) {
              const bIdx = ballLookup(nt, nf, ns);
              if (bIdx < 0 || BD[bIdx] > togo1) continue;
              d1c = BD[bIdx];
            }
          } else if (d1c >= togo1 - 2) {
            const dC = DTF[TM2048[tRow + m] + nf];
            if (dC > togo1) continue;
            if (dC > d1c) d1c = dC;
          }
        }
        let bound = depth1 + 13 < bestLen ? 0 : BCM[cRow + m];
        if (depth1 + bound >= bestLen) continue;
        const nc = CM[cRow + m];
        if (depth1 + bound >= bestLen - 6) {
          bound = remBound(nc, ns);
          if (depth1 + bound >= bestLen) continue;
        }
        path[depth] = m;
        phase1r(depth1, g, nt, FM[fRow + m], ns, nc, FACE[m], d1c);
        if (stop) return;
      }
      return;
    }
    const base = depth * 18;
    let n = 0;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const nt = TM[tRow + m], ns = SM[sRow + m];
      let d1c = 10;
      if (needDist) {
        const dA = DST[TM495[tRow + m] + ns];
        if (dA > togo1) continue;
        const nf = FM[fRow + m];
        const dB = DSF[FM495[fRow + m] + ns];
        if (dB > togo1) continue;
        d1c = dA > dB ? dA : dB;
        if (togo1 <= 6) {
          if (d1c >= togo1 - 2) {
            const bIdx = ballLookup(nt, nf, ns);
            if (bIdx < 0 || BD[bIdx] > togo1) continue;
            d1c = BD[bIdx];
          }
        } else if (d1c >= togo1 - 2) {
          const dC = DTF[TM2048[tRow + m] + nf];
          if (dC > togo1) continue;
          if (dC > d1c) d1c = dC;
        }
      }
      const nf = FM[fRow + m];
      let bound = depth1 + 13 < bestLen ? 0 : BCM[cRow + m];
      if (depth1 + bound >= bestLen) continue;
      const nc = CM[cRow + m];
      if (depth1 + bound >= bestLen - 6) {
        bound = remBound(nc, ns);
        if (depth1 + bound >= bestLen) continue;
      }
      sM[base + n] = m;
      sP[base + n] = nt | (nf << 12) | (ns << 23);
      sD[base + n] = nc;

      sDist[base + n] = bound * 16 + d1c;
      sOrd[base + n] = n;
      n++;
    }
    if ((bestLen > 20 || g >= 14) && depth < g - 3) {
      for (let i = 1; i < n; i++) {
        const oi = sOrd[base + i], sc = sDist[base + oi], m = sM[base + oi];
        let j = i - 1;
        while (j >= 0 && (sDist[base + sOrd[base + j]] > sc || (sDist[base + sOrd[base + j]] === sc && sM[base + sOrd[base + j]] > m))) {
          sOrd[base + j + 1] = sOrd[base + j]; j--;
        }
        sOrd[base + j + 1] = oi;
      }
    }
    for (let k = 0; k < n; k++) {
      const kk = sOrd[base + k];
      if (depth1 + (sDist[base + kk] >> 4) >= bestLen) continue;
      path[depth] = sM[base + kk];
      const p = sP[base + kk];
      phase1r(depth1, g, p & 4095, (p >> 12) & 2047, (p >> 23) & 511, sD[base + kk], FACE[sM[base + kk]], sDist[base + kk] & 15);
      if (stop) return;
    }
  }

  function ballLookup(twist, flip, slice) {
    const base = twist * 128 + (flip >> 4);
    const packed = twist * 1013760 + flip * 495 + slice;
    let lo = BO2[base], hi = BO2[base + 1] - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = BP[mid];
      if (v === packed) return mid;
      if (v < packed) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  }

  function phase1(g, twist, flip, slice, cperm) {
    if (g === 0) {
      if (++nodes > nodeLimit) { stop = true; return; }
      if (dist1(twist, flip, slice) === 0) enterPhase2(0, cperm);
      return;
    }
    phase1r(0, g, twist, flip, slice, cperm, 6, dist1(twist, flip, slice));
  }

  function run(cubie, budget, startG, maxG, first, boundLen) {
    viewEp = cubie.ep;
    nodes = 0; nodeLimit = budget; stop = false; firstOnly = first;
    bestLen = boundLen;
    const twist = twistOf(cubie.co), flip = flipOf(cubie.eo), slice = sliceOf(cubie.ep), cperm = cpermOf(cubie.cp);
    const lb1 = dist1(twist, flip, slice);
    let completedG = Math.max(lb1, startG) - 1;
    for (let g = Math.max(lb1, startG); g <= maxG && g < bestLen && !stop; g++) {
      phase1(g, twist, flip, slice, cperm);
      if (!stop) completedG = g;
    }
    const improved = bestLen < boundLen;
    return { moves: improved ? Array.from(bestPath.subarray(0, bestLen)) : null, nodes, completedG, bestLen };
  }

  return { run };
}

let searcher = null;
function solveFirst(cubie) {
  const r = searcher.run(cubie, 200000000, 0, 12, true, 100);
  return r.moves;
}

// ---------------------------------------------------------------- views
// Six views: three choices of which cube axis plays the UD role, each on the cube and on its
// inverse. Axis views rotate the facelet string in 3D and rename colours so the centres are
// canonical again; solution moves map back through the inverse rotation.
const FACE_N = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const FACELET_POS = [];
for (let f = 0; f < 6; f++) {
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    if (f === 0) FACELET_POS.push([c - 1, 1, r - 1]);
    else if (f === 3) FACELET_POS.push([c - 1, -1, 1 - r]);
    else if (f === 1) FACELET_POS.push([1, 1 - r, 1 - c]);
    else if (f === 4) FACELET_POS.push([-1, 1 - r, c - 1]);
    else if (f === 2) FACELET_POS.push([c - 1, 1 - r, 1]);
    else FACELET_POS.push([1 - c, 1 - r, -1]);
  }
}
const faceletIndex = new Map();
for (let i = 0; i < 54; i++) {
  const f = (i / 9) | 0;
  faceletIndex.set(FACELET_POS[i].join(',') + '|' + FACE_N[f].join(','), i);
}
const ROT_I = (v) => v;
const ROT_Z = (v) => [-v[1], v[0], v[2]]; // R axis -> U
const ROT_X = (v) => [v[0], v[2], -v[1]]; // F axis -> U

function makeView(rot, inverted) {
  // perm[j] = i: rotated facelet j shows original facelet i's sticker, renamed.
  const perm = new Array(54);
  const rename = new Array(6); // rename[oldFace] = newFace
  for (let f = 0; f < 6; f++) {
    const rn = rot(FACE_N[f]);
    for (let g = 0; g < 6; g++) if (FACE_N[g][0] === rn[0] && FACE_N[g][1] === rn[1] && FACE_N[g][2] === rn[2]) rename[f] = g;
  }
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0;
    const rp = rot(FACELET_POS[i]), rn = rot(FACE_N[f]);
    perm[faceletIndex.get(rp.join(',') + '|' + rn.join(','))] = i;
  }
  // moveBack[g] = f: a move on face g in the rotated frame is a move on face f originally.
  const moveBack = new Array(6);
  for (let f = 0; f < 6; f++) moveBack[rename[f]] = f;
  return { perm, rename, moveBack, inverted };
}
const VIEWS = [
  makeView(ROT_I, false), makeView(ROT_I, true),
  makeView(ROT_Z, false), makeView(ROT_Z, true),
  makeView(ROT_X, false), makeView(ROT_X, true),
];

function invertCubie(c) {
  const o = solvedCubie();
  for (let i = 0; i < 8; i++) { o.cp[c.cp[i]] = i; o.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { o.ep[c.ep[i]] = i; o.eo[c.ep[i]] = c.eo[i]; }
  return o;
}
const INV_POWER = [2, 1, 0];
function viewCubie(cubie, view) {
  const s = toFacelets(cubie);
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = FACES[view.rename[FACES.indexOf(s[view.perm[j]])]];
  const c = parseFacelets(out.join(''));
  return view.inverted ? invertCubie(c) : c;
}
function mapBackMoves(moves, view) {
  let ms = moves;
  if (view.inverted) {
    ms = [];
    for (let i = moves.length - 1; i >= 0; i--) ms.push(((moves[i] / 3) | 0) * 3 + INV_POWER[moves[i] % 3]);
  }
  return ms.map((m) => view.moveBack[(m / 3) | 0] * 3 + (m % 3));
}
function verifySolution(cubie, moves) {
  const c = cloneCubie(cubie);
  for (const m of moves) applyMove(c, m);
  return isSolved(c);
}

// ---------------------------------------------------------------- driver
const TOTAL_BUDGET = 110000000;

function solveAll(states) {
  let used = 0;
  const worstFirst = () => states
    .filter((st) => !st.solved && st.bestLen > 14)
    .sort((a, b) => b.bestLen - a.bestLen || (a.id < b.id ? -1 : 1));
  const acceptView = (st, v, moves) => {
    const mapped = mapBackMoves(moves, VIEWS[v]);
    if (verifySolution(st.cubie, mapped)) { st.best = mapped; st.bestLen = mapped.length; }
  };

  // Pass 1: every cube, all views, shallow phase-1 cap; guarantees an incumbent.
  for (const st of states) {
    if (st.solved) continue;
    for (let v = 0; v < 6 && st.bestLen > 14; v++) {
      const budget = 700000;
      const r = searcher.run(st.viewCubies[v], budget, st.doneG[v] + 1, 11, false, st.bestLen);
      used += r.nodes;
      st.doneG[v] = Math.max(st.doneG[v], r.completedG);
      if (r.moves) {
        const mapped = mapBackMoves(r.moves, VIEWS[v]);
        if (verifySolution(st.cubie, mapped)) { st.best = mapped; st.bestLen = mapped.length; }
      }
    }
    if (!st.best) {
      const fb = solveFirst(st.cubie);
      if (fb) { st.best = fb; st.bestLen = fb.length; }
    }
  }
  // Pass 1.5: one depth-12 sweep on each cube's best view (cheap wins live here).
  for (const st of states) {
    if (st.solved || st.bestLen <= 14) continue;
    const v = st.viewOrder[0];
    const r = searcher.run(st.viewCubies[v], 800000, st.doneG[v] + 1, 12, false, st.bestLen);
    used += r.nodes;
    st.doneG[v] = Math.max(st.doneG[v], r.completedG);
    if (r.moves) acceptView(st, v, r.moves);
  }
  // Pass 2: spend the remaining node budget on deeper phase-1 searches. Phase A
  // enumerates entry depth 13 view by view; Phase B tries depth 14 on the cubes
  // still at 18+ once every view has had its depth-13 pass.
  // Phase A: g13 views in priority order — cubes that just improved stay hot, stubborn
  // cubes cool down as their view rank advances.
  {
    const phaseBudget = TOTAL_BUDGET - used;
    let spent = 0;
    for (const st of states) { st.nextRank = 0; st.gained = false; }
    while (spent < phaseBudget) {
      let pick = null, pickScore = -1e9;
      for (const st of states) {
        if (st.solved || st.bestLen <= 18 || st.nextRank >= 6) continue;
        const score = st.bestLen * 10 - st.nextRank * 8 + (st.gained ? 50 : 0);
        if (score > pickScore || (score === pickScore && pick && st.id < pick.id)) { pick = st; pickScore = score; }
      }
      if (!pick) break;
      const v = pick.viewOrder[pick.nextRank];
      pick.nextRank++;
      if (pick.doneG[v] >= 13) continue;
      const cap = Math.min(8000000, phaseBudget - spent);
      const before = pick.bestLen;
      const r = searcher.run(pick.viewCubies[v], cap, pick.doneG[v] + 1, 13, false, pick.bestLen);
      spent += r.nodes; used += r.nodes;
      pick.doneG[v] = Math.max(pick.doneG[v], r.completedG);
      if (r.moves) acceptView(pick, v, r.moves);
      pick.gained = pick.bestLen < before;
    }
  }
  // Phase B: depth 14 for cubes still at 19+, same priority discipline.
  {
    for (const st of states) { st.nextRank = 0; st.gained = false; }
    while (used < TOTAL_BUDGET) {
      let pick = null, pickScore = -1e9;
      for (const st of states) {
        if (st.solved || st.bestLen <= 17 || st.nextRank >= 6) continue;
        const score = st.bestLen * 10 - st.nextRank * 8 + (st.gained ? 50 : 0);
        if (score > pickScore || (score === pickScore && pick && st.id < pick.id)) { pick = st; pickScore = score; }
      }
      if (!pick) break;
      const v = pick.viewOrder[pick.nextRank];
      pick.nextRank++;
      if (pick.doneG[v] >= 14) continue;
      const cap = Math.min(16000000, TOTAL_BUDGET - used);
      const before = pick.bestLen;
      const r = searcher.run(pick.viewCubies[v], cap, pick.doneG[v] + 1, 14, false, pick.bestLen);
      used += r.nodes;
      pick.doneG[v] = Math.max(pick.doneG[v], r.completedG);
      if (r.moves) acceptView(pick, v, r.moves);
      pick.gained = pick.bestLen < before;
    }
  }
}

initTables();
searcher = makeSearcher();
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const states = [];
for (const id of readdirSync(I).sort()) {
  const cubie = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (!cubie) { states.push({ id, cubie: null, solved: true, best: [], bestLen: 0, doneG: [99, 99, 99, 99, 99, 99], viewCubies: [] }); continue; }
  const solved = isSolved(cubie);
  const viewCubies = solved ? [] : VIEWS.map((v) => viewCubie(cubie, v));
  const viewOrder = viewCubies.map((vc, v) => {
    const t = twistOf(vc.co), f = flipOf(vc.eo), s = sliceOf(vc.ep);
    const lb = Math.max(distSliceTwist[t * 495 + s], distSliceFlip[f * 495 + s], distTwistFlip[t * 2048 + f]);
    return { v, lb };
  }).sort((a, b) => a.lb - b.lb || a.v - b.v).map((x) => x.v);
  states.push({
    id, cubie, solved,
    best: solved ? [] : null, bestLen: solved ? 0 : 100,
    doneG: [0, 0, 0, 0, 0, 0],
    viewCubies, viewOrder,
  });
}
solveAll(states);
for (const st of states) {
  mkdirSync(join(O, st.id), { recursive: true });
  writeFileSync(join(O, st.id, 'solution.txt'), (st.best ?? []).map(moveName).join(' ') + '\n');
}
