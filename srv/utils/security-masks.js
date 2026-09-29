const { checkIsDMOnly, checkIsRMOnly } = require('../helpers/cds-helpers');

/**
 * Technical internal helper to ensure data payloads are parsed as iterable matrix streams.
 * @param {Object|Array} data - Raw incoming context database stream payload
 * @returns {Array} Clean unified array schema
 */
const _ensureArray = (data) => Array.isArray(data) ? data : [data];

/**
 * Technical internal helper to obfuscate candidate financial attributes for DM context.
 * @param {Array} candidates - Nested array list of candidate records
 */
const _maskCandidates = (candidates) => {
  if (!candidates) return;
  _ensureArray(candidates).forEach(c => {
    c.isDM = true;
    c.cost = null;
  });
};

/**
 * Obfuscates sensitive financial fields and candidate costs if the user context is a Delivery Manager.
 * @param {Object|Array} data - Position entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
function maskSensitivePositionDataForDM(data, req) {
  const isDM = checkIsDMOnly(req);

  _ensureArray(data).forEach(pos => {
    pos.isDM = isDM;
    if (isDM) {
      pos.plannedCost = null;
      pos.totalPaid = null;
      pos.totalWorked = null;
      pos.totalNetProfit = null;

      _maskCandidates(pos.candidates);
    }
  });
}

/**
 * Obfuscates corporate project budgets, financial rollups, and nested candidate rates for the DM context.
 * Inactivates operational control action flags according to organizational boundaries.
 * @param {Object|Array} data - Project entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
function maskSensitiveProjectDataForDM(data, req) {
  const isDM = checkIsDMOnly(req);

  _ensureArray(data).forEach(p => {
    p.isDM = isDM;
    if (isDM) {
      p.budget = null;
      p.usedBudget = null;
      p.totalPaid = null;
      p.totalWorked = null;
      p.totalNetProfit = null;
      p.isSyncEnabled = false;
      p.isGiveAccessEnabled = false;

      _maskCandidates(p.candidatesList);
    }
  });
}

/**
 * Injects context visibility flags into candidate entity read streams for Delivery Managers.
 * @param {Object|Array} data - Candidate entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
function maskSensitiveCandidateDataForDM(data, req) {
  const isDM = checkIsDMOnly(req);
  _ensureArray(data).forEach(c => {
    c.isDM = isDM;
  });
}

/**
 * Injects context accessibility flags into project records for Resource Managers.
 * @param {Object|Array} data - Project entity records from database stream
 * @param {Object} req - SAP campus native request context matrix
 */
function maskProjectControlFlagsForRM(data, req) {
  const isRMOnly = checkIsRMOnly(req);

  if (isRMOnly) {
    _ensureArray(data).forEach(p => {
      p.isStartProjectEnabled = false;
      p.isFinishProjectEnabled = false;
    });
  }
}

/**
 * Injects context visibility flags into candidate records for Resource Managers.
 * @param {Object|Array} data - Candidate entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
function maskCandidateDataForRM(data, req) {
  const isRMOnly = checkIsRMOnly(req);

  _ensureArray(data).forEach(c => {
    c.isRM = isRMOnly;
  });
}

module.exports = {
  maskSensitivePositionDataForDM,
  maskSensitiveProjectDataForDM,
  maskSensitiveCandidateDataForDM,
  maskProjectControlFlagsForRM,
  maskCandidateDataForRM
};