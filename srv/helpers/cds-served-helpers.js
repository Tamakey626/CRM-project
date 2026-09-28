/**
 * Processes the business logic for expiring past projects
 * @param {object} tx - Active CAP transaction context
 * @param {object} Projects - CAP Entity definition for Projects
 * @param {string} today - Date string formatted as YYYY-MM-DD
 * @param {object} LOG_CRON - Logger instance
 */
async function processProjectExpiration(tx, Projects, today, LOG_CRON) {
  const expiredProjects = await tx.run(
    SELECT.from(Projects)
      .where({ status: 'Active', endDate: { '<': today } })
  );

  if (expiredProjects.length > 0) {
    const ids = expiredProjects.map(p => p.ID);
    await tx.run(
      UPDATE(Projects)
        .set({ status: 'Finished' })
        .where({ ID: { 'in': ids } })
    );

    LOG_CRON.info(`Auto-finished ${expiredProjects.length} expired projects`, {
      payload: { projectIds: ids }
    });

    if (global.io) global.io.emit('data_updated');
    await tx.commit();
  } else {
    await tx.rollback();
  }
}

/**
 * Handles HRM synchronization check and execution
 * @param {function} syncEmployees - Core hrm-sync function
 * @param {object} LOG_SYNC - Logger instance
 */
async function runHrmDirectorySync(syncEmployees, LOG_SYNC) {
  if (process.env.NODE_ENV === 'production' || process.env.ENABLE_HRM_SYNC === 'true') {
    LOG_SYNC.info('Starting HRM sync');
    try {
      await syncEmployees();
      LOG_SYNC.info('HRM sync completed successfully');
    } catch (err) {
      LOG_SYNC.error('HRM sync failed', { reason: err.message, stack: err.stack });
    }
  } else {
    LOG_SYNC.info('Local dev mode: skipping HRM sync, using mock CSV data');
  }
}

module.exports = {
  processProjectExpiration,
  runHrmDirectorySync
};