import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { findPackageJSON } from 'node:module'
import { pathToFileURL } from 'node:url'
import { runChild } from './child.ts'
import { HashMismatch, loadWorkload } from './frames.ts'
import { implEntry } from './games.ts'

const ROOT = resolve(import.meta.dirname, '../..')
const [impl, name, kind] = process.argv.slice(2)
if (kind !== 'headline' && kind !== 'deep') throw new Error(`run kind must be headline or deep, got "${kind}"`)
const workload = await loadWorkload(impl, name)
const entry = pathToFileURL(implEntry(impl, workload.game)).href

// Print which koota build the run uses, so a variant run is easy to confirm.
const pkg = resolve(ROOT, 'impls', impl, 'package.json') // a small game has entry files, not impl packages
const usesKoota = existsSync(pkg) && 'koota' in (JSON.parse(readFileSync(pkg, 'utf8')).dependencies ?? {})
if (usesKoota)
  console.log(`koota -> ${process.env.ECS_ALIAS?.includes('"koota"') ? import.meta.resolve('koota') : findPackageJSON('koota', entry)}`)

try {
  const result = await runChild(workload, kind)
  process.send!(result, () => process.exit(0))
} catch (error) {
  if (!(error instanceof HashMismatch)) throw error
  console.error(error.message)
  process.exit(3)
}
