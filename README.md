# rubiks-cube-solver

A deterministic two-phase Rubik's Cube solver in a single TypeScript file (Node 22, no dependencies). It reads 10 scrambled cubes and writes a solution for each, budgeting its search by fixed node counts (never by the clock), so two runs always produce byte-identical answers.

Entered in the make.fun bounty "Build the best Rubik's Cube solver": https://make.fun/bounty/rubiks-cube-solver-01-run-20261129

## Run it

node main.ts /input /output
