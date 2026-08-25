const { enqueue } = require('./log-writer')
const cds = require('@sap/cds')

module.exports = (facility) => {
  const write = (level) => (message, details = {}) => {
    const ctx = cds.context || {}
    const entry = {
      level,
      tag: facility,               // db / ui / auth и т.д.
      uiPage: ctx.uiPage || details.uiPage || null,
      correlationId: ctx.id || null,
      userId: ctx.user?.id || null,
      message,
      entity_: details.entity || null,
      payload: details.payload ? JSON.stringify(sanitize(details.payload)) : null,
      errorReason: details.reason || null,
      stack: details.stack || null,
    }
    enqueue(entry)
    console.log(`[${level.toUpperCase()}][${facility}] ${message}`) // дублируем в stdout для docker logs
  }

  return {
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
  }
}

function sanitize(obj) {
  const clone = { ...obj }
  ;['password', 'token', 'secret'].forEach(k => delete clone[k])
  return clone
}