import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findScenario, hashState, runPhases, type AnyGame, type Sim } from '@ecs-arena/spec'
import { bench } from '@pmndrs/labs'
import { loadSim } from './games.ts'
import { runScheduled, schedule, scheduledStep, type ScheduledTick } from './schedule.ts'

export const loadWorkload = async (impl: string, name: string) => {
  const { game, scenario } = findScenario(name)
  const path = resolve(import.meta.dirname, '../../goldens', `${name}.json`)
  const golden = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as string[]).at(-1) : undefined
  return { impl, game, scenario, createSim: await loadSim(impl, game), golden }
}

export type Workload = Awaited<ReturnType<typeof loadWorkload>>

const tick = (game: AnyGame, sim: Sim<string>, kind: 'headline' | 'deep') => () =>
  kind === 'headline' && sim.tick ? sim.tick() : runPhases(game, sim)

/** Warm up on a throwaway sim so every measured replay starts at tick zero. */
export const prepareSim = ({ createSim, game, scenario }: Workload, kind: 'headline' | 'deep') => {
  const ticks = Math.min(scenario.ticks, Math.max(50, Math.round(scenario.ticks * 0.2)))
  const warm = createSim(scenario, game.kernel)
  try {
    runScheduled(warm, { ...scenario, ticks }, { tick: tick(game, warm, kind) })
  } finally {
    warm.dispose?.()
  }
  globalThis.gc?.()
  return createSim(scenario, game.kernel)
}

export class HashMismatch extends Error {}

export const checkedHash = ({ impl, scenario, golden }: Workload, sim: Sim<string>) => {
  const hash = hashState(sim.snapshot())
  if (golden !== undefined && golden !== hash)
    throw new HashMismatch(`HASH MISMATCH ${impl} ${scenario.name}: final ${hash}, golden ${golden}`)
  return hash
}

/** One frame is a whole tick including its save or load. The scenario identifies the case across entries. */
export const headline = (workload: Workload) => {
  const { game, scenario } = workload
  const frames = schedule(scenario)
  return bench
    .frames<ScheduledTick>(scenario.name, function* () {
      const sim = prepareSim(workload, 'headline')
      try {
        const step = scheduledStep(sim, { tick: tick(game, sim, 'headline') })
        yield ({ input }) => step(input)
        return checkedHash(workload, sim)
      } finally {
        sim.dispose?.()
      }
    })
    .hz('uncapped')
    .warmup(0)
    .seed(scenario.seed)
    .frames(frames.length)
    .input((i) => frames[i])
    .metric('interval')
    .gc(false)
}
