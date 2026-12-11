const { spawnSync } = require('child_process')
const { runtime, bin } = require('./self.json')

const run = spawnSync(runtime, [bin, '--json'], { stdio: 'inherit' })

process.exit(run.status === null ? 1 : run.status)
