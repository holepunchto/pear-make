#!/usr/bin/env node
import { persistent } from 'bare-storage'
import byteSize from 'tiny-byte-size'
import fs from 'fs'
import path from 'path'
import os from 'os'
import process from 'process'
import pkg from './package.json' with { type: 'json' }
import Repo from 'pear-repo'
import updaterLib from './lib/updater.js'
import Configuration from './lib/configuration.js'
import constants from './lib/constants.js'

const { spawnUpdater, runUpdater } = updaterLib
const { isLink, isPear, terminal, prompt } = Repo
const { LOG, LOG_MAX, UPDATE_WINDOW, NAME } = constants

const STDOUT = 1
const STDERR = 2

const ORDER = ['Retrieval', 'Compilation', 'Installation']

const SECTIONS = {
  cloning: 'Retrieval',
  tool: 'Retrieval',
  unresolved: 'Retrieval',
  surveyed: 'Retrieval',
  peered: 'Retrieval',
  blocked: 'Retrieval',
  compiling: 'Compilation',
  build: 'Compilation',
  releasing: 'Compilation',
  installing: 'Installation',
  app: 'Installation',
  path: 'Installation'
}

const STEPS = {
  gip: 'Retrieval',
  resolve: 'Retrieval',
  dependencies: 'Retrieval',
  make: 'Compilation',
  release: 'Compilation',
  install: 'Installation'
}

function sectioned(tag, data) {
  if (tag === 'script' || tag === 'preparing') return STEPS[data.step] || null

  return SECTIONS[tag] || null
}

const executable = path.basename(process.execPath, path.extname(process.execPath))
const isDev = executable === 'bare' || executable === 'node'
const script = isDev ? process.argv[1] : null

const quoted = (arg) => (/\s/.test(arg) ? `"${arg}"` : arg)

const invocation = isDev
  ? `${quoted(process.execPath)} ${quoted(script)}`
  : quoted(process.execPath)

function pretty(command) {
  if (command.startsWith(invocation) === false) return command

  const rest = command.slice(invocation.length).trim()
  const args = rest === 'make' || rest.startsWith('make ') ? rest.slice('make'.length).trim() : rest

  return args === '' ? 'pear make' : `pear make ${args}`
}

function refuse(bailed) {
  const what = bailed.flag ? '--' + bailed.flag.name : bailed.arg ? bailed.arg.value : ''
  const reason = bailed.reason.charAt(0) + bailed.reason.slice(1).toLowerCase().replace(/_/g, ' ')

  console.error(`${reason}: ${what}`.trim() + `\nRun ${NAME} --help for usage.`)
  process.exitCode = 1
}

export default async function run() {
  const cli = Configuration.cli(refuse)
  const given = process.argv.slice(isDev ? 2 : 1)
  const at = given.indexOf('--')
  const input = at === -1 ? given : given.slice(0, at)
  const passed = at === -1 ? [] : given.slice(at + 1)

  const { command, argv, mode } = Configuration.route(input, cli)
  const cmd = command.parse(argv, { run: false })

  if (cmd === null) return

  const flags = cmd.flags

  const storage = flags.storage || (isDev ? null : path.join(persistent(), NAME))
  const dir = storage || path.join(os.tmpdir(), 'pear', NAME)
  const wait = Number(flags.updateWindow) || UPDATE_WINDOW

  const updates = flags.updates !== false && isDev === false

  if (flags.version) {
    console.log(`v${pkg.version}`)
    startUpdater(dir, wait, updates)
    process.exit()
  }

  if (flags.updater) {
    await updater(dir, wait)
    return
  }

  startUpdater(dir, wait, updates)

  const emit = reporter({ json: flags.json })
  const notice = flags.json ? emit : reporter({ fd: STDERR })

  const inherit = flags.json !== true
  const consented = flags.yes === true || process.env.PEAR_MAKE_CONFIRM === '0'
  const confirm = consented === false && inherit
  const target = flags.target
  const source = cmd.args.source || '.'
  const named = cmd.rest || []
  const stray = named.find((name) => name.startsWith('-'))

  if (stray) {
    console.error(`Flags come first: ${stray} was read as a path\nRun ${NAME} --help for usage.`)
    process.exitCode = 1
    return
  }

  const paths = named
  const hosts = flags.host || []

  const cloned = isLink(source)
  const published = cloned === false && isPear(source)
  const remote = cloned || published

  if (remote && mode !== 'install') {
    console.error(
      `${source} is ${cloned ? 'a repository' : 'an app'} to install:\n` +
        `  ${NAME} install ${source}`
    )
    process.exitCode = 1
    return
  }

  let configuration = null
  let repo = null

  try {
    const gipping = cloned
      ? Configuration.gip({
          source,
          consented,
          json: flags.json,
          interactive: terminal()
        })
      : null

    configuration = remote
      ? null
      : new Configuration(source, { config: flags.config, storage: dir })

    const running = mode === 'deps' ? 'resolve' : mode

    repo = new Repo(
      remote
        ? Configuration.cloning({ confirm, inherit, invocation, passed })
        : configuration.repo({ confirm, inherit, invocation, passed, running, unmet: flags.unmet })
    )

    if (mode === 'resolve') configuration.builder({ push: emit })

    if (gipping !== null) {
      await gipping({ repo, run: (stream) => render(stream, notice) })
    }

    const failed = await step()

    if (failed !== null && failed !== undefined) process.exitCode = 1
  } catch (err) {
    if (flags.json) emit('error', { message: err.message, code: err.code ?? null })
    else console.error(err.message)
    process.exitCode = 1
  } finally {
    if (repo !== null) await repo.close()
  }

  async function step() {
    if (mode === 'resolve') return render(repo.resolve({ unmet: flags.unmet }), emit)

    if (mode === 'deps') {
      if (flags.resolved !== true) return render(repo.resolve(), emit)

      emit('peered', { total: null })

      return render(repo.resolve({ met: flags.with || 'npm install' }), emit)
    }

    if (mode === 'release') {
      return render(repo.release({ paths, hosts, to: flags.to ?? null }), emit)
    }

    const options = Configuration.overrides(passed)

    if (mode === 'install') {
      return render(repo.install(source, { hosts, target, options, to: flags.to || null }), emit)
    }

    if (configuration.installed === false) {
      const unresolved = await render(repo.resolve(), emit)

      if (unresolved !== null && unresolved !== undefined) return unresolved
    }

    return render(repo.make(source, { hosts, target, options }), emit)
  }
}

function startUpdater(dir, wait, updates) {
  if (updates === false) return

  try {
    spawnUpdater(dir, process.execPath, isDev ? script : null, wait)
  } catch (err) {
    console.error('could not start updater:', err.message)
  }
}

async function updater(dir, wait) {
  try {
    fs.mkdirSync(dir, { recursive: true })

    const { default: FileLog } = await import('bare-file-logger')
    const { default: Console } = await import('bare-console')

    const output = new FileLog(path.join(dir, LOG), { maxSize: LOG_MAX })
    const log = { log: new Console(output), close: () => output.close() }

    const instance = await runUpdater(pkg, dir, wait, isDev, log)
    if (instance) instance.on('error', () => (process.exitCode = 1))
  } catch {
    process.exitCode = 1
  }
}

const lines = {
  tool: ({ tool, version, from }) => `${tool} ${version} (${from})`,
  peered: ({ total }) =>
    total === null
      ? 'every dependency is peer-to-peer, pear-repo has the tree'
      : `${total} dependencies, all peer-to-peer, pear-repo has the tree`,
  unresolved: ({ tool, source, message }) =>
    `  could not ask ${source} what ${tool} it has: ${message.split('\n')[0]}`,
  surveyed: ({ pear, total }) =>
    total === 0
      ? 'no dependencies'
      : `${pear} of ${total} dependencies are pear links` +
        (pear === total ? '' : ', the rest resolves off the swarm'),
  blocked: ({ message }) => '  ' + message.split('\n')[0],
  approve: () => null,
  script: ({ command, asked }) => {
    if (asked) return null

    const line = pretty(command)

    return line.startsWith('pear make deps') ? null : `\n> ${line}`
  },
  preparing: ({ command, asked }) => (asked ? null : `\n> ${pretty(command)}`),
  resolved: ({ verlink }) => `version ${verlink}`,
  selected: ({ ref, id }) => `ref ${ref} (${id})`,
  unpinned: ({ link }) =>
    `${link} is unversioned: this build follows whatever the network serves now`,
  cloning: ({ link, ref }) => `\n> git clone ${link}${ref ? `\n  at ${ref}` : ''}`,
  vendoring: ({ host, version }) => `fetching the ${host} runtime (bare-build ${version})`,
  vendored: ({ bytes }) => `  ${byteSize(bytes)}`,
  stats: ({ download, peers }) => {
    const dl =
      download.bytes + download.speed === 0
        ? ''
        : ` [ ${byteSize(download.bytes)} - ${byteSize(download.speed)}/s ] `
    return `[ Peers: ${peers} ]${dl}`
  },
  compiling: () => null,
  build: ({ name, host }) => `${name} ${host}`,
  built: ({ path }) => `  ${path}`,
  renamed: ({ from, to }) => `  renamed ${from} to ${to}`,
  dropped: ({ key, reason }) => `  ${key} dropped (${reason})`,
  overridden: ({ key }) => `  ${key} overridden on the command line`,
  releasing: ({ target, apps }) =>
    `mirroring ${apps.length} app${apps.length === 1 ? '' : 's'} into ${target}`,
  mirrored: ({ to }) => `  ${to}`,
  released: ({ target }) => `deployment folder: ${target}`,
  installing: ({ target }) => `Installing... ${target}`,
  app: ({ app, version, dest }) => `App: ${app}\nVersion: ${version}\nTarget: ${dest}`,
  path: ({ dir }) => `Added to User PATH: ${dir}\n  Restart shell for change to take effect.`,
  installed: () => 'Installed',
  output: ({ chunk }) => chunk.replace(/\n$/, ''),
  error: ({ message }) => message
}

function reporter(opts = {}) {
  const { json = false, write = null, fail = console.error, fd = STDOUT } = opts

  const seen = new Set()

  let width = 0
  let section = STEPS[process.env.PEAR_REPO_STEP] || null

  return function (tag, data = {}) {
    if (json) return (write || console.log)(JSON.stringify({ cmd: 'make', tag, data }))
    if (!lines[tag]) return

    let line = lines[tag](data)

    if (line === null) return
    if (tag === 'error') return fail(line)

    const into = sectioned(tag, data)

    if (into !== null && ORDER.indexOf(into) > ORDER.indexOf(section)) {
      section = into

      if (write === null) {
        fs.writeSync(fd, `\n:= ${section}\n\n`)
        if (line.startsWith('\n')) line = line.slice(1)
      }
    }

    if (tag === 'tool') {
      if (seen.has(line)) return

      seen.add(line)
    }

    if (write !== null) return write(line)

    if (tag === 'stats') {
      const pad = width > line.length ? ' '.repeat(width - line.length) : ''

      fs.writeSync(fd, '\r' + line + pad)
      width = line.length

      return
    }

    fs.writeSync(fd, (width > 0 ? '\r' + ' '.repeat(width) + '\r' : '') + line + '\n')
    width = 0
  }
}

async function render(stream, emit) {
  let failed = null

  for await (const { tag, data } of stream) {
    if (tag === 'error') failed = data

    emit(tag, data)

    if (tag === 'approve') data.answer(consent(data))
  }

  return failed
}

function consent({ command, cwd }) {
  if (terminal() === false) return true

  const where = cwd ? `\n  in ${cwd}` : ''
  const said = prompt(`\n> ${pretty(command)}${where}\nConfirm`, null, STDERR)

  if (said !== null) return said

  console.error('\nno answer readable, use -y')

  return false
}

await run()
