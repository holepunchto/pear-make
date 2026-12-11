const fs = require('fs')
const path = require('path')
const crypto = require('hypercore-crypto')
const Corestore = require('corestore')
const Hyperdrive = require('hyperdrive')
const Hyperswarm = require('hyperswarm')
const LocalDrive = require('localdrive')
const ReadyResource = require('ready-resource')
const plink = require('pear-link')
const errors = require('./errors.js')
const { DRIVE_TIMEOUT, VENDOR_MODE } = require('./constants.js')

const { ERR_CONNECTION, ERR_INVALID_LINK, ERR_NOT_FOUND } = errors

module.exports = class Vendor extends ReadyResource {
  constructor(storage) {
    super()

    this.base = path.join(storage, 'vendor')
    this.incoming = path.join(this.base, 'incoming')
    this.corestore = new Corestore(path.join(this.base, 'corestore'))
    this.swarm = new Hyperswarm()
  }

  async _open() {
    this.swarm.on('connection', (socket) => this.corestore.replicate(socket))

    await this.corestore.ready()
  }

  async _close() {
    fs.rmSync(this.incoming, { recursive: true, force: true })

    await this.swarm.destroy()
    await this.corestore.close()
  }

  join(link) {
    this.swarm.join(crypto.discoveryKey(keyed(link)), { server: false, client: true })
  }

  async fetch(opts) {
    const { link, pathname, dest, onstats = null } = opts

    if (fs.existsSync(dest)) return dest

    const drive = await this.#drive(link)

    try {
      await within(drive.core.update({ wait: true }), `finding a peer for ${link}`)

      const mirror = drive.mirror(new LocalDrive(this.incoming), {
        prefix: [pathname],
        prune: false,
        progress: true,
        dedup: true
      })

      const monitor = onstats === null ? null : mirror.monitor()

      if (monitor !== null) monitor.on('update', (stats) => onstats(stats))

      try {
        await mirror.done()
      } finally {
        if (monitor !== null) monitor.destroy()
      }

      const got = path.join(this.incoming, pathname)

      if (fs.existsSync(got) === false) {
        throw ERR_NOT_FOUND(`${link} has no ${pathname}`, { link, pathname })
      }

      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.renameSync(got, dest)
      fs.chmodSync(dest, VENDOR_MODE)

      return dest
    } finally {
      await drive.close()
    }
  }

  async #drive(link) {
    const drive = new Hyperdrive(this.corestore.session(), keyed(link))
    const found = drive.findingPeers()

    await within(drive.ready(), `opening ${link}`)

    this.join(link)
    this.swarm.flush().then(found, found)

    return drive
  }
}

function keyed(link) {
  const { drive } = plink.parse(link)

  if (drive.key === null) {
    throw ERR_INVALID_LINK(
      `${link} is not a pear:// key link: a drive is read by key, not by alias`,
      { link }
    )
  }

  return drive.key
}

function within(promise, what) {
  const late = Promise.withResolvers()
  const timer = setTimeout(() => late.reject(ERR_CONNECTION(`Timed out ${what}`)), DRIVE_TIMEOUT)
  const raced = Promise.race([promise, late.promise])

  raced.catch(noop).finally(() => clearTimeout(timer))

  return raced
}

function noop() {}
