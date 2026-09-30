const cds = require("@sap/cds");

function neutralizeFilter(where, fieldName) {
  if (!Array.isArray(where)) return;
  for (let i = 0; i < where.length; i++) {
    let token = where[i];
    if (token && token.xpr) {
      neutralizeFilter(token.xpr, fieldName);
    } else if (token && token.ref && token.ref[0] === fieldName) {
      where[i] = { val: 1 };
      if (where[i+1]) where[i+1] = '=';
      if (where[i+2]) where[i+2] = { val: 1 };
      i += 2;
    }
  }
}

function calculateDurationInMonths(startStr, endStr) {
  const start = new Date(startStr);
  const end = new Date(endStr);
  let months = (end.getFullYear() - start.getFullYear()) * 12;
  months -= start.getMonth();
  months += end.getMonth();
  if (end.getDate() >= start.getDate()) {
    months += 1;
  }
  return months <= 0 ? 1 : months;
}

const checkIsRMOnly = (req) => {
  if (!req || !req.user) return false;
  return req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin");
};

const checkIsDMOnly = (req) => {
  if (!req || !req.user) return false;
  return req.user.is("DeliveryManager") && !req.user.is("ProjectManager") && !req.user.is("Admin");
};

async function checkAndRevertPositionStatus(positionId, tx) {
  const { Candidates, Positions } = cds.entities('my.hrms');
  const cands = await tx.run(SELECT.from(Candidates).where({ position_ID: positionId }));

  const hasApproved = cands.some(c => c.status === "Approved");
  const hasProposed = cands.some(c => c.status === "Proposed");

  let targetStatus = "Open";
  if (hasApproved) targetStatus = "Filled";
  else if (hasProposed) targetStatus = "In review";

  const pos = await tx.run(SELECT.one.from(Positions).columns('status').where({ ID: positionId }));

  if (pos && pos.status !== 'Draft' && pos.status !== targetStatus) {
    await tx.run(UPDATE(Positions).set({ status: targetStatus }).where({ ID: positionId }));
  }
}

async function checkAndWithdrawCandidateFromOtherProjects(candId, req) {
  const tx = cds.tx(req);
  const { Candidates, Positions } = cds.entities('my.hrms');

  const approvedCand = await tx.run(SELECT.one.from(Candidates).where({ ID: candId }));
  if (!approvedCand || !approvedCand.employee_ID || !approvedCand.position_ID) return;

  const approvedPos = await tx.run(SELECT.one.from(Positions).where({ ID: approvedCand.position_ID }));
  if (!approvedPos || !approvedPos.project_ID) return;

  const otherProposedCands = await tx.run(
    SELECT.from(Candidates).where({ employee_ID: approvedCand.employee_ID, status: 'Proposed' })
  );

  for (const cand of otherProposedCands) {
    if (cand.ID === candId) continue;
    const pos = await tx.run(SELECT.one.from(Positions).where({ ID: cand.position_ID }));
    if (pos && pos.project_ID !== approvedPos.project_ID) {
      await tx.run(
        UPDATE(Candidates)
          .set({ status: 'Withdrawn', rejectReason: 'Hired on another project' })
          .where({ ID: cand.ID })
      );
    }
  }
}

/**
 * Validates system administrator assignments to prevent duplication and role overlaps.
 * @param {Object} req - SAP CAP request context matrix
 */
async function validateSystemAdminAssignment(req) {
  const { employee_ID, ID } = req.data;
  if (!employee_ID) return;

  const { SystemAdmins, Employees } = cds.entities('my.hrms');

  const emp = await SELECT.one.from(Employees).where({ ID: employee_ID });
  if (emp && emp.isAdmin) {
    return req.error(
      400,
      "This employee already possesses default administrator privileges from HRM.",
      "in/employee_ID"
    );
  }

  const existing = await SELECT.one.from(SystemAdmins).where({
    employee_ID: employee_ID,
    ID: { '!=': ID }
  });

  if (existing) {
    return req.error(
      400,
      "This employee has already been added to the system administrators registry.",
      "in/employee_ID"
    );
  }
}

/**
 * Resolves available departments for the selector based on user roles and organizational boundaries.
 * @param {Object} req - SAP CAP native request context matrix
 * @returns {Promise<Array>} List of distinct department names
 */
async function resolveAvailableDepartments(req) {
  const user = req.user;
  const userEmail = user.id;

  if (user.is("Admin")) {
    const allDepts = await cds.db.run(
      SELECT.distinct.from("my.hrms.DepartmentStakeholders").columns("department") 
    );
    return allDepts.map(d => d.department).filter(Boolean);
  }

  if (user.is("ResourceManager")) {
    const rmDepts = await cds.db.run(
      SELECT.from("my.hrms.DepartmentStakeholders")
        .columns("department")
        .where({ rmEmail: userEmail })
    );

    return rmDepts.map(d => d.department).filter(Boolean);
  }

  return [];
}

/**
 * Safely extracts unique entity ID from either parameter array or data payload context
 * @param {object} req - SAP CAP native request context matrix
 * @returns {string|null} Resolved unique record identifier
 */
function extractRequestContextId(req) {
  if (!req) return null;
  return req.params?.at(-1)?.ID || req.data?.ID || null;
}

/**
 * Dynamically resolves and attaches photo urls for entities with an employee relation
 * @param {Array} entities - Array of entity records
 * @param {Object} req - SAP CAP native request context
 * @param {Function} photoPathFn - HRM photo path routing builder
 */
async function attachEmployeePhotoUrls(entities, req, photoPathFn) {
  const columns = req.query?.SELECT?.columns;
  const wantsPhoto = !columns || columns.some(col => col === '*' || col.ref?.[0] === 'photoUrl');
  const withPhoto = wantsPhoto ? entities.filter(e => e && e.ID) : [];

  if (!withPhoto.length) return;

  const rows = await SELECT.from('my.hrms.Candidates')
    .columns('ID', 'employee_ID', 'employee.photoFile as photoFile')
    .where({ ID: { in: withPhoto.map(c => c.ID) } });

  const byId = new Map(rows.map(r => [r.ID, r]));
  for (const c of withPhoto) {
    const row = byId.get(c.ID);
    c.photoUrl = row?.photoFile ? photoPathFn(row.employee_ID) : null;
  }
}

module.exports = {
  neutralizeFilter,
  calculateDurationInMonths,
  checkIsRMOnly,
  checkIsDMOnly,
  checkAndRevertPositionStatus,
  checkAndWithdrawCandidateFromOtherProjects,
  validateSystemAdminAssignment,
  resolveAvailableDepartments,
  extractRequestContextId,
  attachEmployeePhotoUrls
};
