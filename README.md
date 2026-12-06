# Rubik's Cube Solver — make.fun

A deterministic Kociemba two-phase Rubik's cube solver in a single `main.ts` (Node 22, plain JavaScript syntax), built for the make.fun cube-solving bounty. It solves all 10 cubes with short solutions under a fixed node budget: six symmetry views, premove sweeps, and a meet-in-the-middle phase-2 table.

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/longtime04/makefun-rubiks-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/longtime04/makefun-rubiks-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

Competition: https://make.fun/bounty/rubiks-cube-solver-01-run-20261206

## Run locally

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

Input: `<input>/i001..i010/cube.txt` (54 letters, Kociemba facelet order U,R,F,D,L,B).
Output: `<output>/<id>/solution.txt` (space-separated moves such as `R U' F2`). Without the environment variables it defaults to `/input` and `/output`.

## Algorithm

- **Two-phase search (Kociemba).** Phase 1 uses twist / flip / UD-slice coordinates with BFS pruning tables (twist×slice, flip×slice, and a joint twist×flip table), plus a joint corner-permutation×slice distance bound on the total solution length. Phase 1 runs as IDA* over the phase-1 depth on an explicit resumable stack, so every view can pause at an exact node budget and continue later. Children are ordered by their bound values.
- **Phase 2.** Corner / UD-edge / slice-edge permutation coordinates with their own pruning tables, searched by IDA*, accelerated by a meet-in-the-middle table holding exact solutions for all 883,485 G1 states within 7 phase-2 moves of solved, plus a per-view transposition cache.
- **Six views.** Each cube is solved from 3 axes × forward/inverse orientations. Views are built by rotating the 54 stickers in 3D and relabeling colors; every candidate solution is replay-verified against the original cube before it is accepted.
- **Premove sweeps.** After the first pass, the worst cubes get premove treatment: prepend one phase-2 move (in the fixed order D′, U′, D2, U, B2, D, U2, R2, L2, F2), re-solve, and keep the result when it is shorter. Sweeps run one premove across all worst cubes before moving to the next premove. Remaining budget goes into phase-1 depth-13 continuation.
- **Deterministic budgeting.** All search limits are node counts (36M total), never wall-clock reads, so repeated runs produce byte-identical output. A first-solution stage guarantees every cube is answered before optimization passes begin.

## Measured results

Practice set (all 10 solved, replay-verified):

| cube | par | moves |
| --- | ---: | ---: |
| i001 | 16 | 19 |
| i002 | 14 | 18 |
| i003 | 15 | 19 |
| i004 | 14 | 19 |
| i005 | 16 | 19 |
| i006 | 14 | 19 |
| i007 | 16 | 19 |
| i008 | 15 | 18 |
| i009 | 15 | 19 |
| i010 | 15 | 16 |

Practice score: **731,050**. Self-generated sets (3 × 10 cubes, same scramble rules, fixed seed): 725,890 / 744,466 / 692,333 (mean 720,896), all solved. Runtime on the shared build machine: about 32 s for the full set including table construction (36M search nodes). `main.ts` is 28,569 bytes.
