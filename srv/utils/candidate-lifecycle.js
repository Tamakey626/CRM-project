const cds = require("@sap/cds");
const { getLogger } = require('./logger-service');
const LOG = getLogger('candidate-flow');

/**
 * Decoupled Action: Processes original candidate approval sequence, updates
 * parent position lifecycle state, and triggers notification frames.
 */
async function approveCandidate(req) {
  const { Candidates, Positions, Projects, Employees } = cds.entities('my.hrms');
  const candidateId = req.params[req.params.length - 1].ID;
  const tx = cds.tx(req);

  const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID", "employee_ID").where({ ID: candidateId }));
  if (!candidate) return req.error(404, "Candidate not found");

  let projectId = null;
  if (candidate.position_ID) {
    const PosEntity = req.target.name.includes('drafts') ? Positions.drafts : Positions;
    const pos = await tx.run(SELECT.one.from(PosEntity).columns("project_ID").where({ ID: candidate.position_ID }));
    if (pos) projectId = pos.project_ID;
  }

  const approvedInPos = await tx.run(SELECT.from(Candidates).where({ position_ID: candidate.position_ID, status: "Approved" }));
  if (approvedInPos.length >= 2) {
    return req.error(400, "This position is already filled with 2 candidates.");
  }

  await tx.run(UPDATE(req.target).set({ status: "Approved" }).where({ ID: candidateId }));

  await UPDATE(Positions)
    .set({ status: "Filled" })
    .where({ ID: candidate.position_ID });

  if (projectId) {
    const { autoUpdateProjectStatus } = require('./project-calculators');
    const proj = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    const pos = await tx.run(SELECT.one.from(Positions).where({ ID: candidate.position_ID }));
    await autoUpdateProjectStatus(projectId, req);
    const emp = await tx.run(SELECT.one.from(Employees).where({ ID: candidate.employee_ID }));

    if (proj && pos && emp) {
      const { sendCandidateApprovedNotification } = require('../notifications');

      const hasGoogleId = 'googleId' in Employees.elements;
      let rmGoogleId = null;
      let pmGoogleId = null;

      if (hasGoogleId) {
        const rmEmp = await cds.db.run(SELECT.one.from(Employees).columns("googleId").where({ email: pos.responsible }));
        if (rmEmp) rmGoogleId = rmEmp.googleId;
        const pmEmp = await cds.db.run(SELECT.one.from(Employees).columns("googleId").where({ email: proj.ownerEmail }));
        if (pmEmp) pmGoogleId = pmEmp.googleId;
      }

      sendCandidateApprovedNotification(
        pos.responsible,
        proj.ownerEmail,
        emp,
        pos,
        proj,
        rmGoogleId,
        pmGoogleId
      ).catch(err => LOG.error('Failed to send candidate approved notification', {
          payload: { candidateId, positionId: candidate.position_ID },
          reason: err.message
      }));
    }


    await tx.run(UPDATE(Projects)
        .set({ modifiedAt: new Date().toISOString() })
        .where({ ID: projectId }));

    req.info("Candidate approved successfully.");
        LOG.info('Candidate approved', {
        entity: 'Candidates',
        payload: { candidateId, positionId: candidate.position_ID, projectId }
    });

    if (global.io) {
      global.io.emit('data_updated');
    }
    return await tx.run(SELECT.one.from(req.target).where({ ID: candidateId }));
  }
}

/**
 * Decoupled Action: Processes original candidate rejection constraint layout.
 */
async function rejectCandidate(req) {
  const {Positions, Projects, Employees } = cds.entities('my.hrms');
  const candidateId = req.params[req.params.length - 1].ID;
  const { reason } = req.data;

  if (!reason || reason.trim() === "") {
    return req.error(400, "A rejection reason is required.");
  }

  const tx = cds.tx(req);

  const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID", "employee_ID").where({ ID: candidateId }));
  let projectId = null;

  if (candidate && candidate.position_ID) {
    const PosEntity = req.target.name.includes('drafts') ? Positions.drafts : Positions;
    const pos = await tx.run(SELECT.one.from(PosEntity).columns("project_ID").where({ ID: candidate.position_ID }));
    if (pos) projectId = pos.project_ID;
  }

  await tx.run(UPDATE(req.target)
    .set({ status: "Rejected", rejectReason: reason })
    .where({ ID: candidateId })
  );

  if (candidate && candidate.position_ID) {
    const { checkAndRevertPositionStatus } = require('../helpers/cds-helpers');
    await checkAndRevertPositionStatus(candidate.position_ID, tx);

    const pos = await tx.run(SELECT.one.from(Positions).where({ ID: candidate.position_ID }));
    const proj = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    const emp = await tx.run(SELECT.one.from(Employees).where({ ID: candidate.employee_ID }));

    if (pos && proj && emp) {
      const { sendCandidateRejectedNotification } = require('../notifications');
      const rmEmp = await tx.run(SELECT.one.from(Employees).where({ email: pos.responsible }));
      sendCandidateRejectedNotification(
        pos.responsible,
        reason,
        emp,
        pos,
        proj,
        rmEmp ? rmEmp.googleId : null
      ).catch(err => LOG.error('Failed to send candidate rejected notification', {
        payload: { candidateId, positionId: candidate.position_ID },
        reason: err.message
      }));
    }
  }

  if (projectId) {
    const { autoUpdateProjectStatus } = require('./project-calculators');
    await autoUpdateProjectStatus(projectId, req);

    await tx.run(UPDATE(Projects)
        .set({ modifiedAt: new Date().toISOString() })
        .where({ ID: projectId }));

    return await tx.run(SELECT.one.from(req.target).where({ ID: candidateId }));
  }

  req.info("Candidate rejected. Reason saved.");
  LOG.info('Candidate rejected', {
    entity: 'Candidates',
    payload: { candidateId, positionId: candidate.position_ID, projectId, reason }
  });
}

module.exports = {
  approveCandidate,
  rejectCandidate
};