const { enqueue } = require('./log-writer')
const cds = require('@sap/cds')
const { randomUUID } = require('crypto')

function getLogger(facility) {
  const write = (level) => (message, details = {}) => {
    const ctx = cds.context || {}
    const entry = {
      ID: randomUUID(),
      level,
      tag: facility,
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
    console.log(`[${level.toUpperCase()}][${facility}] ${message}`)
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

module.exports = { getLogger }