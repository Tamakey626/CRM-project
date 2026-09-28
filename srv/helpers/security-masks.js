const cds = require("@sap/cds");
const { checkIsDMOnly, checkIsRMOnly, neutralizeFilter } = require('./cds-helpers');

/**
 * Technical internal helper to ensure data payloads are parsed as iterable matrix streams.
 * @param {Object|Array} data - Raw incoming context database stream payload
 * @returns {Array} Clean unified array schema
 */
const _ensureArray = (data) => Array.isArray(data) ? data : [data];

/**
 * Technical internal helper to validate an isolated Resource Manager role bounds.
 * @param {Object} req - SAP CAP native request context matrix
 * @returns {Boolean} Pure restriction state criteria
 */
const _isRestrictedRM = (req) => req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin");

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
 * Applies dynamic CQN scope filtering on Position read streams for Resource Managers.
 * Neutralizes default status filters according to structural domain constraints.
 * @param {Object} req - SAP CAP native request context matrix
 */
function applyPositionReadScopeFilter(req) {
  if (_isRestrictedRM(req)) {
    req.query.where(`(responsible = '${req.user.id}' or exists accesses[employee.email = '${req.user.id}'] or departmentConfig.rmEmail = '${req.user.id}' or exists departmentConfig.stakeholders[email = '${req.user.id}']) and positionStatus != 'Draft'`);
  }

  if (req.query && req.query.SELECT && req.query.SELECT.where) {
    neutralizeFilter(req.query.SELECT.where, 'status');
  }
}

/**
 * Enforces strict deletion blocks on Position entities for unauthorized Resource Managers.
 * Logs security alerts to the telemetry subsystem.
 * @param {Object} req - SAP CAP native request context matrix
 */
function validatePositionDeletePermission(req) {
  if (_isRestrictedRM(req)) {
    const { getLogger } = require('../utils/logger-service');
    getLogger('auth').warn('Delete blocked: insufficient permissions', {
      userId: req.user.id,
      entity: 'Positions',
      payload: { attemptedId: req.data?.ID }
    });
    return req.error(403, "Forbidden.");
  }
}

/**
 * Validates project update request payloads against strict field-level authorization matrices.
 * Prevents unauthorized changes to core attributes from restricted management roles.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function validateProjectUpdatePermission(req) {
  if (req.user.is("Admin") || req.user.is("ProjectManager")) return;

  if (req.user.is("DeliveryManager")) {
    return req.error(403, "Delivery Managers cannot edit project details.");
  }

  if (req.user.is("ResourceManager")) {
    const { Projects } = cds.entities('my.hrms');
    const forbiddenFields = ["name", "description", "budget", "duration", "ownerEmail"];

    const dbProject = await SELECT.one.from(Projects).where({ ID: req.data.ID });
    if (!dbProject) return;

    for (const field of forbiddenFields) {
      if (field in req.data && req.data[field] !== dbProject[field]) {
        return req.error(
          403,
          `You are not allowed to modify project field (${field}). Only a Project Manager can do this.`
        );
      }
    }
  }
}

/**
 * Injects context accessibility flags into project records for Resource Managers.
 * @param {Object|Array} data - Project entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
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
  applyPositionReadScopeFilter,
  validatePositionDeletePermission,
  validateProjectUpdatePermission,
  maskProjectControlFlagsForRM,
  maskCandidateDataForRM
};