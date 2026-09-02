const cds = require('@sap/cds')

let buffer = []
const FLUSH_INTERVAL = 2000
const BATCH_SIZE = 50

function enqueue(entry) {
  buffer.push(entry)
  if (buffer.length >= BATCH_SIZE) flush()
}

async function flush() {
  if (buffer.length === 0) {
    console.log('[log-writer] flush tick: buffer empty, skipping')
    return
  }
  const batch = buffer.splice(0, buffer.length)
  console.log(`[log-writer] flushing ${batch.length} entries`)
  try {
    const db = await cds.connect.to('db')
    const result = await db.run(INSERT.into('my.hrms.AppLogs').entries(batch))
    console.log('[log-writer] flush success, result:', result)
  } catch (e) {
    console.error('Log flush failed, falling back to stdout', e.message, batch)
  }
}

// Ignoring test env
if (process.env.NODE_ENV !== 'test') {
  setInterval(flush, FLUSH_INTERVAL);
}

process.on('beforeExit', flush)

module.exports = { enqueue }