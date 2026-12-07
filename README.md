# pear-make

> Make binaries & application containers from source.

Builds with [bare-build](https://github.com/holepunchto/bare-build),
resolves and installs with [pear-repo](https://github.com/holepunchto/pear-repo).

- Git-repository tag-driven peer-to-peer over-the-air updates
- Toolchain and dependency resolution over the swarm
- Declarative builds in `pear.json#make`
- Configuration-driven deployment build releases
- Compile & install from a `git+pear://` source link

## Get

Comes with [Pear](https://install.pears.com):

```sh
pear make -h
```

Can also be installed with `pear` as `pear-make`

```sh
pear install pear://u3d888539k964t6omfzxdmf1a9c4jx4iiprm8jyt56x91izm78sy
```

```sh
pear-make -h
```

Can be used with `npx`:

```sh
npx pear-make -h
```

## Usage

Compile:

```sh
pear make
```

Verify toolchain dependencies, trigger dependency install

```sh
pear make resolve
```

Build a deployment folder:

```sh
pear make release
```

Install an app from source Git repo:

```sh
pear make install git+pear://<key>/my-app
pear make install ./app-repo
```

Install directly from a deployment build release:

```sh
pear make install ./out/release
```

Install a published app:

```sh
pear make install pear://<key>
```

### Flags

| Flag              | Where            | Description                                              |
| ----------------- | ---------------- | -------------------------------------------------------- |
| `--host`          | all              | Host to target, repeatable. Defaults to this host        |
| `--target`        | all              | Build only this target, repeatable                       |
| `--config`        | all              | Read `{ "make": {...} }` from this file, not pear.json   |
| `--yes`, `-y`     | all              | Answer yes to every confirmation                         |
| `--json`          | all              | Newline delimited JSON output                            |
| `--no-updates`    | all              | Do not start the updater                                 |
| `--version`, `-v` | all              | Version                                                  |
| `--help`, `-h`    | all              | Help                                                     |
| `--to`            | release, install | Deployment folder, or install destination                |
| `--unmet`, `-u`   | resolve          | Command to install the tree with. Default: `npm install` |
| `--update-window` | all              | Updater wait in ms. Default: 30000                       |

- Flags read the same before or after the command.
- `--to` is an error when `release` is a declared command, which writes where it writes.
- A bare host name is a `release` argument: `pear make release linux-x64 win32-x64`.

Anything after `--` is a bare-build option, overriding every build in the run:

```sh
pear make -- --sign --darwin-application-identity "Dev ID" --format app
pear make --target production -- --darwin-minimum-version=12.0
```

A flag named for a platform, such as `--darwin-minimum-version`, is the options of that
platform, which only apply to its own hosts.

## Configuration: `pear.json#make`

```json
{ "make": {} }
```

Every key is optional, and so is the file: `{ "make": {} }` is default when absent `pear.json`

- `out` – (optional) Where output and a release go, relative to the project. Defaults to `out`.
- `hosts` – (optional) What the project supports. Absent refuses none.
- `defaultTarget` – (optional) A build name, or an array of them, that a bare `pear make`
  makes instead of all of them. `--target` overrides it.
- `toolchain` – (optional) Tool name → entry, merged over the `npm` and `pear` defaults.
- `lifecycle` – (optional) `resolve`, `make`, `release`, `resolveUnmet`, `resolveMet`. See [Lifecycle](#lifecycle).
- `release` – (optional) `{ "target": "out/release" }`, where `pear make release` writes the
  deployment folder, relative to the project. `--to` overrides it for one run.
- `builds` – (optional) An array of bare-build options objects. See [Builds](#builds).

Set `lifecycle.make` to add capabilities such as notarizing & certificates.

### Builds

`make.builds` is one
[bare-build options object](https://github.com/holepunchto/bare-build#for-await-const-resource-of-buildentry-options)
per artifact, and nothing else:

```json
{
  "make": {
    "hosts": ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"],
    "builds": [
      {
        "name": "my-app",
        "entry": "build/index.js",
        "identifier": "com.example.my-app",
        "icon": { "darwin-*": "my-app.icns", "default": "my-app.png" },
        "format": { "darwin-*": "app", "default": "package" },
        "darwin": {
          "sign": true,
          "applicationIdentity": "$MAC_CODESIGN_IDENTITY",
          "entitlements": "entitlements.plist",
          "hardenedRuntime": true
        },
        "win32": {
          "sign": true,
          "subject": "${WINDOWS_SUBJECT:-CN=My App Source Build}"
        }
      }
    ]
  }
}
```

**Formats.** `format` is `app`, `package` or `executable`, and defaults to `executable`.

**Hosts.** A build's own `hosts` narrows it to those, so it sits out a run for any other.

**Platforms.** `darwin`, `ios`, `android`, `linux` and `win32` are the options of that platform,
which only apply to its own hosts and are no part of another platform's build.

**Host maps.** Any option is `{ "<glob>": value, "default": value }`. First match wins, no match
omits the option.

**Variables.** `$VAR`, `${VAR}` and `${VAR:-fallback}` come from the environment, where empty is
unset. With no fallback an unset variable drops its option, with a warning — and drops the whole
group it is in, so no `MAC_CODESIGN_IDENTITY` is no signing rather than half-formed signing.

Anything after `--` overrides the configuration of **every** build in the run, except `name`,
`entry` and `hosts`, which are a build's own and are refused there.

Without `make.builds` the builds are derived from `package.json`, if present. A `bin` string is one
build, named after `productName` or `name`, entered at `bin`. A `bin` object is a build per key,
named after the key and entered at its value. A `main` is a build of its own, named the same way —
as is a `name` on its own, entered at `index.js`. Every derived build is an `executable`.

### Lifecycle

The make lifecycle is `resolve -> make -> release`.

| Step      | Declared as | Absent means                                    |
| --------- | ----------- | ----------------------------------------------- |
| `resolve` | a command   | this command resolves: toolchain, then the tree |
| `make`    | a command   | this command builds, from `builds`              |
| `release` | a command   | this command collects the deployment folder     |

A step is either this command's own work or a command of yours. There is no third thing, and
nothing is read out of a command line: a declared step is spawned, a step left out is done here.

| Key            | Default       | Means                                                  |
| -------------- | ------------- | ------------------------------------------------------ |
| `resolveUnmet` | `npm install` | the command that installs a tree which is not all pear |
| `resolveUnmet` | `false`       | npm never touches the tree                             |
| `resolveMet`   | —             | the handover for a tree that is all pear links         |

A declared `resolve` owns the tree, so `resolveUnmet` defaults to `false` beside one. `-u` on a run
overrides it for that run.

A declared step is spawned once and stops there. If the command is itself a `pear make` — any
spelling of it, or a script that ends in one — it arrives with `PEAR_REPO_STEP` and
`PEAR_REPO_STEP_ROOT` in its environment and runs that step rather than spawning it again. So
`"make": "npm run make"` whose script is `pear make` builds once; so does `"make": "pear make"`,
one hop later than leaving it out. A clone has a root of its own, so it runs its own declared
steps, and a script that is not pear-make — the usual case, a wrapper that signs or notarizes — is
untouched by any of this.

A declared command keeps the flags it was declared with, and is spawned once per host, with the
host in `PEAR_MAKE_HOST` and appended to its arguments. Nothing else of the run's is added to
someone else's command.

### Toolchain

```
<scheme>:<locator>#semver:<range>
```

| Entry                                 | Means                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `host:#semver:>=10`                   | The machine's own copy.                                                             |
| `npm:#semver:^1.7.0`                  | By npm, under the key's own name.                                                   |
| `npm:other-name#semver:^1.7.0`        | By npm, under another name.                                                         |
| `pear://<key>#semver:^3.7.0`          | By `pear install`.                                                                  |
| `git+pear://<key>/tool#semver:^1.2.3` | By `pear make install`.                                                             |
| `^1.7.0`                              | Shorthand: `host:` for `npm`, `pear`, `node` and `git`, `npm:` for everything else. |

**Nothing is fetched.** The scheme is for provenance and remedy only.

Tools are expected to be on `PATH`.

## Resolve

```sh
pear make resolve
```

Each build tool in `pear.json#make.toolchain` is asserted, then the dependency tree is handed to npm.

```
bare-build 2.1.0 (bundled)
npm 11.21.3 (global)
pear 3.7.0 (host)
0 of 43 dependencies are pear links — the tree resolves off the swarm
```

- `bare-build 2.1.0 (bundled)` is the copy pear-make ships, never one on this machine
- `npm 11.21.3 (global)` is an `npm:` entry, found on `PATH` or by `npm ls -g`
- `pear 3.7.0 (host)` is a `host:`, `pear://` or `git+pear://` entry, found on `PATH`
- `0 of 43 dependencies are pear links` counts direct dependencies only, no lockfile read

- An out of range version is an error, and prints the command that installs one in range
- `lifecycle.resolveUnmet: false` refuses the handover, and a declared `resolve` defaults to it
- Use `-u "npm ci"` where the project commits a lockfile

| Flag            | Does                                                             |
| --------------- | ---------------------------------------------------------------- |
| `--unmet`, `-u` | The command that installs a tree which is not all pear links     |
| `--host`        | Hosts a declared `lifecycle.resolve` command is spawned for      |
| `--config`      | Take the toolchain and lifecycle from this file, not `pear.json` |

## Compile

```sh
pear make
```

Make the binary or application container for the system host using [`bare-build`](https://github.com/holepunchto/bare-build) and `pear.json#make` as configuration.

Each declared build is a bare-build artifact, mapped to the name it was declared with at
`out/make/<host>`, on every platform.

| Flag       | Does                                                             |
| ---------- | ---------------------------------------------------------------- |
| `--host`   | Hosts to build for, repeatable. Defaults to this one             |
| `--target` | Builds to make, by name, repeatable. Defaults to `defaultTarget` |
| `--config` | Take `make` from this file, not `pear.json`                      |
| `--`       | bare-build options, applied to every build in the run            |

## Release

```
out/
  make/
    darwin-arm64/<artifact>     ← pear make
    linux-x64/<artifact>
  release/                      ← pear make release
    package.json
    pear.json
    by-arch/<host>/app/<artifact>
```

- `out/release` is the deployment folder `pear stage` publishes and an install reads.
- The `pear-build` library writes it, with `pear.json` copied in beside `package.json`.
- An empty `out/make/<host>` is an error, naming the `pear make` to run.

| Flag       | Does                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `--to`     | Where the deployment folder goes, instead of `release.target`           |
| `--host`   | Which `out/make/<host>` to collect, repeatable. Bare host names do too  |
| `--config` | Take `make` from this file, and copy that file in beside `package.json` |

## Install

```sh
pear make install git+pear://<key>/my-app
```

Peer-to-peer git clone is resolved, compiled, released, then placed on system.

- `git+pear://<fork>.<length>.<key>/my-app` is immutable: byte-identical every time.
- `git+pear://<key>/my-app` installs the latest git tag
- `git+pear://<key>/my-app#semver:^1.2.3` installs newest tag in semver range
- `git+pear://<key>/my-app#main` installs branch HEAD
- `git+pear://<key>/my-app#v2.0.0-rc.1` installs specific tag
- `git+pear://<key>/my-app#9f2c1ab` installs specific commit

| Flag          | Does                                                             |
| ------------- | ---------------------------------------------------------------- |
| `--to`        | Where the app goes, instead of this OS app directory             |
| `--host`      | Hosts to build and collect for, repeatable. Defaults to this one |
| `--yes`, `-y` | Answer the consent prompts a clone's own commands raise          |

## Development

```sh
npm install
bare bin.mjs --help      # or node bin.mjs --help
npm test                 # brittle, on bare and node
npm run lint             # prettier check + lunte
npm run format           # prettier write
```

- Source asks for builtins, and `package.json#imports` maps them per runtime.
- Bare's resolver honours the map. Node resolves the builtin.
- `npm test` runs both. `test:bare` and `test:node` run one.
- The updater is Bare's alone, so its log is imported inside it.

pear-make bootstraps itself with bare-build directly, not with `pear make`:

```sh
npm run make             # bare-build --format executable --name pear-make --out out/make bin.mjs
```

- `bare bin.mjs --updater` runs the daemon alone.

## LICENSE

Apache-2.0
