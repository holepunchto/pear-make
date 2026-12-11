const Repo = require('pear-repo')
const { GIP_LINK, GIP_REMOTE_HELPER } = require('./constants.js')

const RepoError = Repo.Error

class MakeError extends RepoError {
  static ERR_NO_RUNTIME = ERR_NO_RUNTIME
  static known = known

  static unbuildable = unbuildable
  static gipDeclined = gipDeclined
  static gipUnreachable = gipUnreachable
  static gipPending = gipPending
}

function known(prefix = 'ERR_') {
  return [
    ...Object.getOwnPropertyNames(MakeError).filter((name) => name.startsWith(prefix)),
    ...RepoError.known(prefix)
  ]
}

function ERR_NO_RUNTIME(msg, info = null) {
  return new MakeError(msg, ERR_NO_RUNTIME, info)
}

function unbuildable(host) {
  return `No ${host} runtime is available to this pear-make, so it cannot build for ${host}`
}

function gipDeclined(source) {
  return `gip was not installed, so ${source} cannot be read`
}

function gipUnreachable() {
  return `${GIP_REMOTE_HELPER} is installed with "pear install ${GIP_LINK}", but pear is not on PATH`
}

function gipPending() {
  return (
    `${GIP_REMOTE_HELPER} is installed from ${GIP_LINK} but is not on PATH yet` +
    ' - restart your shell and rerun'
  )
}

module.exports = MakeError
