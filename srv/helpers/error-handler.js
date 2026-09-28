const { getLogger } = require('../utils/logger-service');
const { deriveUiPage } = require('../utils/get-ui-context');
const { requestContext } = require('../utils/get-request-context');

const LOG_DB = getLogger('db');

/**
 * Centrally intercepts, categorizes, and logs all CAP service layer errors.
 * Distinguishes client-side validation failures from critical server-side breakdowns.
 * @param {Object} err - Native CAP error matrix object containing status parameters
 * @param {Object} req - SAP CAP native request context matrix
 */
function handleServiceError(err, req) {
  const ctx = requestContext.getStore();
  const uiPage = ctx?.uiPage || deriveUiPage(req);

  const status = err.status || err.statusCode || 500;
  const isCritical = status >= 500;

  const logPayload = {
    entity: req.target?.name,
    uiPage,
    operation: req.event,
    payload: req.data,
    reason: err.message,
    stack: err.stack,
    userId: req.user?.id
  };

  if (isCritical) {
    const logCritical = typeof LOG_DB.critical === 'function'
      ? LOG_DB.critical.bind(LOG_DB)
      : LOG_DB.error.bind(LOG_DB);

    logCritical(`[SERVER ERROR ${status}] ${err.message}`, logPayload);
  } else {
    LOG_DB.warn(`[CLIENT ERROR ${status}] ${err.message}`, logPayload);
  }
}

module.exports = {
  handleServiceError
};