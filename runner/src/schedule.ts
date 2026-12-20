import { SAVE_INTERVAL, type BaseScenario, type Sim } from '@ecs-arena/spec'

export interface Hooks {
  /** Runs tick `t`. */
  tick(t: number): void
  /** Runs after tick `t` and before the save or load of that tick (hashing goes here). */
  after?(t: number): void
  /** Wraps each save and load so a caller can time them. */
  timed?(kind: 'save' | 'load', run: () => void): void
}

export interface ScheduledTick {
  tick: number
  action?: 'save' | 'load'
}

/** SPEC §10. A load rewinds game time, so replayed ticks get their own frames. */
export const schedule = ({ ticks, loadEvery }: BaseScenario): ScheduledTick[] => {
  const frames: ScheduledTick[] = []
  let savedAt = -1
  let loadedAt = -1
  for (let tick = 0; tick < ticks; tick++) {
    if ((tick + 1) % loadEvery === 0 && tick > loadedAt) {
      if (savedAt < 0) throw new Error('Cannot load before the first save')
      frames.push({ tick, action: 'load' })
      loadedAt = tick
      tick = savedAt
    } else if (tick > 0 && tick % SAVE_INTERVAL === 0) {
      frames.push({ tick, action: 'save' })
      savedAt = tick
    } else {
      frames.push({ tick })
    }
  }
  return frames
}

export const scheduledStep = (sim: Sim<string>, hooks: Hooks) => {
  const timed = hooks.timed ?? ((_, run) => run())
  let saved: unknown
  const save = () => {
    saved = sim.save()
  }
  const load = () => sim.load(saved)
  return ({ tick, action }: ScheduledTick) => {
    hooks.tick(tick)
    hooks.after?.(tick)
    if (action) timed(action, action === 'save' ? save : load)
  }
}

export const runScheduled = (sim: Sim<string>, scenario: BaseScenario, hooks: Hooks): void => {
  const step = scheduledStep(sim, hooks)
  for (const frame of schedule(scenario)) step(frame)
}
