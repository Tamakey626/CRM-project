const cds = require('@sap/cds');
const { getLogger } = require('./logger-service');

const LOG = getLogger('projects');
const { calculateDurationInMonths } = require('../helpers/cds-helpers');
const { parseChatSpaceId, chatSpaceUrl } = require('./chat-space');
const { formatSheetLabel } = require('./sheet-link');

/**
 * Recalculates analytical project financials and budget bounds during runtime READ hook context execution.
 */
async function computeProjectAnalytics(projects, req) {
    const { PositionMonthlyFinance, Candidates, Projects } = cds.entities;
    const isRMOnly = require('../helpers/cds-helpers').checkIsRMOnly(req);

    for (const project of projects) {
        if (project.googleSheetLink !== undefined) {
            project.googleSheetLabel = formatSheetLabel(project.googleSheetLink);
        }
        if (project.googleChatWebhook !== undefined) {
            project.googleChatSpaceUrl = chatSpaceUrl(project.googleChatWebhook);
        }
        project.isRM = isRMOnly;
        project.editControl = isRMOnly ? 1 : 3;
        project.usedBudget = 0;
        project.totalPaid = 0;
        project.totalWorked = 0;
        project.totalNetProfit = 0;
        project.profitCoefficient = 0.00;

        if (isRMOnly) {
            project.isSyncEnabled = false;
            project.isStartProjectEnabled = false;
        }
    }

    const projectIds = projects.map(p => p.ID).filter(Boolean);
    if (projectIds.length === 0) return;

    // 1. Resolve missing durations asynchronously
    const projectsMissingDuration = projects.filter(p => p.duration === undefined && !(p.startDate && p.endDate));
    if (projectsMissingDuration.length > 0) {
        const missingIds = projectsMissingDuration.map(p => p.ID);
        const dbProjs = await SELECT.from(Projects).where({ ID: { in: missingIds } }).columns('ID', 'startDate', 'endDate', 'duration');
        const dbProjsMap = new Map(dbProjs.map(p => [p.ID, p]));
        for (const p of projectsMissingDuration) {
            const dbP = dbProjsMap.get(p.ID);
            if (dbP) {
                p.duration = dbP.duration || calculateDurationInMonths(dbP.startDate, dbP.endDate);
            }
        }
    }

    // 2. Parallel optimized SQL group-by operations execution
    const [financeRows, candidateRows] = await Promise.all([
        SELECT.from(PositionMonthlyFinance)
            .columns('position.project_ID as project_ID', 'sum(paid) as totalPaid', 'sum(worked) as totalWorked', 'sum(netProfit) as totalNetProfit')
            .where({ 'position.project_ID': { in: projectIds } })
            .groupBy('position.project_ID'),
        SELECT.from(Candidates)
            .columns('position.project_ID as project_ID', 'sum(cost) as totalCost')
            .where({ 'position.project_ID': { in: projectIds }, status: 'Approved' })
            .groupBy('position.project_ID')
    ]);

    const finMap = new Map(financeRows.map(f => [f.project_ID, f]));
    const candMap = new Map(candidateRows.map(c => [c.project_ID, c]));

    // 3. Populate values in linear O(N) execution bound sequence
    for (const project of projects) {
        if (!project.ID) continue;

        const fin = finMap.get(project.ID);
        if (fin) {
            project.totalPaid = parseFloat((Number(fin.totalPaid) || 0).toFixed(2));
            project.totalWorked = parseFloat((Number(fin.totalWorked) || 0).toFixed(2));
            project.totalNetProfit = parseFloat((Number(fin.totalNetProfit) || 0).toFixed(2));
        }

        let currentDuration = project.duration || (project.startDate && project.endDate ? calculateDurationInMonths(project.startDate, project.endDate) : 0);
        const cand = candMap.get(project.ID);
        if (cand && currentDuration > 0) {
            project.usedBudget = parseFloat(((Number(cand.totalCost) || 0) * currentDuration).toFixed(2));
        }

        if (project.totalWorked > 0) {
            project.profitCoefficient = parseFloat((project.totalNetProfit / project.totalWorked).toFixed(2));
        }
    }
}

/**
 * State machine evaluator for operational project status updates.
 */
async function autoUpdateProjectStatus(projectId, req) {
    const { Projects, Positions, Candidates } = cds.entities('my.hrms');
    const tx = cds.tx(req);

    try {
        const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
        if (!project) {
            LOG.warn('Auto status update target project not found', {
                entity: 'Projects',
                payload: { projectId }
            });
            return;
        }

        const allPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
        const relevantPositions = allPositions.filter(p => p.status !== 'Cancelled');

        const allDrafts = relevantPositions.length > 0 && relevantPositions.every(p => p.status === 'Draft');
        if (relevantPositions.length === 0 || allDrafts) {
            if (project.status !== 'Draft') {
                await tx.run(UPDATE(Projects).set({ status: 'Draft' }).where({ ID: projectId }));
                LOG.info('Project status updated to Draft', {
                    entity: 'Projects',
                    payload: { projectId, previousStatus: project.status }
                });
            }
            return;
        }

        const activePositions = relevantPositions.filter(p => p.status !== 'Draft');
        const posIds = activePositions.map(p => p.ID);

        let approvedPosIds = new Set();
        if (posIds.length > 0) {
            const approvedCandidates = await tx.run(
                SELECT.from(Candidates).columns('position_ID').where({ position_ID: { in: posIds }, status: 'Approved' })
            );
            approvedPosIds = new Set(approvedCandidates.map(c => c.position_ID));
        }

        let hasOpen = false;
        let hasFilled = false;

        for (const pos of activePositions) {
            let effectiveStatus = pos.status;
            if (approvedPosIds.has(pos.ID)) effectiveStatus = 'Filled';

            if (effectiveStatus === 'Open' || effectiveStatus === 'In review') hasOpen = true;
            else if (effectiveStatus === 'Filled') hasFilled = true;
        }

        let newStatus = project.status;
        if (hasOpen) newStatus = 'OpenStaffing';
        else if (hasFilled) newStatus = project.isStarted ? 'Active' : 'ClosedStaffing';

        if (project.status !== newStatus && project.status !== 'Finished') {
            await tx.run(UPDATE(Projects).set({ status: newStatus }).where({ ID: projectId }));
            LOG.info('Project status auto-updated', {
                entity: 'Projects',
                payload: { projectId, oldStatus: project.status, newStatus }
            });
        }
    } catch (err) {
        LOG.error('Failed to auto-update project status', {
            entity: 'Projects',
            payload: { projectId },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

/**
 * Rolls up the earliest start date and latest end date from nested positions into the main project record.
 */
function rollupProjectDates(positions, reqData) {
    if (!positions || positions.length === 0) return;

    const startDates = [];
    const endDates = [];

    positions.forEach(pos => {
        if (pos.startDate) startDates.push(new Date(pos.startDate));
        if (pos.endDate) endDates.push(new Date(pos.endDate));
    });

    if (startDates.length > 0 && endDates.length > 0) {
        const startTimestamps = startDates.map(date => date.getTime());
        const endTimestamps = endDates.map(date => date.getTime());

        const minTimestamp = Math.min(...startTimestamps);
        const maxTimestamp = Math.max(...endTimestamps);

        reqData.startDate = new Date(minTimestamp).toISOString().split('T')[0];
        reqData.endDate = new Date(maxTimestamp).toISOString().split('T')[0];

        LOG.debug('Project date boundaries rolled up from positions', {
            entity: 'Projects',
            payload: { projectId: reqData.ID, startDate: reqData.startDate, endDate: reqData.endDate }
        });
    }
}

/**
 * Validates project schema parameters, structural candidates footprint consistency,
 * and restricts Resource Manager access control boundaries during Fiori elements SAVE phase.
 */
async function processProjectSaveValidation(req) {
    const { Positions } = cds.entities('my.hrms');
    const { positions, ID: projectId } = req.data;

    // Roll up dates bounds using original sequential calculators logic
    rollupProjectDates(positions, req.data);

    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
        const dbPositions = await SELECT.from(Positions).where({
            project_ID: projectId,
        });
        if (positions && dbPositions.length > positions.length) {
            LOG.warn('Position deletion blocked for Resource Manager', {
                entity: 'Projects',
                payload: { projectId, userId: req.user.id, dbPositionsCount: dbPositions.length, reqPositionsCount: positions.length }
            });
            return req.error(
                403,
                "You do not have permission to delete positions from the project. Contact the Project Manager."
            );
        }
    }

    if (!positions || positions.length === 0) return;

    const candidateEmployeeIds = [];
    const activeCandidates = [];

    positions.forEach((pos) => {
        if (pos.candidates && pos.candidates.length > 0) {
            pos.candidates.forEach((candidate) => {
                if (candidate.employee_ID && candidate.status !== "Rejected") {
                    candidateEmployeeIds.push(candidate.employee_ID);
                    activeCandidates.push(candidate);
                }
            });
        }
    });

    if (candidateEmployeeIds.length === 0) return;

    for (const candidate of activeCandidates) {
        if (!candidate.cost || candidate.cost <= 0) {
            LOG.warn('Project save validation failed: missing or invalid candidate cost', {
                entity: 'Candidates',
                payload: { projectId, candidateId: candidate.ID, employeeId: candidate.employee_ID }
            });
            return req.error(
                400,
                "Please specify the Cost for the selected candidate."
            );
        }
    }
}

/**
 * Validates project start/end dates and Google Chat Webhook URL patterns,
 * then injects runtime calculated monthly duration rollup context.
 */
async function validateProjectDatesAndWebhooks(req) {
    const { startDate, endDate, googleChatWebhook, ID: projectId } = req.data;

    if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
        LOG.warn('Project date validation failed: start date later than end date', {
            entity: 'Projects',
            payload: { projectId, startDate, endDate }
        });
        return req.error(
            400,
            "Project start date cannot be later than its end date."
        );
    }

    if (googleChatWebhook !== undefined) {
        const spaceId = parseChatSpaceId(googleChatWebhook);
        if (!spaceId) {
            LOG.warn('Project validation failed: invalid Google Chat space', {
                entity: 'Projects',
                payload: { projectId, webhook: googleChatWebhook }
            });
            return req.error(
                400,
                "Please provide a valid Google Chat space ID (spaces/AAAA...) or a link to the space.",
                "googleChatWebhook"
            );
        }
        req.data.googleChatWebhook = spaceId;
    }

    if (startDate && endDate) {
        req.data.duration = calculateDurationInMonths(startDate, endDate);
    }
}

/**
 * Programmatically updates project lifecycle status and contextual metadata states.
 * @param {Object} req - SAP CAP native request context matrix
 * @param {String} status - Target project lifecycle status ('Active', 'Finished')
 * @param {String} successMessage - Custom user feedback notification text
 */
async function updateProjectStatusViaAction(req, status, successMessage) {
    const projectId = req.data?.ID || (req.params && req.params[0]?.ID);

    try {
        const updateData = { status };
        if (status === 'Active') {
            updateData.isStarted = true;
        }

        await UPDATE(req.subject).with(updateData);

        LOG.info(`Project status updated via action to ${status}`, {
            entity: 'Projects',
            payload: { projectId, targetStatus: status, userId: req.user?.id }
        });

        req.info(successMessage);
    } catch (err) {
        LOG.error('Failed to update project status via action', {
            entity: 'Projects',
            payload: { projectId, targetStatus: status },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

/**
 * Scans the database for active projects whose end dates are in the past,
 * updates their status to Finished, and broadcasts global updating events.
 * @param {Object} LOG_CRON - Infrastructure logging service instance matrix
 */
async function checkAndExpirePastProjects(LOG_CRON) {
  try {
    console.log('--- Checking for expired projects ---');
    const tx = cds.tx();
    const today = new Date().toISOString().split('T')[0];

    const expiredProjects = await tx.run(
      SELECT.from('my.hrms.Projects')
        .where({ status: 'Active', endDate: { '<': today } })
    );

    if (expiredProjects.length > 0) {
      const ids = expiredProjects.map(p => p.ID);
      await tx.run(
        UPDATE('my.hrms.Projects')
          .set({ status: 'Finished' })
          .where({ ID: { 'in': ids } })
      );

      LOG_CRON.info(`Auto-finished ${expiredProjects.length} expired projects`, {
        payload: { projectIds: ids }
      });

      if (global.io) global.io.emit('data_updated');
      await tx.commit();
    }
  } catch (err) {
    LOG_CRON.error('Auto-finish cron job failed', { reason: err.message, stack: err.stack });
  }
}
module.exports = {
    computeProjectAnalytics,
    autoUpdateProjectStatus,
    rollupProjectDates,
    processProjectSaveValidation,
    validateProjectDatesAndWebhooks,
    updateProjectStatusViaAction,
    checkAndExpirePastProjects
};

