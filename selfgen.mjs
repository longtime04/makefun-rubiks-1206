// Self-generated test set: 30 scrambles produced exactly the way the kit generator
// produces them (scramble length uniform in 16..18; moves drawn uniformly from the 18
// face turns, rejecting a move whose face equals the previous face or the face opposite
// the previous face). Deterministic mulberry32 stream, seed 20261207.
// Writes sg-in-1..3 (10 cubes each) + sg-manifest-*.json, runs main.ts on each batch,
// verifies with verify.mjs, and prints aggregate statistics.
import { mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { replay } from './verify.mjs';

const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const SOLVED = FACES.map((f) => f.repeat(9)).join('');

// Facelet permutations from 3D geometry (same independent construction as verify.mjs).
const AXIS = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
const FACELETS = [];
for (let f = 0; f < 6; f++) {
  const n = AXIS[FACES[f]];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    let pos;
    if (f === 0) pos = [c - 1, 1, r - 1];        // U
    else if (f === 1) pos = [1, 1 - r, 1 - c];   // R
    else if (f === 2) pos = [c - 1, 1 - r, 1];   // F
    else if (f === 3) pos = [c - 1, -1, 1 - r];  // D
    else if (f === 4) pos = [-1, 1 - r, c - 1];  // L
    else pos = [1 - c, 1 - r, -1];               // B
    FACELETS.push({ pos, normal: n });
  }
}
function rot(v, axis) { // rotate -90 degrees about axis (right-hand rule gives clockwise viewed from outside)
  const [x, y, z] = v, [a, b, c] = axis;
  const dot = x * a + y * b + z * c;
  const cx = b * z - c * y, cy = c * x - a * z, cz = a * y - b * x;
  return [dot * a - cx, dot * b - cy, dot * c - cz];
}
const key = (p, n) => p.join(',') + '|' + n.join(',');
const INDEX = new Map(FACELETS.map((fl, i) => [key(fl.pos, fl.normal), i]));
const PERMS = FACES.map((fname) => {
  const axis = AXIS[fname];
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const { pos, normal } = FACELETS[i];
    const layer = pos[0] * axis[0] + pos[1] * axis[1] + pos[2] * axis[2];
    if (layer === 1) perm[INDEX.get(key(rot(pos, axis), rot(normal, axis)))] = i;
    else perm[i] = i;
  }
  return perm;
});
function applyMoves(state, moves) {
  let s = state.split('');
  for (const m of moves) {
    const f = (m / 3) | 0, p = m % 3;
    const times = p === 0 ? 1 : p === 1 ? 2 : 3;
    for (let t = 0; t < times; t++) {
      const ns = new Array(54);
      for (let i = 0; i < 54; i++) ns[i] = s[PERMS[f][i]];
      s = ns;
    }
  }
  return s.join('');
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20261207);
const randint = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

const cubes = [];
for (let i = 0; i < 30; i++) {
  const L = randint(16, 18);
  const moves = [];
  let last = -1;
  while (moves.length < L) {
    const m = randint(0, 17);
    const face = (m / 3) | 0;
    if (face === last || face === last - 3) continue;
    moves.push(m);
    last = face;
  }
  cubes.push({ id: 's' + String(i + 1).padStart(3, '0'), cube: applyMoves(SOLVED, moves), par: L - 2, L });
}

const t0 = Date.now();
let totalPoints = 0, worst = 0, allSolved = true;
const perCube = [];
for (let b = 0; b < 3; b++) {
  const batch = cubes.slice(b * 10, b * 10 + 10);
  const inDir = `sg-in-${b + 1}`, outDir = `sg-out-${b + 1}`;
  for (const c of batch) {
    mkdirSync(`${inDir}/${c.id}`, { recursive: true });
    writeFileSync(`${inDir}/${c.id}/cube.txt`, c.cube + '\n');
  }
  writeFileSync(`sg-manifest-${b + 1}.json`, JSON.stringify(Object.fromEntries(batch.map((c) => [c.id, { par: c.par }])), null, 1));
  const bt = Date.now();
  execFileSync('node', ['main.ts'], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir },
    stdio: 'inherit',
  });
  const secs = ((Date.now() - bt) / 1000).toFixed(1);
  for (const c of batch) {
    const solPath = `${outDir}/${c.id}/solution.txt`;
    const sol = existsSync(solPath) ? readFileSync(solPath, 'utf8').trim() : '';
    const moves = sol === '' ? [] : sol.split(/\s+/);
    const ok = replay(c.cube, moves) === SOLVED;
    const pts = ok ? 200 + 800 * Math.min(1, c.par / moves.length) ** 2 : 0;
    totalPoints += pts;
    if (moves.length > worst) worst = moves.length;
    if (!ok) allSolved = false;
    perCube.push(`${c.id} L=${c.L} par=${c.par} moves=${moves.length} solved=${ok} pts=${pts.toFixed(1)}`);
  }
  console.log(`batch ${b + 1} wall ${secs}s`);
}
console.log(perCube.join('\n'));
console.log(`allSolved=${allSolved} worstMoves=${worst} meanScore=${Math.floor((totalPoints * 1000) / 30 + 0.5)} totalWall=${((Date.now() - t0) / 1000).toFixed(1)}s`);
