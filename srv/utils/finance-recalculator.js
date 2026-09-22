const cds = require('@sap/cds');
const { getLogger } = require('./logger-service');
const LOG = getLogger('finance');
const { calculateDurationInMonths } = require('../helpers/cds-helpers');

/**
 * Cascades date limits logic recalculations from single line item updates up to the whole project structure.
 */
async function performQuickFinanceRecalculation(updatedRow, req) {
    const { Positions, PositionMonthlyFinance, Projects } = cds.entities('my.hrms');
    const tx = cds.tx(req);

    try{
        if (updatedRow && updatedRow.position_ID) {
            const pos = await tx.run(SELECT.one.from(Positions).where({ ID: updatedRow.position_ID }));

            if (pos) {
                const allFinances = await tx.run(SELECT.from(PositionMonthlyFinance).where({ position_ID: pos.ID }));
                let minMonthStr = null, maxMonthStr = null;

                for (const fin of allFinances) {
                    if (parseFloat(fin.paid) > 0 || parseFloat(fin.worked) > 0 || parseFloat(fin.netProfit) > 0) {
                        if (!minMonthStr || fin.month < minMonthStr) minMonthStr = fin.month;
                        if (!maxMonthStr || fin.month > maxMonthStr) maxMonthStr = fin.month;
                    }
                }

                let newPosStart = null, newPosEnd = null;
                if (minMonthStr && maxMonthStr) {
                    newPosStart = `${minMonthStr}-01`;
                    const [maxYear, maxMonth] = maxMonthStr.split('-');
                    const lastDayNum = new Date(maxYear, maxMonth, 0).getDate();
                    newPosEnd = `${maxMonthStr}-${String(lastDayNum).padStart(2, '0')}`;
                }

                if (!newPosStart || !newPosEnd) {
                    LOG.warn('Finance recalculation produced no valid date range', {
                        entity: 'Positions',
                        payload: { positionId: pos.ID, financesCount: allFinances.length }
                    });
                }

                await tx.run(UPDATE(Positions).set({ startDate: newPosStart, endDate: newPosEnd }).where({ ID: pos.ID }));

                if (pos.project_ID) {
                    const proj = await tx.run(SELECT.one.from(Projects).where({ ID: pos.project_ID }));
                    if (proj) {
                        const allProjectPositions = await tx.run(SELECT.from(Positions).where({ project_ID: pos.project_ID }));
                        let newProjStart = null, newProjEnd = null;

                        for (const p of allProjectPositions) {
                            if (p.startDate && (!newProjStart || new Date(p.startDate) < new Date(newProjStart))) newProjStart = p.startDate;
                            if (p.endDate && (!newProjEnd || new Date(p.endDate) > new Date(newProjEnd))) newProjEnd = p.endDate;
                        }

                        if (newProjStart && newProjEnd) {
                            const newDuration = calculateDurationInMonths(newProjStart, newProjEnd);
                            await tx.run(UPDATE(Projects).set({ startDate: newProjStart, endDate: newProjEnd, duration: newDuration }).where({ ID: proj.ID }));
                        }
                    }
                }
            } else {
                    LOG.warn('Position not found during finance recalculation', {
                        entity: 'Positions',
                        payload: { positionId: updatedRow.position_ID }
                    });
                }
        }
    } catch (err) {
        LOG.error('Finance recalculation failed', {
            entity: 'PositionMonthlyFinance',
            payload: { rowId: updatedRow?.ID, positionId: updatedRow?.position_ID },
            reason: err.message,
            stack: err.stack
        });
        throw err; 
    } 
}

module.exports = {
    performQuickFinanceRecalculation
};
