const cds = require('@sap/cds');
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

module.exports = {
  maskSensitivePositionDataForDM
};
