const cds = require('@sap/cds');
const { randomUUID } = require('crypto');
const { LOGGER_CONFIG } = require('./constants');


// ==========================================
// BACKGROUND BUFFERED LOG WRITER
// ==========================================
let buffer = [];

/**
 * Pushes a log entry into the global buffer array.
 * Automatically triggers an immediate flush session if the batch size limit is met.
 * @param {Object} entry - Raw structured application log payload record
 */
function enqueue(entry) {
  buffer.push(entry);
  if (buffer.length >= LOGGER_CONFIG.BATCH_SIZE) flush();
}

/**
 * Extracts accumulated entries from the buffer and writes them to the DB in bulk.
 * Falls back to standard console output streams upon database connection failures.
 */
async function flush() {
  if (buffer.length === 0) {
    return;
  }
  const batch = buffer.splice(0, buffer.length);
  console.log(`[log-writer] flushing ${batch.length} entries`);
  try {
    const db = await cds.connect.to('db');
    const result = await db.run(INSERT.into('my.hrms.AppLogs').entries(batch));
    console.log('[log-writer] flush success, result:', result);
  } catch (e) {
    console.error('Log flush failed, falling back to stdout', e.message, batch);
  }
}

// Ignoring test env
if (process.env.NODE_ENV !== 'test') {
  setInterval(flush, LOGGER_CONFIG.FLUSH_INTERVAL);
}

process.on('beforeExit', flush);

// ==========================================
// CORE LOGGER FACTORY
// ==========================================
/**
 * Initializes a structured logger instance for a specific facility interface.
 * Wraps contextual request runtime analysis metadata configurations.
 * @param {String} facility - Distinct domain context identifier tag for filtering
 * @returns {Object} Implements info, warn, error, and debug functional level abstractions
 */
function getLogger(facility) {
  const write = (level) => (message, details = {}) => {
    const ctx = cds.context || {};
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
    };
    enqueue(entry);
    console.log(`[${level.toUpperCase()}][${facility}] ${message}`);
  };

  return {
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
  };
}

/**
 * Strips heavily restricted user credential parameters out of printed telemetry payloads.
 * @param {Object} obj - Unsanitized generic error tracking context dump object
 * @returns {Object} A shallow clone copy free of plaintext passwords, tokens or secrets
 */
function sanitize(obj) {
  const clone = { ...obj };
  ['password', 'token', 'secret'].forEach(k => delete clone[k]);
  return clone;
}

module.exports = { getLogger };
