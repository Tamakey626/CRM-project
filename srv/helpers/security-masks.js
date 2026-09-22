const { checkIsDMOnly } = require('./cds-helpers');

/**
 * Obfuscates sensitive financial fields and candidate costs if the user context is a Delivery Manager.
 * @param {Object|Array} data - Position entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
function maskSensitivePositionDataForDM(data, req) {
  const isDM = checkIsDMOnly(req);
  const positions = Array.isArray(data) ? data : [data];

  positions.forEach(pos => {
    pos.isDM = isDM;
    if (isDM) {
      pos.plannedCost = null;
      pos.totalPaid = null;
      pos.totalWorked = null;
      pos.totalNetProfit = null;

      if (pos.candidates) {
        pos.candidates.forEach(c => {
          c.isDM = true;
          c.cost = null;
        });
      }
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
  const projects = Array.isArray(data) ? data : [data];

  projects.forEach(p => {
    p.isDM = isDM;
    if (isDM) {
      p.budget = null;
      p.usedBudget = null;
      p.totalPaid = null;
      p.totalWorked = null;
      p.totalNetProfit = null;
      p.isSyncEnabled = false;
      p.isGiveAccessEnabled = false;

      if (p.candidatesList) {
        p.candidatesList.forEach(c => {
          c.isDM = true;
          c.cost = null;
        });
      }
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
  const cands = Array.isArray(data) ? data : [data];

  for (const c of cands) {
    c.isDM = isDM;
  }
}

module.exports = {
  maskSensitivePositionDataForDM,
  maskSensitiveProjectDataForDM,
  maskSensitiveCandidateDataForDM
};