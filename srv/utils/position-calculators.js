const cds = require("@sap/cds");
const { checkIsRMOnly } = require("./cds-helpers");

/**
 * Dynamically computes transactional financials, resource request lifecycle statuses,
 * and UI access control properties on runtime Positions READ operation hooks.
 */
async function computePositionsRuntimeExtensions(data, req) {

    if (!req.target || !req.target.name || !req.target.name.includes('Positions')) return;

    const { PositionMonthlyFinance, Candidates, Positions } = cds.entities;
    const isRMOnly = checkIsRMOnly(req);

    const positions = Array.isArray(data) ? data : [data];
    const posIds = positions.map(p => p.ID).filter(Boolean);

    if (posIds.length === 0) return;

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

module.exports = {
    computePositionsRuntimeExtensions
};
