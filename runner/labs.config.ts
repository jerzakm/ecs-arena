import { defineConfig } from '@pmndrs/labs'

export default defineConfig({
  benchDir: 'src',
  resultsDir: '../results/labs',
  nodeFlags: ['--import', 'tsx', '--expose-gc', '--allow-natives-syntax'],
})
