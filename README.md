# pear-make

> Make binaries & application containers from source.

Builds with [bare-build](https://github.com/holepunchto/bare-build),
resolves and installs with [pear-repo](https://github.com/holepunchto/pear-repo).

- Declare builds once in `pear.json#make`, make them for any host with `pear make --host`
- Build tools checked, and the install command printed, with `pear make resolve`
- Deployment folder ready for `pear stage` with `pear make release`
- A whole app compiled and placed from a `git+pear://` repository with `pear make install`
- Any step — resolve, make, release — handed to a declared command with `make.lifecycle`
- Dependency trees of `"dep": "git+pear://..."` links resolve peer-to-peer with `pear make resolve`

## Get

Comes with [Pear](https://install.pears.com):

```sh
pear make -h
```

Or install it as a command of its own:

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
pear make ../other-project
```

Check the toolchain, then install the dependencies:

```sh
pear make resolve
```

Collect a deployment folder:

```sh
pear make release
```

Install from a source repository:

```sh
pear make install git+pear://<key>/my-app
pear make install ./app-repo
```

Install from a deployment folder:

```sh
pear make install ./out/release
```

Install a published app:

```sh
pear make install pear://<key>
```

`pear make` and `pear make resolve` take the project as an argument, defaulting to `.`.

### Flags

| Flag              | Where            | Description                                                         |
| ----------------- | ---------------- | ------------------------------------------------------------------- |
| `--host`          | all              | Hosts to build for, repeatable. Defaults to this host               |
| `--target`        | all              | Builds to make, by name, repeatable. Defaults to `defaultTarget`    |
| `--config`        | all              | Read `{ "make": {...} }` from this file, not pear.json              |
| `--yes`, `-y`     | all              | Answer yes to every confirmation                                    |
| `--json`          | all              | Newline delimited JSON output                                       |
| `--no-updates`    | all              | Do not start the updater                                            |
| `--version`, `-v` | all              | Version                                                             |
| `--help`, `-h`    | all              | Help                                                                |
| `--to`            | release, install | Deployment folder, or install destination                           |
| `--unmet`, `-u`   | resolve          | Command to install the dependency tree with. Default: `npm install` |
| `--update-window` | all              | Updater wait in ms. Default: 30000                                  |

- Flags read the same before or after the command.
- Hosts come from `--host`, and an argument is always a path.

Anything after `--` is a bare-build option, overriding every build in the run:

```sh
pear make -- --sign --darwin-application-identity "Dev ID" --format app
pear make --target production -- --darwin-minimum-version=12.0
```

These are bare-build's own flags, spelled as bare-build's CLI spells them.

## Configuration: `pear.json#make`

```json
{ "make": {} }
```

That is the default: every key is optional, and so is the file.

The whole structure, every key and its default in one view:

```
{
  "make": {
    "out": "out",                           output root
    "hosts": ["darwin-arm64", "win32-x64"], supported hosts. absent refuses none
    "defaultTarget": ["production"],        what a bare `pear make` picks

    "toolchain": {                          tool -> <scheme>:<locator>#semver:<range>
      "npm": "npm:#semver:>=10",            scheme is host:, npm:, pear:// or git+pear://
      "pear": "pear://<key>#semver:^3.7.0"  a bare range is host: for npm, pear, node,
    },                                      git and npm: for anything else

    "lifecycle": {                     spawn this, false to skip, absent to do it here.
      "resolve": "./resolve.sh",       A spawn that comes back here for the same step runs it
      "make": "npm run make",          rather than spawning again, so a step may be a command
      "release": "npm run release",    that is this command. No toolchain step: resolve asserts
      "resolveUnmet": "npm install",   it. resolveUnmet installs a tree that is not all pear,
      "resolveMet": false              and is false beside a declared resolve, which owns it
    },

    "release": {
      "to": "out/release"                     deployment folder
    },

    "builds": [                               each object is a bare-build options
      {                                       object, nothing else
        "name": "my-app",                     defaults to productName or name
        "entry": "index.js",                  bare-build entry. defaults to main
        "hosts": ["darwin-arm64"],            narrows this build to these hosts
        "format": "executable",               app, package or executable
        "darwin": { "sign": true }            any other key is a bare-build option
      }
    ]
  }
}
```

- `out` – (optional) Where output and a release go, relative to the project. Defaults to `out`.
- `hosts` – (optional) What the project supports. Any host builds when this is absent.
- `defaultTarget` – (optional) The build name, or names, to build when no `--target` is given.
- `toolchain` – (optional) Tool name → entry, merged over the `npm` and `pear` defaults.
- `lifecycle` – (optional) `resolve`, `make`, `release`, `resolveUnmet`, `resolveMet`. Declare one
  and that command runs the step, such as a signing or notarizing wrapper around the build.
  See [Lifecycle](#lifecycle).
- `release` – (optional) `{ "to": "out/release" }`, where `pear make release` writes the
  deployment folder, relative to the project. `--to` overrides it for one run.
- `builds` – (optional) An array of bare-build options objects. See [Builds](#builds).

### Builds

`make.builds` is one
[bare-build options object](https://github.com/holepunchto/bare-build#for-await-const-resource-of-buildentry-options)
per artifact:

```json
{
  "make": {
    "hosts": ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"],
    "builds": [
      {
        "name": "my-app",
        "entry": "build/index.js",
        "identifier": "com.example.my-app",
        "icon": { "darwin": "my-app.icns", "default": "my-app.png" },
        "format": { "darwin": "app", "default": "package" },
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

**Formats.** `format` is `app`, `package` or `executable`. A build that declares none gets
bare-build's own default, `app`, which needs an `identifier`. A build derived from `package.json`
is an `executable`.

**Hosts.** `hosts` on a build limits that build to those hosts. A run for any other host leaves
the build out.

**Platforms.** An option named `darwin`, `ios`, `android`, `linux` or `win32` holds bare-build's
options for that platform's hosts. The `darwin` group above reaches `darwin-arm64` and
`darwin-x64`, and is no part of a `linux-x64` build.

**Host maps.** Any option's _value_ can be an object keyed by host instead of a plain value, and
pear-make picks one before bare-build runs. A key is a host, a platform, a glob, or `default`, and
the first to match wins — `"darwin-arm64"`, `"darwin"`, `"darwin-*"`, `"*"`. With nothing matched
and no `default`, the option is left out.

Position is what tells the two apart: `darwin` as an option is a platform group, `darwin` inside a
value is the hosts of that platform.

**Variables.** `$VAR`, `${VAR}` and `${VAR:-fallback}` come from the environment, where an empty
value counts as unset. An unset variable with no fallback drops its option and warns, and takes the
whole group it sits in with it: with no `MAC_CODESIGN_IDENTITY` set, the `darwin` group above is
dropped and the build comes out unsigned rather than half-signed.

Anything after `--` overrides the configuration of **every** build in the run. `name`, `entry` and
`hosts` belong to one build each, so passing them after `--` is an error.

Without `make.builds`, the builds come from `package.json`:

| In `package.json` | Gives                                                           |
| ----------------- | --------------------------------------------------------------- |
| `bin` a string    | one build, named `productName` or `name`, entered at `bin`      |
| `bin` an object   | one build per key, named for the key, entered at its value      |
| `main`            | one build, named `productName` or `name`, entered at `main`     |
| neither           | one build, named `productName` or `name`, entered at `index.js` |

A project with both `bin` and `main` gets both, unless they land on the same name — then `bin`
holds it and `main` is passed over. Every derived build is an `executable`.

### Lifecycle

The make lifecycle is `resolve -> make -> release`. pear-make does each step itself, unless
`make.lifecycle` declares a command for it — then that command is spawned instead.

| Step      | Declared as | Left out means                                          |
| --------- | ----------- | ------------------------------------------------------- |
| `resolve` | a command   | pear-make resolves: toolchain, then the dependency tree |
| `make`    | a command   | pear-make builds, from `builds`                         |
| `release` | a command   | pear-make collects the deployment folder                |

| Key            | Default       | Means                                                            |
| -------------- | ------------- | ---------------------------------------------------------------- |
| `resolveUnmet` | `npm install` | the command that installs a tree holding npm dependencies        |
| `resolveUnmet` | `false`       | npm never touches the tree                                       |
| `resolveMet`   | —             | the command that takes over when every dependency is a pear link |

A declared `resolve` owns the dependency tree, so `resolveUnmet` defaults to `false` whenever
`resolve` is declared. `-u` on a run overrides that for the run.

A declared command is spawned once per host:

- It keeps the flags it was declared with, and gets the host both in `PEAR_MAKE_HOST` and appended
  to its arguments. Nothing else of the run's is added to a declared command.
- A command that is itself a `pear make`, however it is invoked, arrives with `PEAR_REPO_STEP` and
  `PEAR_REPO_STEP_ROOT` set, and runs the step rather than spawning it again. So
  `"make": "npm run make"` whose script is `pear make` builds once, and so does
  `"make": "pear make"`.
- A clone has a root of its own, so it runs its own declared steps.

### Toolchain

```
<scheme>:<locator>#semver:<range>
```

| Entry                                 | Means                                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `host:#semver:>=10`                   | This machine's own copy, found on `PATH`.                                           |
| `npm:#semver:^1.7.0`                  | By npm, under the key's own name.                                                   |
| `npm:other-name#semver:^1.7.0`        | By npm, under another name.                                                         |
| `pear://<key>#semver:^3.7.0`          | By `pear install`.                                                                  |
| `git+pear://<key>/tool#semver:^1.2.3` | By `pear make install`.                                                             |
| `^1.7.0`                              | Shorthand: `host:` for `npm`, `pear`, `node` and `git`, `npm:` for everything else. |

`host:` is this machine, unrelated to the `--host` a build is made for.

**Nothing is fetched.** The scheme records where a tool comes from, so that a version out of range
can print the command that installs one in range.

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
- `0 of 43 dependencies are pear links` counts `package.json#dependencies` only — no
  `devDependencies`, no lockfile, nothing nested
- An out of range version is an error, and prints the command that installs one in range
- `lifecycle.resolveUnmet: false` never hands the tree to npm, and a declared `resolve` defaults to
  `false`
- Use `-u "npm ci"` where the project commits a lockfile

| Flag            | Does                                                             |
| --------------- | ---------------------------------------------------------------- |
| `--unmet`, `-u` | The command that installs a tree holding npm dependencies        |
| `--host`        | Hosts a declared `lifecycle.resolve` command is spawned for      |
| `--config`      | Take the toolchain and lifecycle from this file, not `pear.json` |

## Compile

```sh
pear make
```

Make the binary or application container for this host with
[`bare-build`](https://github.com/holepunchto/bare-build), configured by `pear.json#make`:

```
out/make/darwin-arm64/my-app
```

Each build produces one artifact in `out/make/<host>`, named after the build's `name` and carrying
whatever extension its format has — `.exe` for an executable on Windows, none on Linux.

| Flag       | Does                                                             |
| ---------- | ---------------------------------------------------------------- |
| `--host`   | Hosts to build for, repeatable. Defaults to this host            |
| `--target` | Builds to make, by name, repeatable. Defaults to `defaultTarget` |
| `--config` | Take `make` from this file, not `pear.json`                      |
| `--`       | bare-build options, applied to every build in the run            |

## Release

```sh
pear make release
```

```
out/
  make/
    darwin-arm64/my-app         ← pear make
    linux-x64/my-app
  release/                      ← pear make release
    package.json
    pear.json
    by-arch/darwin-arm64/app/my-app
    by-arch/linux-x64/app/my-app
```

- `out/release` is the deployment folder `pear stage` publishes and an install reads.
- The `pear-build` library writes it, with `pear.json` copied in beside `package.json`.
- An empty `out/make/<host>` is an error, and the message names the `pear make --host` that fills it.
- `--to` is an error alongside a declared `release` command, which picks its own destination.

`--host` collects `out/make/<host>`. An argument collects a directory of built artifacts, whose
last segment names the host it was built for:

```sh
pear make release --host linux-x64 --host win32-x64
pear make release ./elsewhere/darwin-arm64
```

| Flag       | Does                                                                    |
| ---------- | ----------------------------------------------------------------------- |
| `--to`     | Where the deployment folder goes, instead of `release.to`               |
| `--host`   | Which `out/make/<host>` to collect, repeatable                          |
| `--config` | Take `make` from this file, and copy that file in beside `package.json` |

## Install

```sh
pear make install git+pear://<key>/my-app
```

pear-make clones the repository over peer-to-peer, resolves it, compiles it, collects a deployment
folder, then places the app on this system.

- `git+pear://<key>/my-app` installs the highest release tag
- `git+pear://<key>/my-app#semver:^1.2.3` installs the highest release tag in range
- `git+pear://<key>/my-app#main` installs the head of a branch
- `git+pear://<key>/my-app#v2.0.0-rc.1` installs one tag
- `git+pear://<key>/my-app#9f2c1ab` installs one commit, in full or abbreviated
- `git+pear://<fork>.<length>.<key>/my-app` is immutable: byte-identical every time

A release tag is one that parses as semver, with or without a leading `v`. Any other tag is passed
over when a range or the highest tag is being chosen, and reachable by name as a `#<ref>`.

`#<ref>` is anything git can check out — a branch, a tag, or a commit id. A name is looked up
first, so a branch called `deadbeef` is that branch, not a commit.

| Flag          | Does                                                              |
| ------------- | ----------------------------------------------------------------- |
| `--to`        | Where the app goes, instead of this OS app directory              |
| `--host`      | Hosts to build and collect for, repeatable. Defaults to this host |
| `--yes`, `-y` | Answer the consent prompts a clone's own commands raise           |

## Development

```sh
npm install
bare bin.mjs --help      # or node bin.mjs --help
npm test                 # brittle, on bare and node
npm run lint             # prettier check + lunte
npm run format           # prettier write
npm run make             # build pear-make itself, for this host
npm run make -- linux-x64 win32-x64
npm run release          # collect out/make into out/release

CHANNEL=stage npm run make
CHANNEL=pear://<key> npm run make
```

- A build is compiled for one channel: `production` by default, or whatever `CHANNEL` names.
- The channel is a key of `package.json#upgrade`, or a `pear://` key link to follow instead.
- It is compiled in, not read at runtime: the build rewrites `channel.js` in the bundle.
- `channel.js` is what a run from source reads, so a checkout follows whatever it says.
- The channel picks the drive that updates arrive on, and that host runtimes are vendored from.
- Source asks for builtins, and `package.json#imports` maps them per runtime.
- Bare's resolver honours the map. Node resolves the builtin.
- `npm test` runs both. `test:bare` and `test:node` run one.
- The updater runs on Bare only, so it imports its logger inside itself rather than at the top of
  the file.
- `bare bin.mjs --updater` runs the daemon alone.

## LICENSE

Apache-2.0
