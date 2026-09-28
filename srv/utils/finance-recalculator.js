const cds = require("@sap/cds");

/**
 * Recalculates aggregated financial metrics for a specific project based on updated monthly slot allocations.
 * Rollups include total net profit, used budget, and profit coefficients dynamically in real-time.
 * @param {Object} updatedRow - The nested PositionMonthlyFinance row database record that was mutated
 * @param {Object} req - SAP CAP native request context matrix
 * @returns {Promise<void>}
 */
async function performQuickFinanceRecalculation(updatedRow) {
  if (!updatedRow || !updatedRow.position_ID) return;

  const { Positions, Projects, PositionMonthlyFinance } = cds.entities('my.hrms');

  const pos = await SELECT.one.from(Positions).columns('project_ID').where({ ID: updatedRow.position_ID });
  if (!pos || !pos.project_ID) return;

  const projectId = pos.project_ID;

  const projectPositions = await SELECT.from(Positions).columns('ID').where({ project_ID: projectId });
  if (!projectPositions.length) return;
  const positionIds = projectPositions.map(p => p.ID);

  const allFinances = await SELECT.from(PositionMonthlyFinance)
    .columns('paid', 'worked', 'netProfit')
    .where({ position_ID: { in: positionIds } });

  let totalPaid = 0;
  let totalWorked = 0;
  let totalNetProfit = 0;

  for (const f of allFinances) {
    totalPaid += parseFloat(f.paid) || 0;
    totalWorked += parseFloat(f.worked) || 0;
    totalNetProfit += parseFloat(f.netProfit) || 0;
  }

  const usedBudget = totalPaid + totalWorked;
  const profitCoefficient = usedBudget > 0 ? parseFloat((totalNetProfit / usedBudget).toFixed(4)) : 0;

  await UPDATE(Projects)
    .set({
      usedBudget: usedBudget,
      totalNetProfit: totalNetProfit,
      profitCoefficient: profitCoefficient
    })
    .where({ ID: projectId });
}

/**
 * Fast inline editing of position monthly finance slots and triggers cascaded metrics rollups.
 * @param {Object} req - SAP CAP native request context matrix
 * @param {Object} PositionMonthlyFinance - CAP PositionMonthlyFinance entity definition
 * @returns {Promise<Object>} Updated finance record row for UI SideEffects injection
 */
async function processQuickFinanceInlineEdit(req, PositionMonthlyFinance) {
  const { extractRequestContextId } = require('../helpers/cds-helpers');
  const rowId = extractRequestContextId(req);
  if (!rowId) return req.error(400, "Finance record ID is missing");

  const { paid, worked, netProfit } = req.data;

  await UPDATE(PositionMonthlyFinance)
    .set({
      paid: parseFloat(paid) || 0,
      worked: parseFloat(worked) || 0,
      netProfit: parseFloat(netProfit) || 0
    })
    .where({ ID: rowId });

  const updatedRow = await SELECT.one.from(PositionMonthlyFinance).where({ ID: rowId });

  await performQuickFinanceRecalculation(updatedRow, req);

  req.info("Finance record updated successfully!");
  return updatedRow;
}

module.exports = {
  performQuickFinanceRecalculation,
  processQuickFinanceInlineEdit
};