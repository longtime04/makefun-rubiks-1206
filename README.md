# Rubik's Cube Solver — make.fun entry

![rank](https://make.fun/api/competitions/rubiks-cube-solver-01-run-20261206/rank.svg?repo=longtime04/makefun-rubiks-1206)

A two-phase (Kociemba-style) 3×3 solver written from scratch in a single dependency-free
Node program (`main.ts`, plain JavaScript). For each of the 10 input cubes it searches for a
short half-turn-metric solution under a fixed node-count budget, so output is deterministic:
two runs on the same input produce byte-identical files.

## Algorithm

**Coordinates.** Phase 1 tracks corner twist (2187), edge flip (2048), the UD-slice edge
combination (495), and the corner permutation (40320). Phase 2 tracks corner permutation,
UD-edge permutation (40320), and slice-edge permutation (24). All move tables are generated
at startup from the cubie move definitions.

**Pruning tables.** Joint distance tables (slice×twist), (slice×flip), and (twist×flip) bound
phase 1; joint (corner-perm×slice-perm) and (edge-perm×slice-perm) tables bound phase 2.
Two extra admissible bounds estimate the remaining total moves from a phase-1 state:
a Dial-algorithm bound on the (corner-perm × slice) graph (distance to slice-home plus the
minimum phase-2 cost of the resulting corner permutation), and an exact joint
(twist, flip, slice) distance ball of radius 6 (1.14M states) that replaces the pairwise
bounds near the subgroup. Pruning is staged cheapest-first, and children are generated with
the standard move restrictions (no same-face or opposite-face repeats).

**Search.** Phase 1 is an iterative-deepening DFS over entry depth g. At each subgroup entry,
phase 2 runs as a branch-and-bound (children ordered by the phase-2 bound) when the remaining
slack is small, and as plain IDA* otherwise; a corner-permutation lower bound rejects entries
that cannot beat the incumbent before any edge work is done. Phase 1 children are ordered by
(bound, distance) while the incumbent is loose, and generated inline once ordering no longer
pays. Because the last subgroup entry of an optimal solution can sit at depth 13–17, the
search enumerates g up to 13 exhaustively and g = 14 selectively; exhaustiveness at a given g
is what proves no shorter solution enters the subgroup at or before that depth.

**Views.** The cube is solved in 6 frames: 3 choices of which axis is the UD axis, each with
and without inverting the cube. Solutions are mapped back to the original frame and verified
by replay before being accepted. Views matter because the last-entry depth of a short
solution varies by frame.

**Budget allocation (node counts only, never wall-clock).** Pass 1 gives every cube a solution
(700k nodes per view, g ≤ 11, with a first-solution fallback). Pass 1.5 sweeps g ≤ 12 on each
cube's lowest-bound view. Phase A then spends the bulk of the 110M-node budget on g = 13 view
searches chosen by a priority rule — cubes that just improved stay hot, stubborn cubes cool
down as their view rank advances — and Phase B spends any remainder on g = 14 searches.
A cube leaves the pool at 14 moves (maximum score is already guaranteed there).

**Startup.** All tables are built at process start: move tables, five BFS pruning tables, the
two Dial bounds, and the radius-6 distance ball (~11s on the development VM, ~38MB of tables).

## Results

Practice set (10 cubes, pars 14–16): **10/10 solved, score 736744**,
moves `[19, 18, 18, 19, 19, 19, 19, 18, 19, 16]`.

Self-generated test (30 scrambles, same generation method as the kit: uniform length 16–18,
uniform face turns with same/opposite-face rejection; mulberry32 seed 20261207; solved in
three batches of 10 with a fresh budget per batch): **all 30 solved, mean score 758813,
worst case 19 moves**. See `selfgen.mjs`.

Determinism: two consecutive practice runs produce byte-identical `solution.txt` files
(sha256 compared). All budgets are node counts; there is no clock or unseeded randomness in
any decision path.

## Verification

`verify.mjs` replays every output solution with an independent move implementation derived
from 3D cubie geometry (no shared code with the solver) and reports solved status, move
counts, and score:

```
node verify.mjs <inputDir> <outputDir> [manifest.json]
```

## IO contract

Reads `MAKEFUN_INPUT_DIR` (default `/input`): for each entry `<id>` in sorted order, reads
`<id>/cube.txt`. Writes `<MAKEFUN_OUTPUT_DIR>/<id>/solution.txt` (default `/output`) with the
solution moves separated by single spaces and a trailing newline.
