# Method

This page explains how ecs-arena turns three games into one score for each library, and how it checks that the games test what they claim. The exact rules of the games are in [SPEC.md](../packages/spec/SPEC.md), [SPEC-survivors.md](../packages/spec/SPEC-survivors.md) and [SPEC-factory.md](../packages/spec/SPEC-factory.md).

## The score

Each library gets one score for each game. No number mixes the games.

- The score is the geometric mean, over the board scenarios of the game, of the library time divided by the `baseline-js` time. Lower is better. `baseline-js` is 1.
- The board scenarios are `skirmish` (about 5k peak entities) and `war` (about 50k) for the RTS, `grove` (about 1.1k) and `swarm` (about 3k) for survivors, and `mill` (about 6k) and `works` (about 160k) for factory. `battle` and `thicket` are for local use.
- The time is the total run time of a headline run. The report also shows p99, the max tick and the ticks over 16.6 ms.
- `baseline-js` uses plain arrays and no library. It is the vanilla entry for correctness and for the ratio. It is not ranked.

## How a run works

- **Headline runs** use [Labs](https://github.com/pmndrs/labs) in uncapped mode. One frame runs `tick()` or the phases in spec order, including any save or load. The score uses elapsed time for the full replay. Tick statistics use the CPU time of each frame.
- **Warmup.** Each run is a fresh child process. It first runs the first 20% of the scenario's ticks (at least 50) as a throwaway warmup, then times a fresh sim.
- **Adaptive run count.** A headline has 3 to 10 runs. It stops when the 95% interval of the median is under 2% of the median. An entry that has used 10 min of wall time stops after the 3-run minimum. Two libraries whose intervals overlap share a rank.
- **Clock check.** A fixed integer loop runs before the warmup and after the timed run. If the two times differ by more than 5%, the CPU clock moved and the run counts as unstable. Each entry reports its relative spread (1.4826 * MAD / median), the smallest change its run count can detect, and its unstable runs. Read a gap smaller than the min detectable change as noise.
- **Deep-dive runs** (`--deep`) call the phases one by one and record phase times, GC time, allocation and heap for each tick. The report shows the overhead of the extra timers.
- **Save and load.** The runner asks for a save after each 25th tick. It loads the newest save every `loadEvery` ticks (200 in the RTS and factory, 50 in survivors) and replays the ticks after it. The hashes must match a run without the loads. The time of each save and load is in the total. See `runner/src/schedule.ts`.

## Frame graph

`pnpm frames` runs the same headline workload in the Labs CLI. The loop runs uncapped, so the rate is simulation steps per second. Labs counts frame intervals of at least 25 ms as long (1.5 times the 60 Hz budget). Arena's table counts ticks with CPU time over 16.6 ms.

```sh
ECS_IMPL=koota ECS_SCENARIO=bricks pnpm frames --quick --no-save
ECS_IMPL=vanilla ECS_SCENARIO=bricks pnpm frames -n vanilla --baseline
ECS_IMPL=koota ECS_SCENARIO=bricks pnpm frames -n koota --compare
```

Labs compares average frame time across independent replays of the same scenario, seed and tick schedule. Use `pnpm compare` for Arena's interleaved runs and phase breakdown.

## Correctness

An implementation is correct when its hash matches the golden for every tick. `pnpm verify` checks 3 seeds for each scenario. Timing uses the first seed only. `baseline-js` writes the goldens in `goldens/`.

In rts, survivors and factory, all state is int32, and positions use 1/1024 of a tile. Float addition is not associative, so two libraries that visit entities in different orders would get different sums and different hashes. Integer state makes the result independent of iteration order. Every random number is a pure function of seed, tick, entity and purpose, so the call order does not matter either.

## Load budget

One score is fair only when the game loads each ECS feature by a known amount. Each feature that a game claims to test is a named, timed region in `baseline-js`. A flag switches one region to naive code that does the same work without the feature, for example a scan of all units in place of an index.

A region passes when all of these are true, in every scenario that claims it and with every seed. A claim is for all scenarios of a game unless the facet names its scenarios. Factory does: `mill` and `works` are two regimes, so a region that only one of them loads is claimed by that one (`scenarios` of a facet in `packages/spec/src/factory/facets.ts`):

- **Floor.** The naive region time is at least 2% of the normal tick total. A library without the feature loses at least 2% of the tick.
- **Cap.** The normal region time is at most 25% of the normal tick total. No feature takes over the score.
- **Naive is slower.** The naive region is at least 1.5 times slower than the normal region.
- **Same result.** The naive run gives the same hashes as the normal run.

`pnpm budget` runs the check on `baseline-js`. The thresholds live in `runner/src/budget-check.ts`. The design and the tuning log of each game are in [docs/design/](design/).

## Liveness

A rule that never fires never changes the hash, so an implementation could skip it. `pnpm run profile` counts the activations of each rule in `baseline-js` for each seed. It fails when a counter stays at 0. A factory rule is checked only for the scenarios that its facet names. The RTS rules are in `HARNESS` in `runner/src/games.ts`. The survivors rules come from `FACETS` and `SYSTEMS` in `packages/spec/src/survivors/facets.ts`, and the factory rules from `FACETS` in `packages/spec/src/factory/facets.ts`.

## Main and tuned entries

- `impls/<lib>` is the **main entry**. It does the same game logic as the baseline. Each loop uses the form that the library recommends for hot loops. When that form cannot express the logic, the entry uses the next documented form and marks it with one short comment. This is the ranked entry.
- `impls/<lib>-tuned` is optional. It can use any public API for maximum speed. The results label it apart.

- For bricks, the main entry is `games/bricks/entries/<lib>.ts`. It does the same logic as `vanilla.ts` in each system. The block lookup in hitBlocks and the cell check in respawnBlocks stop at the first match.

The gap between the two shows the cost of the recommended style. A main entry keeps its state in the library. It does not keep side lists, grids or maps to go around the library.

The spec fixes only the fields of the snapshot. The component layout of an entry is free.

## Numbers

The large games (rts, survivors, factory) use integers only. An integer keeps its value in every storage type.

Bricks uses plain float math. The rules use only `+`, `-`, `*`, `/` and `Math.floor`, with `DT = 1 / 60` from `shared.ts`. The vanilla entry keeps JS numbers (64-bit floats) and writes the one golden. The runner hashes the exact 64-bit value of each number, and changes -0 to 0 first.

An experiment ran 40 seeds for 10000 ticks:

- Each 64-bit layout gives the same bits on each tick: plain objects, `Float64Array` columns, plain arrays, and values in local variables.
- A `Float32Array` column changes each stored value, so the hash fails at tick 0. The game state then moves apart: 2 of 40 seeds in 200 ticks, 6 in 1000, and 35 in 10000.
- Rounding to 0.01 does not fix this. A tolerance does not fix it either, because the game state moves apart.
- Two methods fix it. One method rounds each value to 32-bit when it is stored, with one golden. The other method writes one golden for each storage type. Both methods are parked.

koota keeps JS numbers. bitecs and iris let the author pick the array type, and pass with a plain array or a 64-bit type.

Decision of the owner: ignore 32-bit for now. The project looks at it again if it becomes a problem.

## Known biases

- **`baseline-js` under-prices structural change.** Plain arrays add and remove tags almost for free. The load budget measures shares in `baseline-js` time, so structural features look cheaper than they are in an archetype library.
- **Sorting by gameId is a determinism cost.** The rules visit entities in `gameId` order wherever order changes the result. A library whose queries return entities in another order pays for a sort that a real game would skip.
- **Start-of-phase copy.** A library without double-buffered stores copies the positions before `move`, in the optional `moveStart` step. `baseline-js` does not. The deep-dive report shows the cost as its own `move.start` line.
- **The shared grid pulls ratios toward 1.** Every library uses the same kernel grid for spatial searches. That time is equal for all libraries, so it makes the ratios smaller.
- **Load knobs.** Some rules exist to put a known load on a feature. Commander orders probe random `gameId` keys to load lookup by key, and survivors scales tag durations (`tagScale`) and particle bursts (`particleScale`) to set the churn rate. The knobs are in the scenario files and the reasons are in the design docs.
- **Saves are frequent.** A save every 25 ticks and a load every 50 to 200 ticks is closer to rollback netcode than to autosave.

## Out of scope

- **Subscribed reads**, such as React bindings or network clients. They measure the binding more than the ECS.
- **Many worlds and world reset.** Each game runs one world. Load replaces its state in place.
- **Editor reflection.** No rule reads component schemas at run time.
- **Worker threads.** Most JS ECS libraries do not support them, and the rules assume one thread.
- **Symmetric relations.** No rule needs one that a plain relation cannot express.
- **Prefabs.** Spawn code sets each field. A prefab would only move that code.

## Commands

Use Node 24.2 or later (`.nvmrc`).

```sh
pnpm test                                   # unit and behaviour tests
pnpm test:heavy                             # full fights, minutes. The pre-push hook runs it
pnpm verify koota skirmish-smoke            # compare the hashes of each seed with the golden
pnpm verify:all                             # every implementation, every smoke scenario
pnpm run diff koota skirmish 120 7 9        # first differing RTS snapshot record against baseline-js
pnpm run profile skirmish grove             # count operations in baseline-js, run the liveness check
pnpm budget                                 # load budget on baseline-js, first seed
pnpm budget battle --seeds --runs 10        # every seed, 10 runs for each variant
pnpm run check:caps                         # check the links in every CAPABILITIES.md
pnpm bench baseline-js koota skirmish war   # adaptive headline runs, one child process per run
pnpm bench koota skirmish --deep            # add 2 deep-dive runs
pnpm bench koota skirmish --runs 10 --out a.json   # result file with machine info and raw samples
pnpm compare a.json b.json                  # compare two result files
pnpm compare koota iris grove --base main   # each impl at a git ref against this tree, runs interleaved
BENCH_WRAP="taskset -c 3" pnpm bench ...    # prefix each child (core pinning, priority)
pnpm bench:site                             # the board run that the project page reads (site/results.json)
pnpm site                                   # build the project page and the viewer into _site
```

The score needs `baseline-js` in the same bench, because it divides by the `baseline-js` time of matched runs. `--record` saves a run into `bench-data/` and writes a Markdown results page under `docs/`, so the commit history keeps the trend.
