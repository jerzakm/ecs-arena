import v8, { GCProfiler } from 'node:v8'
import { timedSteps, type Sim } from '@ecs-arena/spec'
import { checkedHash, headline, prepareSim, type Workload } from './frames.ts'
import { runScheduled } from './schedule.ts'
import type { RunResult } from './stats.ts'

/** The fixed integer loop of the clock probe: 20M steps, about 21 ms on a 3 GHz core. Its result goes to a sink so the loop is not removed. */
const PROBE_STEPS = 20_000_000
let probeSink = 0
const spin = (steps: number) => {
  let x = probeSink
  for (let i = 0; i < steps; i++) x = (Math.imul(x, 1664525) + 1013904223 + i) | 0
  probeSink = x
}

/**
 * Steps per ms of the fixed loop. A drop between two probes means the CPU clock changed during the run (thermal throttle, power state, a noisy neighbour).
 * Idea from the clock probes of pmndrs/labs (ISC), src/compare.ts `warnClockDrift`.
 */
export const probeClock = (): number => {
  spin(100_000) // tier the loop up first, or the first probe reads the interpreter
  const s = performance.now()
  spin(PROBE_STEPS)
  return PROBE_STEPS / (performance.now() - s)
}

export const runChild = async (workload: Workload, kind: 'headline' | 'deep'): Promise<RunResult> => {
  const before = probeClock()
  if (kind === 'headline') {
    const trial = await headline(workload).run(true)
    const trace = trial.runs[0].stats?.frames?.traces[0]
    if (trace?.elapsedMs === undefined) throw new Error('Missing headline frame trace')
    return { totalMs: trace.elapsedMs, tickMs: trace.workMs, clock: { before, after: probeClock() } }
  }

  const sim = prepareSim(workload, kind)
  try {
    const result = profileTicks(sim, workload)
    const clock = { before, after: probeClock() }
    checkedHash(workload, sim)
    return { ...result, clock }
  } finally {
    sim.dispose?.()
  }
}

const profileTicks = (sim: Sim<string>, { game, scenario }: Workload): RunResult => {
  const tickMs: number[] = []
  const phasesMs = Object.fromEntries([...game.timedPhases, 'save', 'load'].map((p) => [p, 0])) as Record<string, number>
  const ticks: number[][] = []
  // Not runPhases: each phase needs its own clock around it, so this loop keeps the order of timedSteps and times every step.
  const steps = timedSteps(game, sim)
  let peakHeap = 0
  let gcMs = 0
  let allocBytes = 0
  const gcp = new GCProfiler()
  const t0 = performance.now()
  runScheduled(sim, scenario, {
    timed: (kind, run) => {
      const s = performance.now()
      run()
      const d = performance.now() - s
      phasesMs[kind] += d
      tickMs[tickMs.length - 1] += d
    },
    tick: () => {
      gcp.start()
      const before = v8.getHeapStatistics().used_heap_size
      const row: number[] = []
      const ts = performance.now()
      for (const { key, run } of steps) {
        const s = performance.now()
        run()
        const d = performance.now() - s
        phasesMs[key] += d
        row.push(d)
      }
      const tick = performance.now() - ts
      const after = v8.getHeapStatistics().used_heap_size
      // GCs run on this thread inside the tick. Allocation = heap growth + bytes the GCs freed.
      let gc = 0
      let freed = 0
      for (const e of gcp.stop().statistics) {
        gc += e.cost / 1000
        freed += e.beforeGC.heapStatistics.usedHeapSize - e.afterGC.heapStatistics.usedHeapSize
      }
      const alloc = Math.max(0, after - before + freed)
      row.push(tick, gc, alloc, after)
      ticks.push(row)
      tickMs.push(tick)
      gcMs += gc
      allocBytes += alloc
      peakHeap = Math.max(peakHeap, after)
    },
  })
  return { totalMs: performance.now() - t0, tickMs, deep: { phasesMs, peakHeap, gcMs, allocBytes, ticks } }
}
