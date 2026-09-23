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

/**
 * Applies dynamic CQN scope filtering on Position read streams for Resource Managers.
 * Neutralizes default status filters according to structural domain constraints.
 * @param {Object} req - SAP CAP native request context matrix
 */
function applyPositionReadScopeFilter(req) {
  const { neutralizeFilter } = require('./cds-helpers');

  if (req.query && req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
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
  if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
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
  // 1. Administrators and Project Managers bypass structural restrictions
  if (req.user.is("Admin") || req.user.is("ProjectManager")) return;
  
  if (req.user.is("DeliveryManager")) {
    return req.error(403, "Delivery Managers cannot edit project details.");
  }

  // 2. Enforce explicit attribute protection for Resource Managers
  if (req.user.is("ResourceManager")) {
    const { Projects } = cds.entities('my.hrms');
    const forbiddenFields = [
      "name",
      "description",
      "budget",
      "duration",
      "ownerEmail",
    ];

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

module.exports = {
  maskSensitivePositionDataForDM,
  maskSensitiveProjectDataForDM,
  maskSensitiveCandidateDataForDM,
  applyPositionReadScopeFilter,
  validatePositionDeletePermission,
  validateProjectUpdatePermission
};