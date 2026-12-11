const fs = require('fs')
const path = require('path')
const process = require('process')
const { command, rest, sloppy, bail } = require('paparam')
const { isWindows } = require('which-runtime')
const Repo = require('pear-repo')
const lookup = require('bare-which')
const bareBuild = require('bare-build')
const bareBuildPkg = require('bare-build/package')
const Vendor = require('./vendor.js')
const errors = require('./errors.js')
const constants = require('./constants.js')
const manifest = require('../package.json')

const { current, assertHost, prompt } = Repo

const {
  ERR_DECLINED,
  ERR_INVALID_CONFIG,
  ERR_INVALID_INPUT,
  ERR_INVALID_PROJECT_DIR,
  ERR_NO_RUNTIME,
  ERR_NOT_FOUND,
  ERR_OPERATION_FAILED,
  ERR_UNSATISFIED
} = errors

const {
  FORMATS,
  GIP_LINK,
  GIP_REMOTE_HELPER,
  LABEL,
  NAME,
  OUT,
  PLATFORMS,
  OWN,
  TOOLCHAIN,
  UNMET,
  UPGRADE
} = constants

const MISSING = Symbol('missing')

const STDERR = 2

const PEAR = isWindows ? '*' : '🍐'

const GIP_OFFER = [
  '',
  `${PEAR} - pear make install git+pear://... needs gip`,
  '',
  'gip adds git+pear:// link support to both pear & git',
  '',
  'Installing executables:',
  '',
  '- gip - create, manage, seed git+pear:// repo remotes',
  '- git+pear - git=git+pear in .npmrc to enable npm i git+file://pear/...',
  '- git-remote-git+pear - git helper enables git clone git+pear:// & beyond',
  '',
  `> pear install ${GIP_LINK}`,
  'Confirm'
].join('\n')

/*
 * pear.json#make structure & defaults. Every key is optional.
 *
 * {
 *   "make": {
 *     "out": "out",                           output root
 *     "hosts": ["darwin-arm64", "win32-x64"], supported hosts. absent refuses none
 *     "defaultTarget": ["production"],        what a bare `pear make` picks
 *
 *     "toolchain": {                          tool -> <scheme>:<locator>#semver:<range>
 *       "npm": "npm:#semver:>=10",            scheme is host:, npm:, pear:// or git+pear://
 *       "pear": "pear://<key>#semver:^3.7.0"  a bare range is host: for npm, pear, node,
 *     },                                      git and npm: for anything else
 *
 *     "lifecycle": {                     spawn this, false to skip, absent to do it here.
 *       "resolve": "./resolve.sh",       A spawn that comes back here for the same step runs it
 *       "make": "npm run make",          rather than spawning again, so a step may be a command
 *       "release": "npm run release",    that is this command. No toolchain step: resolve asserts
 *       "resolveUnmet": "npm install",   it. resolveUnmet installs a tree that is not all pear,
 *       "resolveMet": false              and is false beside a declared resolve, which owns it
 *     },
 *
 *     "release": {
 *       "to": "out/release"                     deployment folder
 *     },
 *
 *     "builds": [                               each object is a bare-build options
 *       {                                       object, nothing else
 *         "name": "my-app",                     defaults to productName or name
 *         "entry": "index.js",                  bare-build entry. defaults to main
 *         "hosts": ["darwin-arm64"],            narrows this build to these hosts
 *         "format": "executable",               app, package or executable
 *         "darwin": { "sign": true }            any other key is a bare-build option
 *       }
 *     ]
 *   }
 * }
 */

const isFlag = (key) => key.startsWith('flag ')
const isCommand = (key) => key.startsWith('command ')
const only = (def, keep) => Object.fromEntries(Object.entries(def).filter(([key]) => keep(key)))

function flagsOf(def) {
  const flags = only(def, isFlag)
  for (const sub of Object.values(only(def, isCommand))) Object.assign(flags, flagsOf(sub))
  return flags
}

function environ() {
  return { ...process.env }
}

function readJSON(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    throw ERR_INVALID_CONFIG(`Could not read ${file}: ${err.message}`, { file })
  }
}

function findRoot(from) {
  let dir = path.resolve(from)

  while (true) {
    if (fs.existsSync(path.join(dir, 'pear.json'))) return dir
    if (fs.existsSync(path.join(dir, 'package.json'))) return dir
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

function mapped(value) {
  return value !== null && typeof value === 'object' && Array.isArray(value) === false
}

function globbed(glob, host) {
  if (glob === 'default' || glob === '*') return true
  if (PLATFORMS.has(glob)) return host.startsWith(glob + '-')
  const pattern = '^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
  return new RegExp(pattern).test(host)
}

function pick(map, host) {
  for (const key of Object.keys(map)) {
    if (key !== 'default' && globbed(key, host)) return map[key]
  }
  return 'default' in map ? map.default : undefined
}

function expand(value, env) {
  if (typeof value !== 'string') return value

  let missing = false

  const out = value.replace(
    /\$(?:\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|([A-Za-z_][A-Za-z0-9_]*))/g,
    (_, braced, fallback, bare) => {
      const name = braced || bare
      const found = env[name]
      if (found !== undefined && found !== '') return found
      if (fallback !== undefined) return fallback
      missing = true
      return ''
    }
  )

  return missing ? MISSING : out
}

function declared(line) {
  if (line === false) return false
  if (typeof line !== 'string' || line.trim() === '') return null

  return line.trim()
}

function unmet(declaration, resolve) {
  if (declaration === false) return false
  if (typeof declaration === 'string' && declaration.trim() !== '') return declaration.trim()

  return resolve === null ? UNMET : false
}

function camel(name) {
  return name.replace(/-([a-z0-9])/gi, (_, char) => char.toUpperCase())
}

function quoted(arg) {
  return /\s/.test(arg) ? `"${arg}"` : arg
}

function line(invocation, name, step, opts = {}) {
  const { config = null, passed = [] } = opts
  const args = [name]

  const here = current()
  const hosts = (step.hosts || []).filter((host) => host !== here)
  const targets = step.target || []

  for (const host of hosts) args.push('--host', host)
  for (const only of targets) args.push('--target', only)
  if (config !== null) args.push('--config', quoted(config))
  if (step.confirm === false) args.push('-y')
  if (passed.length > 0) args.push('--', ...passed.map(quoted))

  return [invocation, ...args].join(' ')
}

function spawning(invocation, name, opts = {}) {
  return (step) => step.shell(line(invocation, name, step, opts), name)
}

function releasing(invocation, opts = {}) {
  return async (step) => {
    await step.shell(line(invocation, 'release', step, opts), 'release')

    return { target: new Configuration(step.dir).releaseDir }
  }
}

function noop() {}

function reentry(root, running) {
  if (running === null || running === undefined) return null

  return Repo.reentered(running, root) ? running : null
}

class Configuration {
  static LABEL = LABEL

  static TOOLCHAIN = TOOLCHAIN

  static UNMET = UNMET

  static NAME = NAME

  static cli(onbail = null) {
    const def = manifest.command
    const shared = only(def, isFlag)

    const commands = new Map(
      Object.entries(only(def, isCommand)).map(([key, sub]) => {
        const name = key.slice('command '.length)
        const declared = command(name, { ...sub, ...shared })
        return [name, sub.hidden === true ? declared.hide() : declared]
      })
    )

    const root = command(
      NAME,
      only(def, (key) => isCommand(key) === false),
      ...(onbail === null ? [] : [bail(onbail)]),
      ...commands.values()
    )

    commands.set('make', root)

    return { root, commands }
  }

  static route(input, cli = Configuration.cli()) {
    const scan = command(
      NAME,
      sloppy({ flags: true, args: true }),
      rest('[...rest]'),
      flagsOf(manifest.command)
    )

    scan.parse(input, { run: false, silent: true, bails: false })

    const first = (scan.rest || [])[0]
    const at = scan.indices.rest
    const found = cli.commands.has(first)
    const run = found ? cli.commands.get(first) : cli.commands.get('make')

    return {
      command: run,
      argv: found ? [...input.slice(0, at), ...input.slice(at + 1)] : input,
      mode: run === cli.root ? 'make' : run.name
    }
  }

  static overrides(argv = []) {
    const options = {}

    for (let i = 0; i < argv.length; i++) {
      const token = argv[i]

      if (token.startsWith('--') === false) {
        throw ERR_INVALID_INPUT(
          `${token} is not a bare-build option: those come as --flags, after --`,
          { token }
        )
      }

      const equals = token.indexOf('=')
      const inverse = token.startsWith('--no-')
      const dashed = token.slice(inverse ? 5 : 2, equals === -1 ? token.length : equals)
      const [head, ...rest] = dashed.split('-')
      const platform = PLATFORMS.has(head) && rest.length > 0 ? head : null
      const name = camel(platform === null ? dashed : rest.join('-'))

      if (platform === null && OWN.has(name)) {
        throw ERR_INVALID_INPUT(`--${name} comes from ${LABEL}.builds, not from after --`, {
          name
        })
      }

      let value = true

      if (equals !== -1) value = token.slice(equals + 1)
      else if (inverse) value = false
      else if (i + 1 < argv.length && argv[i + 1].startsWith('-') === false) value = argv[++i]

      if (platform === null) {
        options[name] = name in options ? [].concat(options[name], value) : value
        continue
      }

      const group = options[platform] || {}

      group[name] = name in group ? [].concat(group[name], value) : value
      options[platform] = group
    }

    return options
  }

  static cloning(opts = {}) {
    const { confirm = true, inherit = false, invocation, passed = [] } = opts

    return {
      label: Configuration.LABEL,
      confirm,
      inherit,
      invocation,
      lifecycle: {
        resolve: spawning(invocation, 'resolve'),
        make: spawning(invocation, 'make', { passed }),
        release: releasing(invocation)
      }
    }
  }

  static gip(opts = {}) {
    const { source, consented = false, json = false, interactive = false } = opts

    if (lookup.sync(GIP_REMOTE_HELPER, { nothrow: true }) !== null) return null

    const offered = consented === false && json === false && interactive === true

    if (offered && prompt(GIP_OFFER, null, STDERR) !== true) {
      throw ERR_DECLINED(errors.gipDeclined(source), { source })
    }

    if (lookup.sync('pear', { nothrow: true }) === null) {
      throw ERR_NOT_FOUND(errors.gipUnreachable(), { tool: 'pear' })
    }

    return async ({ repo, run }) => {
      await run(repo.step(`pear install ${GIP_LINK}`, 'gip', { asked: offered ? true : null }))

      if (lookup.sync(GIP_REMOTE_HELPER, { nothrow: true }) === null) {
        throw ERR_NOT_FOUND(errors.gipPending(), { tool: GIP_REMOTE_HELPER })
      }
    }
  }

  static unbuildable(err, host) {
    if (err.code !== 'MODULE_NOT_FOUND' || err.message.includes(`bare-build-${host}`) === false) {
      return err
    }

    return ERR_NO_RUNTIME(errors.unbuildable(host), { host })
  }

  static resolve(value, host, env) {
    return expand(mapped(value) ? pick(value, host) : value, env)
  }

  static options(build, host, opts = {}) {
    const { env = {} } = opts
    const options = {}
    const dropped = []

    for (const key of Object.keys(build)) {
      if (OWN.has(key)) continue

      if (PLATFORMS.has(key)) {
        const group = Configuration.options(build[key], host, opts)

        if (group.dropped.length > 0) {
          dropped.push({ key, reason: group.dropped.map((entry) => entry.key).join(', ') })
          continue
        }

        options[key] = group.options
        continue
      }

      const value = Configuration.resolve(build[key], host, env)

      if (value === MISSING) {
        dropped.push({ key, reason: 'unset variable' })
        continue
      }

      if (value === false || value === null || value === undefined) continue

      if (Array.isArray(value)) {
        const items = []

        for (const item of value) {
          const resolved = expand(item, env)
          if (resolved === MISSING) continue
          items.push(resolved)
        }

        options[key] = items
        continue
      }

      options[key] = value
    }

    return { options, dropped }
  }

  root
  file
  configured
  label = Configuration.LABEL
  pkg
  pear
  make
  lifecycle
  flags
  out
  makeDir
  releaseDir
  hosts
  builds
  defaultTarget
  toolchain

  constructor(from = '.', opts = {}) {
    const root = findRoot(from)

    if (root === null) {
      throw ERR_INVALID_PROJECT_DIR(
        `No pear.json or package.json found in ${path.resolve(from)} or any parent directory.`,
        { from }
      )
    }

    const given = opts.config ? path.resolve(opts.config) : null

    this.storage = opts.storage || null
    this.root = root
    this.file = given || path.join(root, 'pear.json')
    this.configured = given !== null || fs.existsSync(this.file)

    this.pear = this.configured ? readJSON(this.file) : {}

    if (given !== null && (this.pear.make === null || typeof this.pear.make !== 'object')) {
      throw ERR_INVALID_CONFIG(
        `${this.file} has no "make": a config read with --config must be { "make": { ... } }`,
        { file: this.file }
      )
    }

    const pkgPath = path.join(root, 'package.json')

    this.pkg = fs.existsSync(pkgPath) ? readJSON(pkgPath) : {}
    this.make = this.pear.make && typeof this.pear.make === 'object' ? this.pear.make : {}

    const { make } = this
    const release = make.release || {}
    const lifecycle = make.lifecycle || {}

    const builds = make.builds !== undefined && make.builds !== null

    if (builds) {
      if (Array.isArray(make.builds) === false) {
        throw ERR_INVALID_CONFIG(
          `${this.file}#make.builds is an array of bare-build options objects`,
          { file: this.file }
        )
      }

      if (make.builds.length === 0) {
        throw ERR_INVALID_CONFIG(`${this.file}#make.builds declares no builds`, {
          file: this.file
        })
      }
    }

    const steps = {
      resolve: declared(lifecycle.resolve),
      make: declared(lifecycle.make),
      release: declared(lifecycle.release)
    }

    this.out = path.resolve(root, make.out || OUT)
    this.makeDir = path.join(this.out, 'make')
    this.releaseDir = path.resolve(root, release.to || path.join(this.out, 'release'))

    const wanted = make.defaultTarget

    if (wanted !== undefined && wanted !== null) {
      const names = typeof wanted === 'string' ? [wanted] : wanted
      const strings = Array.isArray(names) && names.every((name) => typeof name === 'string')

      if (strings === false) {
        throw ERR_INVALID_CONFIG(
          `${this.file}#make.defaultTarget is a build name, or an array of them`,
          { file: this.file }
        )
      }

      this.defaultTarget = names
    } else {
      this.defaultTarget = null
    }
    this.toolchain = { ...Configuration.TOOLCHAIN, ...(make.toolchain || {}) }

    this.hosts =
      Array.isArray(make.hosts) && make.hosts.length > 0 ? make.hosts.map(assertHost) : null

    this.lifecycle = {
      resolve: steps.resolve,
      resolveUnmet: unmet(lifecycle.resolveUnmet, steps.resolve),
      make: steps.make,
      release: steps.release
    }

    this.declarations = builds ? make.builds : null
    this.builds =
      this.lifecycle.make === null ? (builds ? this._builds(make.builds) : this._derived()) : null
  }

  _builds(declarations) {
    const builds = []
    const seen = new Set()

    for (let i = 0; i < declarations.length; i++) {
      const at = `${this.file}#make.builds[${i}]`
      const declaration = declarations[i]

      if (declaration === null || typeof declaration !== 'object' || Array.isArray(declaration)) {
        throw ERR_INVALID_CONFIG(`${at} is an object of bare-build options`, { at })
      }

      const build = this._build(declaration, at)

      if (seen.has(build.name)) {
        throw ERR_INVALID_CONFIG(`${this.file}#make.builds has two builds named "${build.name}"`, {
          name: build.name
        })
      }

      seen.add(build.name)
      builds.push(build)
    }

    return builds
  }

  _derived() {
    const { bin, main } = this.pkg
    const name = this.pkg.productName || this.pkg.name
    const builds = []

    const format = 'executable'

    if (typeof bin === 'string' && name) builds.push(this._build({ name, entry: bin, format }))
    else if (bin !== null && typeof bin === 'object') {
      for (const key of Object.keys(bin)) {
        builds.push(this._build({ name: key, entry: bin[key], format }))
      }
    }

    const taken = builds.some((build) => build.name === name)

    if (name && taken === false && (main || builds.length === 0)) {
      builds.push(this._build(main ? { name, entry: main, format } : { name, format }))
    }

    if (builds.length === 0) {
      throw ERR_INVALID_CONFIG(
        `Nothing to build: ${this.file} declares no builds and package.json has no "bin",\n` +
          '"main" or "name" to derive one from. Declare make.builds, or a make.lifecycle.make.',
        { file: this.file }
      )
    }

    return builds
  }

  _build(declared, at = `${this.file}#make.builds`) {
    const build = { ...declared }

    if (!build.name) build.name = this.pkg.productName || this.pkg.name

    if (typeof build.name !== 'string' || build.name === '') {
      throw ERR_INVALID_CONFIG(
        `${at} has no "name", and package.json has no "productName" or "name" to take one from`,
        { at }
      )
    }

    if (!build.entry) build.entry = this.pkg.main || 'index.js'
    if (build.hosts) build.hosts.map(assertHost)

    return build
  }

  repo(opts = {}) {
    const {
      confirm = true,
      inherit = false,
      running = null,
      invocation = null,
      passed = [],
      unmet: asked = undefined
    } = opts

    const { lifecycle, make } = this

    const toolchain = { ...this.toolchain }
    delete toolchain['bare-build']

    const config = this.file === path.join(this.root, 'pear.json') ? null : this.file

    const here = running === 'make' ? ['make', 'resolve'] : [running]
    const stepped = reentry(this.root, running)
    const owned = (name) => (name === 'make' ? (opts) => this.build(opts) : null)

    const step = (name) => {
      if (stepped !== null) return name === stepped ? owned(name) : false
      if (lifecycle[name] !== null) return lifecycle[name]
      if (here.includes(name) === false) {
        return spawning(invocation, name, {
          config,
          passed: name === 'make' ? passed : []
        })
      }
      return owned(name)
    }

    const unmet = asked === undefined ? lifecycle.resolveUnmet : asked
    const met =
      unmet === false || invocation === null
        ? unmet
        : `${invocation} deps --resolved --with ${quoted(unmet)}`

    return {
      root: this.root,
      label: Configuration.LABEL,
      confirm,
      inherit,
      invocation,
      toolchain,
      hosts: this.hosts,
      out: make.out || OUT,
      release: {
        to: (make.release || {}).to || null,
        config: this.configured ? this.file : false
      },
      lifecycle: {
        resolveMet: met,
        resolveUnmet: unmet,
        resolve: step('resolve'),
        make: step('make'),
        release: step('release')
      }
    }
  }

  supported(host) {
    assertHost(host)

    if (!this.hosts) return host

    if (this.hosts.includes(host) === false) {
      throw ERR_INVALID_INPUT(`${host} is not in ${this.label}.hosts (${this.hosts.join(', ')})`, {
        host
      })
    }

    return host
  }

  select(opts = {}) {
    if (this.builds === null) {
      this.builds = this.declarations ? this._builds(this.declarations) : this._derived()
    }

    const hosts = opts.hosts
    const target = opts.target

    const wanted = (hosts?.length > 0 ? hosts : [current()]).map((host) => this.supported(host))
    const targets = target?.length > 0 ? target : this.defaultTarget
    const known = [...new Set(this.builds.map((build) => build.name))]
    const jobs = []

    if (targets) {
      for (const name of targets) {
        if (!known.includes(name)) {
          throw ERR_NOT_FOUND(`No build named "${name}". Builds are: ${known.join(', ')}`, {
            name
          })
        }
      }
    }

    for (const host of wanted) {
      for (const build of this.builds) {
        if (targets && !targets.includes(build.name)) continue
        if (build.hosts && !build.hosts.includes(host)) continue
        jobs.push({ build, host })
      }
    }

    if (jobs.length === 0) {
      throw ERR_NOT_FOUND(
        `Nothing to build for ${wanted.join(', ')}. Builds are: ${known.join(', ')}`,
        { hosts: wanted }
      )
    }

    return jobs
  }

  get installed() {
    const deps = { ...this.pkg.dependencies, ...this.pkg.optionalDependencies }

    if (Object.keys(deps).length === 0) return true

    return fs.existsSync(path.join(this.root, 'node_modules'))
  }

  builder(opts = {}) {
    const { push = noop } = opts
    const spec = this.toolchain['bare-build']
    const version = bareBuildPkg.version

    if (spec !== undefined) {
      const label = `${this.label}.toolchain`
      const entry = Repo.declared('bare-build', spec, { label })

      if (Repo.matches(version, entry.range) === false) {
        throw ERR_UNSATISFIED(
          `pear-make ships bare-build ${version}, which does not satisfy ${label}["bare-build"] (${entry.range})\n` +
            'A toolchain entry is not fetched, so the bare-build a build gets is the one that ships.',
          { label, tool: 'bare-build', version, range: entry.range }
        )
      }
    }

    push('tool', { tool: 'bare-build', version, from: 'bundled' })

    return bareBuild
  }

  async runtimes(hosts, push = noop) {
    const wanted = hosts?.length > 0 ? hosts : [current()]
    const version = bareBuildPkg.version
    const prebuilds = {}

    let vendor = null

    try {
      for (const host of new Set(wanted)) {
        let at = null

        try {
          at = require(`bare-build-${host}`)
        } catch (err) {
          if (this.storage === null) throw Configuration.unbuildable(err, host)

          if (vendor === null) {
            vendor = new Vendor(this.storage)
            await vendor.ready()
          }

          at = await this.vendored(host, version, err, push, vendor)
        }

        prebuilds[host] = () => ({ type: 'executable', path: at, dependencies: [] })
      }
    } finally {
      if (vendor !== null) await vendor.close()
    }

    return { prebuilds }
  }

  async vendored(host, version, err, push = noop, vendor = null) {
    const refused = Configuration.unbuildable(err, host)

    if (this.storage === null) throw refused

    const where = ['bare-build', version, host, 'bare']
    const dest = path.join(this.storage, 'vendor', ...where)

    const fetching = fs.existsSync(dest) === false

    if (fetching) push('vendoring', { host, version, link: UPGRADE })

    try {
      const at = await vendor.fetch({
        link: UPGRADE,
        pathname: `/by-arch/${host}/vendor/bare-build/${version}/bare`,
        dest,
        onstats: fetching ? (stats) => push('stats', stats) : null
      })

      if (fetching) push('vendored', { host, version, bytes: fs.statSync(at).size })

      return at
    } catch (failed) {
      throw ERR_OPERATION_FAILED(`${refused.message}\n${failed.message}`, { host, version })
    }
  }

  async build(opts = {}) {
    const { options: overrides = {}, push = noop } = opts

    const jobs = this.select(opts)
    const env = environ()
    const build = this.builder({ push })
    const runtime = await this.runtimes(
      jobs.map(({ host }) => host),
      push
    )

    const results = []

    for (const { build: entry, host } of jobs) {
      const out = path.join(this.makeDir, host)
      const platform = host.slice(0, host.indexOf('-'))
      const declared = Object.entries({ ...entry, ...overrides })
      const { options, dropped } = Configuration.options(
        Object.fromEntries(
          declared.filter(([key]) => PLATFORMS.has(key) === false || key === platform)
        ),
        host,
        { env }
      )

      for (const { key, reason } of dropped) push('dropped', { key, reason, host })
      for (const key of Object.keys(overrides)) push('overridden', { key, host })

      push('build', { name: entry.name, host, entry: entry.entry, out })

      fs.mkdirSync(out, { recursive: true })

      let made = null

      try {
        for await (const resource of build(path.resolve(this.root, entry.entry), {
          base: this.root,
          ...options,
          runtime,
          name: entry.name,
          hosts: [host],
          out: this.makeDir
        })) {
          push('wrote', { path: resource.path, host })

          if (FORMATS.has(resource.type)) made = resource.path
        }
      } catch (err) {
        throw Configuration.unbuildable(err, host)
      }

      if (made === null) {
        throw ERR_OPERATION_FAILED(`bare-build built nothing for ${host}`, { host })
      }

      const file = path.join(out, this.restore(entry, host, out, made, push))

      results.push({ name: entry.name, host, path: file })
      push('built', { name: entry.name, host, path: file })
    }

    return results
  }

  restore(build, host, out, made, push = noop) {
    const ext = path.extname(made)
    const slug = path.basename(made, ext)
    const wanted = build.name + ext
    const dir = path.dirname(made)

    if (slug !== build.name) push('renamed', { from: slug + ext, to: wanted, host })

    for (const name of fs.readdirSync(dir)) {
      const from = path.join(dir, name)
      const to = path.join(out, name.startsWith(slug) ? build.name + name.slice(slug.length) : name)

      if (from === to) continue

      if (from.toLowerCase() !== to.toLowerCase()) {
        fs.rmSync(to, { recursive: true, force: true })
      }

      fs.renameSync(from, to)
    }

    if (dir !== out) fs.rmSync(dir, { recursive: true, force: true })

    return wanted
  }
}

module.exports = Configuration
