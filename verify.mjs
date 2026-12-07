// Independent verifier: replays solution.txt moves on cube.txt facelets using facelet
// permutations derived from 3D cube geometry (no code shared with the solver's cubie model),
// and scores them against par when a reference manifest is given.
// Usage: node verify.mjs <inputDir> <outputDir> [manifest.json]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Facelet layout: faces U R F D L B, nine each, row by row from outside.
// Each facelet gets a 3D cubie position and an outward normal.
const FACE_N = { U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1] };
const FACES = 'URFDLB';
const facelets = []; // {pos:[x,y,z], n:[x,y,z]}
for (const f of FACES) {
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    let pos;
    if (f === 'U') pos = [c - 1, 1, r - 1];
    else if (f === 'D') pos = [c - 1, -1, 1 - r];
    else if (f === 'R') pos = [1, 1 - r, 1 - c];
    else if (f === 'L') pos = [-1, 1 - r, c - 1];
    else if (f === 'F') pos = [c - 1, 1 - r, 1];
    else pos = [1 - c, 1 - r, -1]; // B
    facelets.push({ pos, n: FACE_N[f] });
  }
}
const key = (p, n) => p.join(',') + '|' + n.join(',');
const indexOf = new Map(facelets.map((f, i) => [key(f.pos, f.n), i]));

// Rotate vector v by -90 degrees about unit axis a (right-hand rule), i.e. clockwise
// as seen looking from the tip of a toward the origin. Components stay in {-1,0,1}.
function rotCW(v, a) {
  // Rodrigues with cos=0, sin=-1: v' = a*(a.v) - (a x v)
  const dot = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
  const cx = a[1] * v[2] - a[2] * v[1], cy = a[2] * v[0] - a[0] * v[2], cz = a[0] * v[1] - a[1] * v[0];
  return [a[0] * dot - cx, a[1] * dot - cy, a[2] * dot - cz];
}

// Facelet permutation of one clockwise quarter turn of `face`: new[i] = old[perm[i]].
function quarterPerm(face) {
  const a = FACE_N[face];
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const { pos, n } = facelets[i];
    const along = a[0] * pos[0] + a[1] * pos[1] + a[2] * pos[2];
    if (along !== 1) { perm[i] = i; continue; }
    // The sticker now at i came from the cubie that rotated into i: apply inverse rotation.
    const inv = (v) => rotCW(rotCW(rotCW(v, a), a), a);
    perm[i] = indexOf.get(key(inv(pos), inv(n)));
  }
  return perm;
}
const PERMS = {};
for (const f of FACES) {
  const q = quarterPerm(f);
  const compose = (p, r) => p.map((_, i) => r[p[i]]); // apply p then r: new[i]=old[r[p[i]]]... careful below
  // Build power perms by direct application instead: perm2[i] = q[q[i]] gives two turns.
  const q2 = q.map((_, i) => q[q[i]]);
  const q3 = q.map((_, i) => q[q2[i]]);
  PERMS[f] = [q, q2, q3];
}
function applyMoveStr(s, tok) {
  const face = tok[0];
  const power = tok.length === 1 ? 0 : tok[1] === '2' ? 1 : 2;
  const p = PERMS[face][power];
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[p[i]];
  return out.join('');
}
export function replay(cubeStr, moves) {
  let s = cubeStr;
  for (const tok of moves) s = applyMoveStr(s, tok);
  return s;
}
const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

const isMain = process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href;
if (isMain) {
const [inputDir, outputDir, manifestPath] = process.argv.slice(2);
let pars = {};
if (manifestPath) {
  const man = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const inst of man.instances) pars[inst.id] = inst.key.par;
}
let totalPoints = 0, count = 0, allSolved = true;
const rows = [];
for (const id of readdirSync(inputDir).sort()) {
  const cube = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
  const solText = readFileSync(join(outputDir, id, 'solution.txt'), 'utf8');
  const moves = solText.split(/\s+/).filter((t) => t !== '');
  const bad = moves.find((t) => !/^[URFDLB](2|')?$/.test(t));
  const solved = !bad && replay(cube, moves) === SOLVED;
  if (!solved) allSolved = false;
  let points = 0;
  if (solved && pars[id] !== undefined) points = 200 + 800 * Math.min(1, pars[id] / moves.length) ** 2;
  else if (solved) points = null;
  if (points !== null) totalPoints += points;
  count++;
  rows.push({ id, solved, moves: moves.length, par: pars[id] ?? null, points: points === null ? null : Math.round(points * 1000) / 1000, bad: bad ?? null });
}
for (const r of rows) console.log(`${r.id} solved=${r.solved} moves=${r.moves} par=${r.par} points=${r.points}${r.bad ? ' badToken=' + r.bad : ''}`);
console.log(`allSolved=${allSolved} instances=${count}`);
if (manifestPath) console.log(`score=${Math.floor((totalPoints * 1000) / count + 0.5)}`);
}
