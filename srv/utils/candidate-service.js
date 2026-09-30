const cds = require("@sap/cds");
const { getLogger } = require('./logger-service');
const { extractRequestContextId } = require('../helpers/cds-helpers');
const { autoUpdateProjectStatus } = require('./project-calculators');

const LOG_CANDIDATE = getLogger('candidate-flow');

async function notifyPmAboutProposedCandidate(posId, projectId, employeeId) {
  if (!projectId) return;
  const { Positions, Projects, Employees } = cds.entities('my.hrms');

  const [pos, proj, emp] = await cds.db.tx(tx => Promise.all([
    tx.run(SELECT.one.from(Positions).where({ ID: posId })),
    tx.run(SELECT.one.from(Projects).where({ ID: projectId })),
    tx.run(SELECT.one.from(Employees).where({ ID: employeeId }))
  ]));
  if (!pos || !proj || !emp || !proj.ownerEmail) return;

  const { sendCandidateAddedNotification } = require('../notifications');
  await sendCandidateAddedNotification(proj.ownerEmail, emp, pos, proj);
}

/**
 * Proposes a new candidate for a position and logs action telemetry.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function proposeNewCandidate(req) {
  LOG_CANDIDATE.debug("addCandidate request processed", {
    payload: { params: req.params, data: req.data, target: req.target?.name, userId: req.user?.id }
  });

  const { Positions, Candidates } = cds.entities('my.hrms');
  const tx = cds.tx(req);

  const posId = req.params?.at(-1)?.ID || req.data.position_ID;
  if (!posId) return req.error(400, "Position ID is missing");

  const isDraft = req.target?.name?.includes('drafts') || req.context?.event?.includes('drafts');
  const PosEntity = isDraft ? Positions.drafts : Positions;

  let dbPos = await tx.run(SELECT.one.from(PosEntity).where({ ID: posId }));

  if (!dbPos && isDraft) {
    dbPos = await tx.run(SELECT.one.from(Positions).where({ ID: posId }));
  }

  if (!dbPos) return req.error(404, "Target position not found");

  LOG_CANDIDATE.debug("Target position resolved", { payload: { posId, isDraft, positionId: dbPos?.ID } });

  if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
    const currentUserId = (req.user.id || '').toLowerCase();
    const positionOwnerId = (dbPos.responsible || '').toLowerCase();

    if (positionOwnerId !== currentUserId) {
      return req.error(403, "Permission denied: You can only propose candidates to your own assigned positions.");
    }
  }

  const approvedCands = await tx.run(SELECT.from(Candidates).where({ position_ID: posId, status: "Approved" }));
  if (approvedCands.length >= 2) {
    return req.error(422, "Position is already filled (has an approved candidate).");
  }

  const { employee_ID, cost, startDate, endDate } = req.data;
  if (!employee_ID) return req.error(400, "Employee ID is required to propose a candidate.");

  const candId = cds.utils.uuid();
  const isActive = dbPos.IsActiveEntity ?? true;

  await tx.run(INSERT.into(Candidates).entries({
    ID: candId,
    IsActiveEntity: isActive,
    position_ID: posId,
    employee_ID: employee_ID,
    status: "Proposed",
    cost: parseFloat(cost) || 0,
    startDate: startDate || null,
    endDate: endDate || null
  }));

  const insertedCandidate = await tx.run(SELECT.one.from(Candidates).where({ ID: candId }));

  console.debug("[CandidateFlow] candidate inserted", {
    candidateId: candId,
    positionId: posId,
    employeeId: employee_ID,
    status: insertedCandidate?.status,
    isActive: insertedCandidate?.IsActiveEntity
  });

  await tx.run(UPDATE(Positions).set({ status: "In review" }).where({ ID: posId }));

  if (dbPos.project_ID) {
    await autoUpdateProjectStatus(dbPos.project_ID, req);
  }

  req.on("succeeded", () => {
    console.debug("[CandidateFlow] candidate committed", {
      candidateId: candId,
      projectId: dbPos.project_ID,
      emittedDataUpdated: Boolean(global.io)
    });
    if (global.io) global.io.emit("data_updated");

    notifyPmAboutProposedCandidate(posId, dbPos.project_ID, employee_ID)
      .catch(err => LOG_CANDIDATE.error('Failed to send candidate added notification', {
        payload: { candidateId: candId, positionId: posId },
        reason: err.message
      }));
  });

  req.info("Candidate successfully proposed and set to In review status!");
  return await tx.run(SELECT.one.from(Candidates).where({ ID: candId }));
}

/**
 * Resolves and logs the external HRM profile redirection link for a specific candidate entry.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function processCandidateHrmProfileLink(req) {
  const { Candidates } = cds.entities('my.hrms');
  const candidateId = extractRequestContextId(req);
  if (!candidateId) return req.error(400, "Candidate ID not found");

  const data = await SELECT.one.from(Candidates).columns('employee.profileLink').where({ ID: candidateId });
  const link = data?.employee?.profileLink;

  if (link) {
    req.info(`HRM Link: ${link}`);
  } else {
    req.warn('Warning: profileLink is missing for this employee');
  }
}

/**
 * Fast inline editing of candidate financial costs and date boundaries.
 * @param {Object} req - SAP CAP native request context matrix
 * @returns {Promise<Object>} Updated candidate entry row for Fiori SideEffects
 */
async function processQuickCandidateInlineEdit(req) {
  const { Candidates } = cds.entities('my.hrms');
  const rowId = extractRequestContextId(req);
  const { cost, startDate, endDate } = req.data;
  const safeCost = parseFloat(cost) || 0;

  await UPDATE(Candidates).set({ cost: safeCost, startDate: startDate, endDate: endDate }).where({ ID: rowId });

  req.info("Candidate details updated successfully!");
  return await SELECT.one.from(Candidates).where({ ID: rowId });
}

/**
 * Programmatically removes a candidate from a position and cascades project status updates.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function processCandidateRemoval(req) {
  const { Positions, Candidates } = cds.entities('my.hrms');
  const candidateId = extractRequestContextId(req);
  const candidate = await SELECT.one.from(Candidates).where({ ID: candidateId });
  if (!candidate) return req.error(404, "Candidate not found.");

  const posId = candidate.position_ID;
  await DELETE.from(Candidates).where({ ID: candidateId });

  if (posId) {
    const pos = await SELECT.one.from(Positions).where({ ID: posId });
    if (pos && pos.project_ID) {
      await autoUpdateProjectStatus(pos.project_ID, req);
    }
  }

  req.info("Candidate removed from the position.");
}

/**
 * Validates candidate draft updates by comparing employee and position locations.
 * Emits soft warnings on UI and data telemetry updates via web-sockets upon mismatch.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function processCandidateDraftUpdateValidation(req) {
  const { cost, employee_ID } = req.data;
  if (cost === undefined && employee_ID === undefined) return;

  const candId = extractRequestContextId(req);
  if (!candId) return;

  const tx = cds.tx(req);

  // Fix for N+1 problem
  const cand = await tx.run(
    SELECT.one.from(req.target)
      .columns(c => {
        c.employee_ID,
        c.position(p => {
          p.location
        })
      })
      .where({ ID: candId })
  );

  if (!cand || !cand.position) return;

  const targetEmployeeId = employee_ID || cand.employee_ID;
  if (!targetEmployeeId) return;

  const { Employees } = cds.entities('my.hrms');
  const emp = await tx.run(SELECT.one.from(Employees).where({ ID: targetEmployeeId }));
  if (!emp) return;

  const posLocation = cand.position.location;
  if (!posLocation || posLocation.toLowerCase() === 'any' || emp.location === posLocation) return;

  req.warn({
    message: `Employee location (${emp.location}) does not match project location (${posLocation})`,
    target: "employee_ID",
  });

  if (global.io) {
    global.io.emit("data_updated");
  }
}

/**
 * Orchestrates runtime transformations and data masking on candidate READ events
 * @param {Object|Array} data - Native DB result layer payload
 * @param {Object} req - SAP CAP native request context
 * @param {Function} checkIsRMOnly - Role verification helper
 * @param {Function} attachPhotosFn - Shared photo mapping helper from cds-helpers
 * @param {Function} photoPathFn - HRM photo path routing builder
 * @param {Function} maskCandidateDataFn - DM obfuscation interceptor
 */
async function processCandidatesReadExtensions(data, req, checkIsRMOnly, attachPhotosFn, photoPathFn, maskCandidateDataFn) {
  const isRMOnly = checkIsRMOnly(req);
  const cands = Array.isArray(data) ? data : [data];

  for (const c of cands) {
    c.isRM = isRMOnly;
  }

  await attachPhotosFn(cands, req, photoPathFn);

  maskCandidateDataFn(data, req);
}

module.exports = {
  proposeNewCandidate,
  processCandidateHrmProfileLink,
  processQuickCandidateInlineEdit,
  processCandidateRemoval,
  processCandidateDraftUpdateValidation,
  processCandidatesReadExtensions
};