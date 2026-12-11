const manifest = require('../package.json')
const channel = require('../channel.js')

module.exports = {
  NAME: manifest.productName || manifest.name,
  UPGRADE: manifest.upgrade[channel] ?? channel,
  LABEL: 'pear.json#make',
  UNMET: 'npm install',
  OUT: 'out',

  TOOLCHAIN: {
    npm: 'npm:#semver:>=10',
    pear: 'pear://smw4thqaqed9iq6bae7a9cxd4fesruixgkafe38jny33ahs33igy#semver:^3.7.0'
  },

  OWN: new Set(['name', 'entry', 'hosts']),
  PLATFORMS: new Set(['darwin', 'ios', 'android', 'linux', 'win32']),
  FORMATS: new Set(['app', 'package', 'executable']),

  GIP_LINK: 'pear://gipjk71nbuj3zasm4ywczb93zqk5xbfup16c6d5j8w8yeja4ob6o',
  GIP_REMOTE_HELPER: 'git-remote-git+pear',

  DRIVE_TIMEOUT: 30000,
  UPDATE_WINDOW: 30000,
  VENDOR_MODE: 0o644,

  LOG: 'updates.log',
  LOG_MAX: 1024 * 1024,
  LOCK: 'updater.lock'
}
