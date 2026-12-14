import path from 'path'
import process from 'process'
import { platform, arch } from 'which-runtime'
import plink from 'pear-link'
import build from 'bare-build'
import Repo from 'pear-repo'
import pkg from '../package.json' with { type: 'json' }

const root = path.join(import.meta.dirname, '..')
const here = `${platform}-${arch}`
const upgrade = pkg.upgrade || {}
const channel = process.env.CHANNEL || 'production'

const given = process.argv.slice(2)
const asked = given.length > 0 ? given : process.env.HOST ? [process.env.HOST] : []

for (const name of asked) {
  if (Repo.HOSTS[name] === undefined) {
    console.error(`${name} is not a host\nUsage: npm run make -- [host...]`)
    process.exit(1)
  }
}

function keyed(link) {
  try {
    return plink.parse(link).drive.key !== null
  } catch {
    return false
  }
}

if (upgrade[channel] === undefined && keyed(channel) === false) {
  const known = Object.keys(upgrade).join(', ')

  console.error(`CHANNEL=${channel} is not ${known}, and not a pear:// key link`)
  process.exit(1)
}

const wanted = asked.length === 0 ? [here] : asked

function transform(bundle) {
  bundle.write('/channel.js', `module.exports = ${JSON.stringify(channel)}\n`)

  return bundle
}

for (const host of wanted) {
  const defer = []

  for (const name of Object.keys(Repo.HOSTS)) {
    if (name !== host) defer.push(`bare-build-${name}`)
  }

  console.log(`pear-make ${host} ${channel}`)

  const building = build(path.join(root, 'bin.mjs'), {
    format: 'executable',
    name: 'pear-make',
    base: root,
    out: path.join(root, 'out', 'make'),
    hosts: asked.length === 0 ? undefined : [host],
    defer,
    transforms: [transform]
  })

  for await (const { type, path: at } of building) {
    if (type === 'executable') console.log(`  ${at}`)
  }
}
