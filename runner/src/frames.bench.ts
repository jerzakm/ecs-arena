import { headline, loadWorkload } from './frames.ts'

const { ECS_IMPL, ECS_SCENARIO } = process.env
if (!ECS_IMPL || !ECS_SCENARIO) throw new Error('Set the entry and scenario with ECS_IMPL=koota ECS_SCENARIO=bricks pnpm frames')

headline(await loadWorkload(ECS_IMPL, ECS_SCENARIO))
