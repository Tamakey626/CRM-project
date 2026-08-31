const { DIRECTORY, LAYOUT } = require('./utils/constants');

/**
 * SheetWrapper - Simulates standard Google Apps Script 1-based index table APIs
 */
class SheetWrapper {
    constructor(values, formulas) {
        this.values = values || [];
        this.formulas = formulas || [];
    }

    _sliceGrid(matrix, row, col, numRows, numCols) {
        const rIdx = row - 1;
        const cIdx = col - 1;
        const result = [];
        for (let i = 0; i < numRows; i++) {
            const rowData = matrix[rIdx + i] || [];
            const slice = rowData.slice(cIdx, cIdx + numCols);
            while (slice.length < numCols) slice.push("");
            result.push(slice);
        }
        return result;
    }

    getValues(row, col, numRows, numCols) {
        return this._sliceGrid(this.values, row, col, numRows, numCols);
    }

    getFormulas(row, col, numRows, numCols) {
        return this._sliceGrid(this.formulas, row, col, numRows, numCols);
    }

    lastRow() {
        return this.values.length;
    }
}

/**
 * Extracts numeric salary multipliers from formula strings using regular expressions.
 */
const extractSalaryFromFormula = (formula) => {
    if (!formula) return "";
    const re = /\*\s*(\d+(?:\.\d+)?)/g;
    let match, max = null;
    while ((match = re.exec(formula)) !== null) {
        const num = Number(match[1]);
        if (max === null || num > max) max = num;
    }
    return max !== null ? max : "";
};

/**
 * Evaluates active monthly gross compensation boundaries based on historical resource engagement.
 */
const deriveSalaryFromBlock = (salaryFormulas, worked, paid) => {
    const findFirstActiveRate = (activityMetrics) => {
        for (let i = 0; i < salaryFormulas.length; i++) {
            if (salaryFormulas[i] && (Number(activityMetrics[i]) || 0) > 0) {
                const rate = extractSalaryFromFormula(salaryFormulas[i]);
                if (rate !== "" && Number(rate) > 0) return rate;
            }
        }
        return null;
    };

    // Lookup chain sequence: Active Worked Hours -> Active Paid Hours -> Absolute Structural Fallback
    const activeRate = findFirstActiveRate(worked) || findFirstActiveRate(paid);
    if (activeRate) return activeRate;

    for (const formula of salaryFormulas) {
        if (formula) {
            const staticRate = extractSalaryFromFormula(formula);
            if (staticRate !== "") return staticRate;
        }
    }
    return "";
};

/**
 * Calculates linear start/end month indexes based on non-zero financial interactions.
 */
const activeMonthRange = (paidMetrics) => {
    let first = -1, last = -1;
    for (let i = 0; i < paidMetrics.length; i++) {
        if ((Number(paidMetrics[i]) || 0) > 0) {
            if (first === -1) first = i;
            last = i;
        }
    }
    return { first, last };
};

/**
 * Translates linear spreadsheet month boundaries into normative ISO-8601 calendar strings.
 */
const toStartEndDates = (range, year) => {
    if (range.first < 0 || range.last < 0) return { startDate: null, endDate: null };
    const pad = (x) => String(x).padStart(2, '0');
    return {
        startDate: `${year}-${pad(range.first + 1)}-01`,
        endDate: `${year}-${pad(range.last + 1)}-${pad(LAYOUT.MONTH_LAST_DAY[range.last])}`
    };
};

/**
 * Computes maximum operational Full-Time Equivalent (FTE) against standard benchmark hour frames.
 */
const deriveFte = (paidMetrics, normativeHours) => {
    let maxFte = 0;
    const boundaryLength = Math.min(paidMetrics.length, normativeHours.length);
    for (let i = 0; i < boundaryLength; i++) {
        const paid = Number(paidMetrics[i]) || 0;
        const norm = Number(normativeHours[i]) || 0;
        if (paid > 0 && norm > 0) maxFte = Math.max(maxFte, paid / norm);
    }
    if (maxFte <= 0) return "";
    const roundedFte = Math.round(maxFte * 10) / 10;
    return roundedFte < 0.1 ? 0.1 : roundedFte;
};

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

        const position = String(sheet.getValues(startRow, 2, 1, 1)[0][0] || "").trim();
        if (!position) break; // Terminate reading loop upon hitting an empty row block baseline

        const grade = String(sheet.getValues(startRow, 1, 1, 1)[0][0] || "").trim();
        const dataMatrix = sheet.getValues(startRow, 2, LAYOUT.BLOCK_STRIDE, 14);

        const extractMonthlyTimeline = (offset) => dataMatrix[offset].slice(2, 2 + LAYOUT.MONTH_COL_COUNT);

        const paid = extractMonthlyTimeline(LAYOUT.OFFSET_PAID);
        const worked = extractMonthlyTimeline(LAYOUT.OFFSET_WORKED);
        const netProfit = extractMonthlyTimeline(LAYOUT.OFFSET_NET_PROFIT);

        const salaryFormulas = sheet.getFormulas(startRow + LAYOUT.OFFSET_SALARY, LAYOUT.MONTH_COL_START, 1, LAYOUT.MONTH_COL_COUNT)[0];
        const salaryGross = deriveSalaryFromBlock(salaryFormulas, worked, paid);

        blocks.push({ position, grade, salaryGross, netProfit, paid, worked, blockStartRow: startRow });
    }
    return blocks;
}

/**
 * Core PnL Data Parser API Implementation
 */
function parsePnLData(rawValues, rawFormulas, projectYear, includeFte = true) {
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
            // --- ИСПРАВЛЕНИЕ: Перепаковываем массивы в объект по месяцам (1..12) ---
            const monthlyObj = {};
            for (let m = 0; m < MONTH_COL_COUNT; m++) {
                monthlyObj[m + 1] = {
                    paid: Number(b.paid[m]) || 0,
                    worked: Number(b.worked[m]) || 0,
                    netProfit: Number(b.netProfit[m]) || 0
                };
            }
            
            const rec = {
                position: b.position,
                grade: b.grade,
                department: mapping.department,
                responsibleRM: mapping.rm,
                salaryGross: b.salaryGross,
                startDate: dates.startDate,
                endDate: dates.endDate,
                parserCell: `C${b.blockStartRow}`,
                monthly: monthlyObj
            };
            
            if (includeFte && norm) {
                rec.fte = deriveFte(b.paid, norm);
            }
            
            return rec;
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
    } catch(error){
        LOG.error('Failed to parse P&L sheet data', {
        payload: { projectYear, includeFte },
        reason: error.message,
        stack: error.stack
        });
    }
}

module.exports = {
    parsePnLData
};
