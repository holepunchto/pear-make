import fs from 'fs'
import path from 'path'
import process from 'process'
import { createRequire } from 'module'
import { platform, arch } from 'which-runtime'
import build from 'pear-build'
import bareBuildPkg from 'bare-build/package' with { type: 'json' }

const OPTIONS = {
  'darwin-arm64': 'darwinArm64App',
  'darwin-x64': 'darwinX64App',
  'linux-arm64': 'linuxArm64App',
  'linux-x64': 'linuxX64App',
  'win32-arm64': 'win32Arm64App',
  'win32-x64': 'win32X64App',
  'android-arm64': 'androidArm64',
  'ios-arm64': 'iosArm64',
  'ios-arm64-simulator': 'iosArm64Simulator',
  'ios-x64-simulator': 'iosX64Simulator'
}

const load = createRequire(import.meta.url)

const root = path.join(import.meta.dirname, '..')
const make = path.join(root, 'out', 'make')
const target = path.join(root, 'out', 'release')
const here = `${platform}-${arch}`

const asked = process.argv.slice(2)

for (const name of asked) {
  if (OPTIONS[name] === undefined) {
    console.error(`${name} is not a host\nUsage: npm run release -- [host...]`)
    process.exit(1)
  }
}

const wanted = (host) => asked.length === 0 || asked.includes(host)

const listed = fs.existsSync(make)
  ? fs.readdirSync(make).filter((name) => name.startsWith('.') === false)
  : []

const sources = []

for (const name of listed) {
  const at = path.join(make, name)

  if (fs.statSync(at).isDirectory() === false) continue

  const host = OPTIONS[name] !== undefined ? name : here.startsWith(name + '-') ? here : null

  if (host === null || wanted(host) === false) continue

  for (const each of fs.readdirSync(at).filter((file) => file.startsWith('.') === false)) {
    sources.push({ host, app: path.join(at, each) })
  }
}

if (sources.length === 0) {
  const which = asked.length === 0 ? '' : ` for ${asked.join(', ')}`
  console.error(`Nothing built in ${make}${which}\nRun: npm run make`)
  process.exit(1)
}

const options = {}

for (const { host, app } of sources) {
  const option = OPTIONS[host]

  if (option === undefined) {
    console.error(`${app} is built for ${host}, which pear-build has no option for`)
    process.exit(1)
  }

  options[option] = [...(options[option] || []), app]
  console.log(`${host} ${path.relative(root, app)}`)
}

const release = build({
  ...options,
  target,
  package: path.join(root, 'package.json'),
  config: path.join(root, 'pear.json')
})

release.on('building', () => console.log(`Releasing into ${target}`))
release.on('mirrored', ({ from, to }) => console.log(`${from} -> ${to}`))
release.on('error', () => {})

function vendor() {
  const version = bareBuildPkg.version

  for (const host of new Set(sources.map(({ host }) => host))) {
    let from = null

    try {
      from = load(`bare-build-${host}`)
    } catch {
      console.error(
        `bare-build-${host} is not installed, so ${host} has no runtime to publish\n` +
          `A release without it cannot cross-compile for ${host}`
      )
      process.exit(1)
    }

    const dir = path.join(target, 'by-arch', host, 'vendor', 'bare-build', version)
    const to = path.join(dir, 'bare')

    fs.mkdirSync(dir, { recursive: true })
    fs.copyFileSync(from, to)
    fs.chmodSync(to, 0o644)

    console.log(`${host} ${path.relative(root, to)}`)
  }
}

try {
  await release.done()

  vendor()

  console.log('Released')
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
