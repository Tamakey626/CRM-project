const cds = require('@sap/cds');
const { DIRECTORY, LAYOUT } = require('./utils/constants');
const { getLogger } = require('./utils/logger-service');

const LOG = getLogger('pnl-parser');

/**
 * Обертка для симуляции методов Google Apps Script (1-based index)
 * Работает поверх сырых 0-based массивов из Google Sheets API.
 */
class SheetWrapper {
    constructor(values, formulas) {
        this.values = values || [];
        this.formulas = formulas || [];
    }

    getValues(row, col, numRows, numCols) {
        const rIdx = row - 1;
        const cIdx = col - 1;
        const result = [];
        for (let i = 0; i < numRows; i++) {
            const rowData = this.values[rIdx + i] || [];
            // Добиваем пустые ячейки, если строка короче нужного
            const slice = rowData.slice(cIdx, cIdx + numCols);
            while (slice.length < numCols) slice.push("");
            result.push(slice);
        }
        return result;
    }

    getFormulas(row, col, numRows, numCols) {
        const rIdx = row - 1;
        const cIdx = col - 1;
        const result = [];
        for (let i = 0; i < numRows; i++) {
            const rowData = this.formulas[rIdx + i] || [];
            const slice = rowData.slice(cIdx, cIdx + numCols);
            while (slice.length < numCols) slice.push("");
            result.push(slice);
        }
        return result;
    }

    lastRow() {
        return this.values.length;
    }
}

function deriveSalaryFromBlock(salaryFormulas, worked, paid) {
    const firstActive = (activity) => {
        for (let i = 0; i < salaryFormulas.length; i++) {
            if (!salaryFormulas[i]) continue;
            if ((Number(activity[i]) || 0) <= 0) continue;
            const g = extractSalaryFromFormula(salaryFormulas[i]);
            if (g !== "" && Number(g) > 0) return g;
        }
        return "";
    };

    const activeRate = firstActive(worked) || firstActive(paid);
    if (activeRate) return activeRate;

    for (const formula of salaryFormulas) {
        if (formula) {
            const staticRate = extractSalaryFromFormula(formula);
            if (staticRate !== "") return staticRate;
        }
    }
    return "";
}

function extractSalaryFromFormula(formula) {
    if (!formula) return "";
    // Ищет максимальное число после знака умножения * (например в формуле =168 * 25.5)
    const re = /\*\s*(\d+(?:\.\d+)?)/g;
    let match, max = null;
    
    while ((match = re.exec(formula)) !== null) {
        const num = Number(match[1]);
        if (max === null || num > max) max = num;
    }
    
    return max !== null ? max : "";
}

function activeMonthRange(paid) {
    let first = -1, last = -1;
    for (let i = 0; i < paid.length; i++) {
        if ((Number(paid[i]) || 0) > 0) {
            if (first === -1) first = i;
            last = i;
        }
    }
    return { first, last };
}

function deriveFte(paid, norm) {
    let maxFte = 0;
    const n = Math.min(paid.length, norm.length);
    for (let i = 0; i < n; i++) {
        const p = Number(paid[i]) || 0, nm = Number(norm[i]) || 0;
        if (p > 0 && nm > 0) maxFte = Math.max(maxFte, p / nm);
    }
    if (maxFte <= 0) return "";
    const r = Math.round(maxFte * 10) / 10;
    return r < 0.1 ? 0.1 : r;
}

/**
 * Parses sequential standalone organizational staffing blocks from the global sheet matrix.
 */
function parseRoleBlocks(sheet) {
    const blocks = [];
    const lastRow = sheet.lastRow();
    if (lastRow < LAYOUT.BLOCK_START_ROW) return blocks;

    for (let i = 0; ; i++) {
        const startRow = LAYOUT.BLOCK_START_ROW + i * LAYOUT.BLOCK_STRIDE;
        if (startRow > lastRow) break;

        // ИСПРАВЛЕНО: Безопасное чтение значений через опциональную цепочку ?
        const posRows = sheet.getValues(startRow, 2, 1, 1);
        const position = String(posRows?.[0]?.[0] || "").trim();
        if (!position) break;

        const gradeRows = sheet.getValues(startRow, 1, 1, 1);
        const grade = String(gradeRows?.[0]?.[0] || "").trim();
        
        const dataMatrix = sheet.getValues(startRow, 2, LAYOUT.BLOCK_STRIDE, 14);
        const extractMonthlyTimeline = (offset) => dataMatrix[offset].slice(2, 2 + LAYOUT.MONTH_COL_COUNT);

        const paid = extractMonthlyTimeline(LAYOUT.OFFSET_PAID);
        const worked = extractMonthlyTimeline(LAYOUT.OFFSET_WORKED);
        const netProfit = extractMonthlyTimeline(LAYOUT.OFFSET_NET_PROFIT);

        const formulaRows = sheet.getFormulas(startRow + LAYOUT.OFFSET_SALARY, LAYOUT.MONTH_COL_START, 1, LAYOUT.MONTH_COL_COUNT);
        const salaryFormulas = formulaRows?.[0] || [];
        const salaryGross = deriveSalaryFromBlock(salaryFormulas, worked, paid);

        blocks.push({
            blockStartRow: startRow,
            position,
            grade,
            paid,
            worked,
            netProfit,
            salaryGross
        });
    }
    return blocks;
}

function toStartEndDates(range, year) {
    if (range.first < 0 || range.last < 0) return { startDate: null, endDate: null };
    const pad = (x) => String(x).padStart(2, '0');
    return {
        startDate: `${year}-${pad(range.first + 1)}-01`,
        endDate: `${year}-${pad(range.last + 1)}-${pad(LAYOUT.MONTH_LAST_DAY[range.last])}`
    };
}


/**
 * Главная экспортируемая функция
 * @param {Array} rawValues - Сырые значения (UNFORMATTED_VALUE) от Google Sheets API
 * @param {Array} rawFormulas - Сырые формулы (FORMULA) от Google Sheets API
 * @param {Number} projectYear - Год проекта (из контекста SAP)
 * @param {Boolean} includeFte - Считать ли FTE (по умолчанию true)
 * @returns {Array} Массив готовых объектов с позициями
 */
function parsePnLData(rawValues, rawFormulas, projectYear, includeFte = true) {
    try {
        const sheet = new SheetWrapper(rawValues, rawFormulas);
        let normativeHours = null;

        if (includeFte) {
            const normData = sheet.getValues(LAYOUT.NORM_HOURS_ROW, LAYOUT.NORM_HOURS_COL_START, 1, LAYOUT.MONTH_COL_COUNT);
            if (normData && normData[0]) normativeHours = normData[0];
        }

        const parsedPositions = parseRoleBlocks(sheet).map((block) => {
            const range = activeMonthRange(block.paid);
            const dates = toStartEndDates(range, projectYear);
            const orgMapping = DIRECTORY[block.position] || { department: 'Unknown', rm: '' };

            if (!DIRECTORY[block.position]) {
                LOG.warn('Position not found in DIRECTORY mapping, using "Unknown"', {
                    payload: { position: block.position, blockStartRow: block.blockStartRow }
                });
            }

            const monthlyFinancials = {};
            for (let m = 0; m < LAYOUT.MONTH_COL_COUNT; m++) {
                monthlyFinancials[m + 1] = {
                    paid: Number(block.paid[m]) || 0,
                    worked: Number(block.worked[m]) || 0,
                    netProfit: Number(block.netProfit[m]) || 0
                };
            }

            const positionRecord = {
                position: block.position,
                grade: block.grade,
                department: orgMapping.department,
                responsibleRM: orgMapping.rm,
                salaryGross: block.salaryGross,
                startDate: dates.startDate,
                endDate: dates.endDate,
                parserCell: `C${block.blockStartRow}`,
                monthly: monthlyFinancials
            };

            if (includeFte && normativeHours) {
                positionRecord.fte = deriveFte(block.paid, normativeHours);
            }

            return positionRecord;
        });

        let projectMinStart = null;
        let projectMaxEnd = null;

        parsedPositions.forEach(pos => {
            if (pos.startDate && (!projectMinStart || pos.startDate < projectMinStart)) projectMinStart = pos.startDate;
            if (pos.endDate && (!projectMaxEnd || pos.endDate > projectMaxEnd)) projectMaxEnd = pos.endDate;
        });

        return {
            positions: parsedPositions,
            projectDates: { startDate: projectMinStart, endDate: projectMaxEnd }
        };
    } catch (error) {
        LOG.error('Failed to parse P&L sheet data', {
            payload: { projectYear, includeFte },
            reason: error.message,
            stack: error.stack
        });
        return { positions: [], projectDates: { startDate: null, endDate: null } };
    }
}

function parseAllocationsData(positionsData, projectYear, dbNormsMap = {}) {
    const allocations = [];
    const warnings = [];

    positionsData.forEach(pos => {
        if (!pos.monthly) return;

        const employeeName = pos.position; 
        const hasNoEndDate = !pos.endDate;

        Object.entries(pos.monthly).forEach(([monthNum, metrics]) => {
            const bookedHours = Number(metrics.worked || metrics.paid || 0);

            if (bookedHours > 0) {
                const monthStr = `${projectYear}-${String(monthNum).padStart(2, '0')}`;
                const normHours = dbNormsMap[monthStr] || 168; 
                const fte = parseFloat((bookedHours / normHours).toFixed(2));

                const allocationId = cds.utils.uuid();

                allocations.push({
                    ID: allocationId,
                    yearMonth: monthStr,
                    bookedHours: bookedHours,
                    fte: fte,
                    startDate: pos.startDate || null,
                    endDate: pos.endDate || null,
                    hasNoEndDate: hasNoEndDate,
                    parserCell: pos.parserCell,
                    positionTitle: pos.position,
                    employeeRawName: employeeName
                });

                if (fte > 1.0) {
                    warnings.push({
                        ID: cds.utils.uuid(),
                        allocation_ID: allocationId,
                        type: 'ExceedsNorm',
                        message: `FTE ${fte} exceeds monthly norm (${bookedHours}h / ${normHours}h)`
                    });
                }

                if (hasNoEndDate) {
                    warnings.push({
                        ID: cds.utils.uuid(),
                        allocation_ID: allocationId,
                        type: 'MissingEndDate',
                        message: 'No end date column in the project plan'
                    });
                }
            }
        });
    });

    return { allocations, warnings };
}

module.exports = {
    parsePnLData,
    parseAllocationsData,
    DIRECTORY
};