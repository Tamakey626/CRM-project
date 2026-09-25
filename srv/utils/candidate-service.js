const cds = require("@sap/cds");
const { getLogger } = require('./logger-service');
const LOG_CANDIDATE = getLogger('candidate-flow');

/**
 * Notifies the project PM in Google Chat that an RM proposed a candidate.
 * Runs after commit, so it reads active entities in its own transaction.
 */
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
    payload: {
      params: req.params,
      data: req.data,
      target: req.target?.name,
      userId: req.user?.id
    }
  });
  const { Positions, Candidates } = cds.entities('my.hrms');
  const tx = cds.tx(req);

  const posId = (req.params && req.params.length > 0) ? req.params[req.params.length - 1].ID : req.data.position_ID;
  if (!posId) return req.error(400, "Position ID is missing");

  const isDraft = req.target?.name?.includes('drafts') || req.context?.event?.includes('drafts');
  const PosEntity = isDraft ? cds.entities('my.hrms').Positions.drafts : Positions;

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

  const insertedCandidate = await tx.run(
    SELECT.one.from(Candidates).where({ ID: candId })
  );
  console.debug("[CandidateFlow] candidate inserted", {
    candidateId: candId,
    positionId: posId,
    employeeId: employee_ID,
    status: insertedCandidate?.status,
    isActive: insertedCandidate?.IsActiveEntity
  });

  await tx.run(UPDATE(Positions).set({ status: "In review" }).where({ ID: posId }));

  const { autoUpdateProjectStatus } = require('./project-calculators');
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
  const candidateId = req.params?.at(-1)?.ID || req.data.ID;
  if (!candidateId) return req.error(400, "Candidate ID not found");

  const data = await SELECT.one.from(Candidates)
    .columns('employee.profileLink')
    .where({ ID: candidateId });

  const link = data?.employee?.profileLink;

  if (link) {
    req.info(`HRM Link: ${link}`);
  } else {
    req.warn('Warning: profileLink is missing for this employee');
  }
}

module.exports = {
  proposeNewCandidate,
  processCandidateHrmProfileLink
};
