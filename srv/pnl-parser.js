/**
 * СЛОВАРЬ (Directory) - Маппинг позиций на департаменты и ответственных RM
 */
const DIRECTORY = {
    'Java Developer': { department: 'Java', rm: 'marina.gritskova@innowise.com' },
    '.NET Developer': { department: '.NET', rm: 'siarhei.shalkouski@innowise.com' },
    'Python Developer': { department: 'Python', rm: 'aliaksandr.cherazau@innowise.com' },
    'PHP Developer': { department: 'PHP', rm: 'maryia.varabyova@innowise.com' },
    'Go Developer': { department: 'Go', rm: 'maryia.varabyova@innowise.com' },
    'Node.js Developer': { department: 'NodeJs', rm: 'kirill.drinevskiy@innowise.com' },
    'React Developer': { department: 'React', rm: 'victoria.tikhonova@innowise.com' },
    'Angular Developer': { department: 'Angular', rm: 'victoria.tikhonova@innowise.com' },
    'Vue Developer': { department: 'Vue', rm: 'victoria.tikhonova@innowise.com' },
    'iOS Developer': { department: 'iOS', rm: 'yuliya.anikina@innowise.com' },
    'Android Developer': { department: 'Android', rm: 'yuliya.anikina@innowise.com' },
    'Flutter Developer': { department: 'Flutter', rm: 'yuliya.anikina@innowise.com' },
    'Big Data Engineer': { department: 'Big data', rm: 'eugene.smolsky@innowise.com' },
    'Data Engineer': { department: 'Big data', rm: 'eugene.smolsky@innowise.com' },
    'Embedded Developer': { department: 'Embedded & C++', rm: 'mikita.shyrayeu@innowise.com' },
    'Blockchain Developer': { department: 'Blockchain', rm: 'yana.hotuleva@innowise.com' },
    'QA Engineer': { department: 'QA', rm: 'evgeny.kaidashov@innowise.com' },
    'QA Automation Engineer': { department: 'QA', rm: 'evgeny.kaidashov@innowise.com' },
    'DevOps Engineer': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'Cloud Engineer': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'SRE': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'Business Analyst': { department: 'BA', rm: 'yana.hotuleva@innowise.com' },
    'System Analyst': { department: 'BA', rm: 'yana.hotuleva@innowise.com' },
    'UI/UX Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    '2D Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    '3D Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    'Solution Architect': { department: 'Architecture', rm: 'viktoryia.krautsova@innowise.com' },
    'ML Engineer': { department: 'ML/DS', rm: 'maryan.matskevich@innowise.com' },
    'Data Scientist': { department: 'ML/DS', rm: 'maryan.matskevich@innowise.com' }
};

/* --- Layout Constants --- */
const BLOCK_START_ROW = 25;
const BLOCK_STRIDE = 11;
const MONTH_COL_START = 4;
const MONTH_COL_COUNT = 12;
const NORM_HOURS_ROW = 13;
const NORM_HOURS_COL_START = 23;
const OFFSET_NET_PROFIT = 0;
const OFFSET_PAID = 3;
const OFFSET_WORKED = 4;
const OFFSET_SALARY = 8;
const MONTH_LAST_DAY = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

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

function parseRoleBlocks(sheet) {
    const blocks = [];
    const lastRow = sheet.lastRow();
    if (lastRow < BLOCK_START_ROW) return blocks;
    
    for (let i = 0; ; i++) {
        const startRow = BLOCK_START_ROW + i * BLOCK_STRIDE;
        if (startRow > lastRow) break;
        
        const position = String(sheet.getValues(startRow, 2, 1, 1)[0][0] || "").trim();
        if (!position) break;
        
        const grade = String(sheet.getValues(startRow, 1, 1, 1)[0][0] || "").trim();
        const data = sheet.getValues(startRow, 2, BLOCK_STRIDE, 14);
        const monthly = (offset) => data[offset].slice(2, 2 + MONTH_COL_COUNT);
        
        const paid = monthly(OFFSET_PAID);
        const worked = monthly(OFFSET_WORKED);
        const netProfit = monthly(OFFSET_NET_PROFIT);
        
        const salaryFormulas = sheet.getFormulas(startRow + OFFSET_SALARY, MONTH_COL_START, 1, MONTH_COL_COUNT)[0];
        const salaryGross = deriveSalaryFromBlock(salaryFormulas, worked, paid);
        
        blocks.push({
            position: position,
            grade: grade,
            salaryGross: salaryGross,
            netProfit: netProfit,
            paid: paid,
            worked: worked,
            blockStartRow: startRow
        });
    }
    return blocks;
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
    
    let g = firstActive(worked);
    if (g === "") g = firstActive(paid);
    if (g === "") {
        for (let i = 0; i < salaryFormulas.length; i++) {
            if (salaryFormulas[i]) {
                const v = extractSalaryFromFormula(salaryFormulas[i]);
                if (v !== "") return v;
            }
        }
    }
    return g;
}

function extractSalaryFromFormula(formula) {
    if (!formula) return "";
    const re = /\*\s*(\d+(?:\.\d+)?)/g;
    let m, max = null;
    while ((m = re.exec(formula)) !== null) {
        const n = Number(m[1]);
        if (max === null || n > max) max = n;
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

function toStartEndDates(range, year) {
    if (range.first < 0 || range.last < 0) return { startDate: null, endDate: null };
    const pad = (x) => (x < 10 ? "0" + x : "" + x);
    return {
        startDate: `${year}-${pad(range.first + 1)}-01`,
        endDate: `${year}-${pad(range.last + 1)}-${pad(MONTH_LAST_DAY[range.last])}`
    };
}

function parsePnLData(rawValues, rawFormulas, projectYear, includeFte = true) {
    const sheet = new SheetWrapper(rawValues, rawFormulas);
    
    let norm = null;
    if (includeFte) {
        const normData = sheet.getValues(NORM_HOURS_ROW, NORM_HOURS_COL_START, 1, MONTH_COL_COUNT);
        if (normData && normData[0]) norm = normData[0];
    }
    
    const parsedPositions = parseRoleBlocks(sheet).map((b) => {
        const range = activeMonthRange(b.paid);
        const dates = toStartEndDates(range, projectYear);
        const mapping = DIRECTORY[b.position] || { department: 'Unknown', rm: '' };
        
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

    parsedPositions.forEach(p => {
        if (p.startDate) {
            if (!projectMinStart || p.startDate < projectMinStart) projectMinStart = p.startDate;
        }
        if (p.endDate) {
            if (!projectMaxEnd || p.endDate > projectMaxEnd) projectMaxEnd = p.endDate;
        }
    });

    return {
        positions: parsedPositions,
        projectDates: {
            startDate: projectMinStart,
            endDate: projectMaxEnd
        }
    };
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