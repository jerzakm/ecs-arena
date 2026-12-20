import { describe, expect, it } from 'vitest'
import { runChild } from './child.ts'
import { HashMismatch, loadWorkload } from './frames.ts'

describe('headline frame timing', () => {
  it('reports one sample per executed tick, including both replays and excluding warmup', async () => {
    const workload = await loadWorkload('baseline-js', 'skirmish-smoke')
    const run = await runChild(workload, 'headline')
    expect(run.tickMs).toHaveLength(400 + 2 * 24)
    expect(run.totalMs).toBeGreaterThan(0)
    expect(run.totalMs).toBeGreaterThanOrEqual(run.tickMs.reduce((sum, ms) => sum + ms, 0))
  })

  it('rejects a timed replay that misses the final golden', async () => {
    const workload = await loadWorkload('vanilla', 'bricks-smoke')
    await expect(runChild({ ...workload, golden: 'wrong' }, 'headline')).rejects.toThrow(HashMismatch)
  })
})
