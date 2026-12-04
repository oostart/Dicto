const path = require('node:path')
const { spawnSync } = require('node:child_process')
const electronPath = require('electron')

const result = spawnSync(
  electronPath,
  [path.join(__dirname, '..', 'node_modules', 'vitest', 'vitest.mjs'), 'run', ...process.argv.slice(2)],
  {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'inherit',
  },
)

if (result.error) throw result.error
process.exit(result.status ?? 1)
