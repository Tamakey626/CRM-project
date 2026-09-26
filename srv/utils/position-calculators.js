const cds = require("@sap/cds");
const { getLogger } = require('./logger-service');
const LOG = getLogger('positions-calculators');
const { checkIsRMOnly } = require("../helpers/cds-helpers");
const { maskSensitivePositionDataForDM } = require('../helpers/security-masks');


/**
 * Computes runtime metrics and UI criticality extensions for position data streams.
 * Handles sensitive financial field obfuscation if the requesting context is isolated to DM.
 * @param {Object|Array} data - Raw position entity records from database stream
 * @param {Object} req - SAP CAP native request context matrix
 */
async function computePositionsRuntimeExtensions(data, req) {

    if (!req.target || !req.target.name || !req.target.name.includes('Positions')) return;

    const { PositionMonthlyFinance, Candidates, Positions } = cds.entities("HRService");
    const isRMOnly = checkIsRMOnly(req);

    const positions = Array.isArray(data) ? data : [data];
    const posIds = positions.map(p => p.ID).filter(Boolean);

    if (posIds.length === 0) return;

    maskSensitivePositionDataForDM(data, req);

    // 1. Concurrent highly-optimized relational data fetch
    const allFinance = await SELECT.from(PositionMonthlyFinance).where({ position_ID: { in: posIds } });
    const financeByPosition = Object.groupBy(allFinance, f => f.position_ID);

    const CandEntity = req.target.name === "HRService.Positions.drafts" ? Candidates.drafts : Candidates;
    const allCandidates = await SELECT.from(CandEntity)
        .columns('position_ID', 'status')
        .where({ position_ID: { in: posIds } });
    const candsByPos = Object.groupBy(allCandidates, c => c.position_ID);

    const PosEntity = req.target.name === "HRService.Positions.drafts" ? Positions.drafts : Positions;
    const dbPositions = await cds.tx(req).run(
        SELECT.from(PosEntity)
            .columns('ID', 'status')
            .where({ ID: { in: posIds } })
    );
    const statusMap = new Map(dbPositions.map(p => [p.ID, p.status]));

    // 2. Linear O(N) mutation lifecycle mapping sequence
    for (const pos of positions) {
        if (!pos.ID) continue;

        pos.isRM = isRMOnly;
        pos.editControl = isRMOnly ? 1 : 3;

        const posCandidates = candsByPos[pos.ID] || [];
        const isOccupied = posCandidates.some(c => c.status === 'Approved');
        const hasProposed = posCandidates.some(c => c.status === 'Proposed');
        const realStatus = statusMap.get(pos.ID) || 'Draft';

        // Evaluate dynamic lifecycle status state machine
        if (isOccupied) {
            pos.positionStatus = 'Filled';
            pos.criticality = 3;
            pos.isActionEnabled = false;
        } else if (hasProposed) {
            pos.positionStatus = realStatus === 'Draft' ? 'Draft' : 'In review';
            pos.isActionEnabled = (pos.positionStatus === 'Open' || pos.positionStatus === 'In review' || pos.positionStatus === 'Draft');
        } else {
            pos.positionStatus = realStatus === 'Draft' ? 'Draft' : 'Open';
            pos.isActionEnabled = (pos.positionStatus === 'Open' || pos.positionStatus === 'Draft');
        }

        // Aggregate financial performance targets
        const finance = financeByPosition[pos.ID] || [];
        const calcPaid = finance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
        const calcWorked = finance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
        const calcNetProfit = finance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);

        pos.totalPaid = parseFloat(calcPaid.toFixed(2));
        pos.totalWorked = parseFloat(calcWorked.toFixed(2));
        pos.totalNetProfit = parseFloat(calcNetProfit.toFixed(2));

        // Evaluate Fiori Elements explicit button controls
        if (realStatus === 'Cancelled') {
            pos.positionStatus = 'Cancelled';
            pos.criticality = 0;
            pos.isActionEnabled = false;
            pos.isDeletable = false;
            pos.isCancelPositionEnabled = false;
        } else {
            if (realStatus === 'Draft' || (realStatus === 'Open' && posCandidates.length === 0)) {
                pos.isDeletable = true;
                pos.isCancelPositionEnabled = false;
            } else {
                pos.isDeletable = false;
                pos.isCancelPositionEnabled = true;
            }
        }
    }
}

/**
 * Safely cancels a specific resource request position, cascades rejection statuses
 * to proposed candidates, clamps active bounds, clears future financials, and triggers hooks.
 */
async function processPositionCancellation(req) {
  if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
    LOG.warn('Unauthorized position cancellation attempt', {
            entity: 'Positions',
            payload: { userId: req.user?.id }
        });
    return req.error(403, "Only Project Manager or Admin can cancel positions.");
  }
    const posId = (req.params && req.params.length > 0) ? req.params[req.params.length - 1].ID : req.data.ID;
    if (!posId) return req.error(400, "Position ID is missing");

    const tx = cds.tx(req);
    const { Positions, Candidates, PositionMonthlyFinance, Projects } = cds.entities('my.hrms');

    try{
      const pos = await tx.run(SELECT.one.from(Positions).where({ ID: posId }));
      if (!pos) {
              LOG.warn('Cancel requested for non-existing position', { entity: 'Positions', payload: { posId } });
              return req.error(404, "Position not found");
          }
      if (pos.status === 'Cancelled') return req.info("Position is already cancelled.");

      const cands = await tx.run(SELECT.from(Candidates).where({ position_ID: posId }));
      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      const currentMonthStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

      // 1. Cascade rejections to associated candidate pools
      for (const cand of cands) {
          if (cand.status === 'Proposed') {
              await tx.run(UPDATE(Candidates).set({ status: 'Rejected', rejectReason: 'Position cancelled' }).where({ ID: cand.ID }));
          } else if (cand.status === 'Approved') {
              await tx.run(UPDATE(Candidates).set({ endDate: todayStr }).where({ ID: cand.ID }));
          }
      }

      // 2. Wipe structural financial performance forecasts for subsequent months
      const finances = await tx.run(SELECT.from(PositionMonthlyFinance).where({ position_ID: posId }));
      for (const fin of finances) {
          if (fin.month > currentMonthStr) {
              await tx.run(UPDATE(PositionMonthlyFinance).set({ paid: 0, worked: 0, netProfit: 0 }).where({ ID: fin.ID }));
          }
      }

      // 3. Commit explicit terminal lifecycle state
      await tx.run(UPDATE(Positions).set({ status: 'Cancelled' }).where({ ID: posId }));

      // 4. Fire cross-entity project side effects and flush websockets
      if (pos.project_ID) {
          const { autoUpdateProjectStatus } = require('./project-calculators');
          await autoUpdateProjectStatus(pos.project_ID, req);
          await tx.run(UPDATE(Projects).set({ modifiedAt: today.toISOString() }).where({ ID: pos.project_ID }));
          if (global.io) global.io.emit('data_updated');
      }

      LOG.info('Position cancelled successfully', {
              entity: 'Positions',
              payload: { posId, projectId: pos.project_ID, affectedCandidatesCount: cands.length }
          });

      req.info("Position successfully cancelled.");
      return await tx.run(SELECT.one.from(req.target).where({ ID: posId }));
    } catch (err) {
        LOG.error('Failed to cancel position', {
            entity: 'Positions',
            payload: { posId },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

/**
 * Internal Helper: Buffers and dispatches grouped email and Google Chat
 * notifications safely using cds.spawn to avoid closed transaction traps.
 */
function _bufferAndDispatchNotifications(req, pos, proj, Employees) {
  req.context._emailQueue = req.context._emailQueue || new Map();
  const key = `${pos.responsible}|${proj.ID}`;

  // 1. Initialize buffered layout bucket for target RM if missing
  if (!req.context._emailQueue.has(key)) {
    req.context._emailQueue.set(key, {
      rmEmail: pos.responsible,
      project: proj,
      positions: []
    });
  }

  // 2. Queue position context snapshot
  req.context._emailQueue.get(key).positions.push(pos);

  // 3. Defer processing using cds.spawn to handle asynchronous decoupled DB contexts
  if (!req.context._emailTimeout) {
    const { sendGroupedEmailNotification, sendProjectChatNotification } = require('../notifications');

    req.context._emailTimeout = setTimeout(() => {
      const groups = Array.from(req.context._emailQueue.values());
      req.context._emailQueue.clear();
      delete req.context._emailTimeout;

     cds.spawn({ every: 0 }, async (tx) => {
        const chatProjects = new Map();

        for (const group of groups) {
          // Safe dispatch async email sequence
          sendGroupedEmailNotification(group.rmEmail, group.positions, group.project)
            .catch(err => LOG.error('Grouped email notification failed', {
                            entity: 'Positions',
                            payload: { rmEmail: group.rmEmail, projectId: group.project.ID },
                            reason: err.message,
                            stack: err.stack
                        }));

          // Aggregate structural metadata layouts for combined Google Chat message
          if (!chatProjects.has(group.project.ID)) {
            chatProjects.set(group.project.ID, { project: group.project, rmGroups: [] });
          }

          const hasGoogleId = 'googleId' in Employees.elements;
          let rmGoogleId = null;

          if (hasGoogleId) {
            const rmEmp = await tx.run(SELECT.one.from(Employees).columns("googleId").where({ email: group.rmEmail }));
            if (rmEmp) rmGoogleId = rmEmp.googleId;
          }

          chatProjects.get(group.project.ID).rmGroups.push({
            rmEmail: group.rmEmail,
            rmGoogleId: rmGoogleId,
            positions: group.positions
          });
        }

        // Safe dispatch combined Google Chat adaptive logs
        for (const chatData of chatProjects.values()) {
          sendProjectChatNotification(chatData.project, chatData.rmGroups)
            .catch(err => LOG.error('Google Chat notification cascade failed', {
                            entity: 'Projects',
                            payload: { projectId: chatData.project.ID },
                            reason: err.message,
                            stack: err.stack
                        }));
        }
      });
    }, 500);
  }
}

/**
 * Core Export: Processes position request routing, evaluates target lifecycle states (Open/Filled/In review),
 * triggers cascaded project rollups, and buffers bulk notification event frames.
 */
async function processPositionRequest(req) {
    const posId = (req.params && req.params.length > 0) ? req.params[req.params.length - 1].ID : req.data.ID;
    if (!posId) return req.error(400, "Position ID is missing");

    const { Candidates, Positions, Projects, Employees } = cds.entities('my.hrms');
    const tx = cds.tx(req);

    try {
        const approvedCands = await tx.run(SELECT.from(Candidates).where({ position_ID: posId, status: "Approved" }));
        const proposedCands = await tx.run(SELECT.from(Candidates).where({ position_ID: posId, status: "Proposed" }));

        let targetStatus = "Open";
        if (approvedCands.length > 0) targetStatus = "Filled";
        else if (proposedCands.length > 0) targetStatus = "In review";

        await tx.run(UPDATE(Positions).with({ status: targetStatus }).where({ ID: posId }));

        const pos = await tx.run(SELECT.one.from(Positions).where({ ID: posId }));
        if (pos && pos.project_ID) {
            const { autoUpdateProjectStatus } = require('./project-calculators');
            await autoUpdateProjectStatus(pos.project_ID, req);

            const proj = await tx.run(SELECT.one.from(Projects).where({ ID: pos.project_ID }));
            if (proj && pos.responsible) {
                _bufferAndDispatchNotifications(req, pos, proj, Employees);
            }
        }

        LOG.info('Position request processed', {
            entity: 'Positions',
            payload: { posId, targetStatus, projectId: pos?.project_ID }
        });

        req.info(`Request sent! Position status updated to ${targetStatus}.`);
    } catch (err) {
        LOG.error('Failed to process position request', {
            entity: 'Positions',
            payload: { posId },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

/**
 * Core Export: Processes bound action to programmatically append a new position blueprint
 * along with 12 structured monthly finance slots for the current calendar year.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function proposeNewPosition(req) {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
        LOG.warn('Unauthorized position proposal attempt', {
            entity: 'Positions',
            payload: { userId: req.user?.id }
        });
        return req.error(403, "Only Project Manager or Admin can add new positions.");
    }
    const { Positions } = cds.entities('my.hrms');
    const tx = cds.tx(req);

    try {
        const proj = await tx.run(SELECT.one.from(req.subject));
        if (!proj) return req.error(404, "Project not found");

        const { title, tasks, requirements, notes, location, responsible, stack, grade, startDate, endDate } = req.data;

        if (!title || !responsible) {
            return req.error(400, "Please provide a Title and assign a Responsible RM.");
        }

        if (proj.ownerEmail !== req.user.id && !req.user.is("Admin")) {
            LOG.warn('Position creation forbidden: not project owner', {
                entity: 'Positions',
                payload: { projectId: proj.ID, ownerEmail: proj.ownerEmail, userId: req.user.id }
            });
            return req.error(403, "You can only add positions to your own projects.");
        }

        const isActive = proj.IsActiveEntity;
        const monthlyEntries = [];
        const currentYear = new Date().getFullYear();

        for (let i = 1; i <= 12; i++) {
            const monthStr = String(i).padStart(2, "0");
            monthlyEntries.push({
                ID: cds.utils.uuid(),
                IsActiveEntity: isActive,
                month: `${currentYear}-${monthStr}`,
                paid: 0.0,
                worked: 0.0,
                netProfit: 0.0,
            });
        }

        const posDept = await tx.run(SELECT.one.from('my.hrms.PositionDepartments').where({ positionTitle: title }));
        const deptId = posDept ? posDept.defaultDepartment_ID : null;
        const posId = cds.utils.uuid();

        await tx.run(INSERT.into(Positions).entries({
            ID: posId,
            IsActiveEntity: isActive,
            project: { ID: proj.ID },
            title: title,
            department_ID: posDept ? posDept.ID : null,
            departmentConfig_ID: deptId,
            tasks: tasks,
            requirements: requirements,
            notes: notes,
            location: location || "any",
            responsible: responsible,
            stack: stack || "",
            grade: grade || "",
            status: "Draft",
            monthlyFinance: monthlyEntries,
            startDate: startDate,
            endDate: endDate
        }));

        const { autoUpdateProjectStatus } = require('./project-calculators');
        await autoUpdateProjectStatus(proj.ID, req);

        LOG.info('Position created with monthly finance schedule', {
            entity: 'Positions',
            payload: { posId, projectId: proj.ID, title, responsible }
        });

        req.info("Position successfully added with monthly finance schedule!");
    } catch (err) {
        LOG.error('Failed to propose new position', {
            entity: 'Positions',
            payload: { projectId: req.data?.project_ID, title: req.data?.title },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

async function processPositionUpdateValidation(req) {
    const srv = req.sharedContext?.service || await cds.connect.to('HRService');
    const { Positions } = srv.entities;

    if (req.user.is("Admin") || req.user.is("ProjectManager")) return;

    if (req.user.is("ResourceManager")) {
        const posId = req.data.ID;
        if (!posId) return;

        const dbPos = await SELECT.one.from(Positions).where({ ID: posId });
        if (!dbPos) return;

        let hasAccess = (dbPos.responsible === req.user.id);

        if (!hasAccess) {
            const { PositionAccesses, Employees } = srv.entities;
            const emp = await SELECT.one.from(Employees).where({ email: req.user.id });
            if (emp) {
                const accessRecord = await SELECT.one.from(PositionAccesses).where({ position_ID: posId, employee_ID: emp.ID });
                if (accessRecord) hasAccess = true;
            }
        }

        if (!hasAccess) {
            LOG.warn('Position edit blocked: insufficient permissions', {
                entity: 'Positions',
                payload: { posId, userId: req.user.id }
            });
            return req.error(
                403,
                "You cannot edit this position because you are not its responsible manager and you have not been granted access."
            );
        }

        const forbiddenFields = ["title", "tasks", "requirements", "notes", "responsible"];
        for (let field of forbiddenFields) {
            if (field in req.data && req.data[field] !== dbPos[field]) {
                LOG.warn('Forbidden position field edit attempt', {
                    entity: 'Positions',
                    payload: { posId, field, userId: req.user.id }
                });
                return req.error(
                    403,
                    "You do not have permission to change the title, description, or responsible manager of this position."
                );
            }
        }
    }
}

/**
 * Processes the formal cancellation of a resource request, rolls back the position 
 * status to Draft if safe, and triggers project lifecycle state updates.
 * @param {Object} req - SAP CAP native request context matrix
 */
async function processPositionRequestCancellation(req) {
    const { Candidates, Positions } = cds.entities('my.hrms');
    const posId = req.params[req.params.length - 1].ID;

    try {
        const pos = await SELECT.one.from(Positions).where({ ID: posId });
        if (!pos) {
            LOG.warn('Request cancel targeted non-existent position', { entity: 'Positions', payload: { posId } });
            return req.error(404, "Position not found.");
        }

        const approvedCands = await SELECT.from(Candidates).where({ position_ID: posId, status: "Approved" });
        if (approvedCands.length > 0) {
            LOG.warn('Cannot revert position request: approved candidate exists', {
                entity: 'Positions',
                payload: { posId, approvedCandidatesCount: approvedCands.length }
            });
            return req.error(400, "Cannot revert position to Draft because it already has an approved candidate.");
        }

        await UPDATE(Positions).set({ status: "Draft" }).where({ ID: posId });

        if (pos.project_ID) {
            const { autoUpdateProjectStatus } = require('./project-calculators');
            await autoUpdateProjectStatus(pos.project_ID, req);
        }

        LOG.info('Position request reverted to Draft', {
            entity: 'Positions',
            payload: { posId, projectId: pos.project_ID }
        });

        req.info("Request canceled. Position status changed to Draft.");
    } catch (err) {
        LOG.error('Failed to cancel position request', {
            entity: 'Positions',
            payload: { posId },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

module.exports = {
    computePositionsRuntimeExtensions,
    processPositionCancellation,
    processPositionRequest,
    proposeNewPosition,
    processPositionUpdateValidation,
    processPositionRequestCancellation
};