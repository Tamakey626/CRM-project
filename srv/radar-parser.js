const cds = require('@sap/cds');
const xlsx = require('xlsx');
const { getLogger } = require('./utils/logger-service');

const LOG = getLogger('radar-parser');

/**
 * Вспомогательная функция для безопасного чтения листа в массив JSON.
 */
function parseSheetToJson(workbook, sheetName) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
        LOG.warn(`Sheet "${sheetName}" not found in the workbook.`);
        return [];
    }
    return xlsx.utils.sheet_to_json(sheet, { defval: null });
}

/**
 * Преобразует любые варианты дат Excel (строки с пробелом, ISO, serial numbers) в Date
 */
function safeParseDate(val) {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    if (typeof val === 'number') {
        return new Date(Math.round((val - 25569) * 86400 * 1000));
    }
    let str = String(val).trim();
    if (str.includes(' ') && !str.includes('T')) {
        str = str.replace(' ', 'T');
    }
    const d = new Date(str);
    return isNaN(d.getTime()) ? null : d;
}

/**
 * Безопасно преобразует значение в число, исключая объекты Date и NaN.
 */
function safeParseNumeric(val) {
    if (!val || val instanceof Date) return 0;
    const n = Number(val);
    return isNaN(n) ? 0 : n;
}

/**
 * Извлекает данные по месяцам из плоской строки Excel
 * и конвертирует формат 'Sep 26' в '2026-09'
 */
function extractMonthlyData(row) {
    const monthsData = [];
    const fteKeys = Object.keys(row).filter(key => key.startsWith('FTE '));
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    fteKeys.forEach(fteKey => {
        const rawLabel = fteKey.replace('FTE ', '').trim(); 
        const [mName, yShort] = rawLabel.split(' ');
        const monthIndex = monthNames.indexOf(mName) + 1;
        const isoMonth = `20${yShort}-${String(monthIndex).padStart(2, '0')}`;
        
        monthsData.push({
            monthLabel: isoMonth,
            fte: Number(row[fteKey]) || 0,
            workedPlanH: Number(row[`Worked PLAN h ${rawLabel}`]) || 0,
            paidPlanH: Number(row[`Billable PLAN h ${rawLabel}`]) || 0
        });
    });

    return monthsData;
}

/**
 * Парсит бинарный буфер Excel-файла и возвращает структурированные данные.
 */
function parseRadarData(fileBuffer) {
    try {
        const workbook = xlsx.read(fileBuffer, { type: 'buffer', cellDates: true });

        // Читаем справочники
        const norms = parseSheetToJson(workbook, 'Norms').map(n => ({
            month: n['Year-Month'],
            hours: Number(n['Norm Hours']) || 168
        }));

        const departments = parseSheetToJson(workbook, 'DeptRegistry');
        const pms = parseSheetToJson(workbook, 'PmRegistry');
        const plans = parseSheetToJson(workbook, 'Registry');

        // Читаем основные данные (Назначения)
        const rawAssignments = parseSheetToJson(workbook, 'RadarState');
        const assignments = rawAssignments.map(row => {
            const personStr = String(row['Person'] || '').trim().toLowerCase();
            const projectStr = String(row['Project'] || '').trim().toLowerCase();
            
            return {
                personProjectKey: `${personStr}||${projectStr}`,
                department: row['Department'],
                departmentAsPlanned: row['Department (as planned)'],
                rmEmail: row['RM Email'],
                person: String(row['Person'] || '').trim(),
                employee: row['Employee'],
                project: String(row['Project'] || '').trim(),
                pm: row['PM'],
                role: row['Role'],
                level: row['Level'],
                startDate: row['Start date'],
                until: row['End date'],
                untilSource: row['End date source'],
                pmEndDate: row['End date (PM set)'],
                state: row['State'],
                says: row['What it says'],
                lastBookedMonth: row['Last booked month'],
                filePlannedTo: row['File planned to'],
                months: extractMonthlyData(row),
                fileId: row['Source File ID'],
                planFormat: row['Plan format'],
                planName: row['Plan']
            };
        });

        // Читаем агрегацию по людям и изменения
        const rawPeople = parseSheetToJson(workbook, 'PersonLoad');
        const rawChanges = parseSheetToJson(workbook, 'RadarChanges');

        const people = rawPeople.map(row => {
            const personStr = String(row['Employee'] || '').trim();
            const personKey = personStr.toLowerCase();
            
            // Находим все назначения человека
            const personAssignments = assignments.filter(a => a.person.toLowerCase() === personKey);
            const assignment = personAssignments[0];

            // 1. Ищем изменения в RadarChanges
            const personChanges = rawChanges.filter(c => 
                String(c['Person'] || '').trim().toLowerCase() === personKey && c['Change date']
            );

            let latestChangeDate = null;

            if (personChanges.length > 0) {
                const dates = personChanges
                    .map(c => safeParseDate(c['Change date']))
                    .filter(d => d !== null)
                    .map(d => d.getTime());

                if (dates.length > 0) {
                    latestChangeDate = new Date(Math.max(...dates)).toISOString();
                }
            }

            // 2. Фолбэк №1: Дата начала проекта из assignments (RadarState)
            if (!latestChangeDate && personAssignments.length > 0) {
                const assignDates = personAssignments
                    .map(a => safeParseDate(a.startDate))
                    .filter(d => d !== null)
                    .map(d => d.getTime());

                if (assignDates.length > 0) {
                    latestChangeDate = new Date(Math.min(...assignDates)).toISOString();
                }
            }

            // 3. Фолбэк №2: Берем Earliest end date из самого PersonLoad
            if (!latestChangeDate && row['Earliest end date']) {
                const fallbackDate = safeParseDate(row['Earliest end date']);
                if (fallbackDate) {
                    latestChangeDate = fallbackDate.toISOString();
                }
            }

            // 4. Фолбэк №3: Если вообще ничего не найдено — ставим сегодняшнюю дату
            if (!latestChangeDate) {
                latestChangeDate = new Date().toISOString();
            }
            
            return {
                personKey: personKey,
                person: personStr,
                alsoWrittenAs: row['Also written as'],
                role: assignment ? assignment.role : '',  
                level: assignment ? assignment.level : '',  
                department: String(row['Department'] || '').trim(),
                planUpdated: latestChangeDate,
                months: extractMonthlyData(row),
                projectsOnRecord: Number(row['Projects']) || 0,
                earliestEndOnRecord: row['Earliest end date']
            };
        });

        const findings = parseSheetToJson(workbook, 'PMOReport');

        return {
            norms,
            departments,
            pms,
            plans,
            assignments,
            people,
            changes: rawChanges, // <-- Возвращаем массив изменений
            findings
        };

    } catch (error) {
        LOG.error('Failed to parse Radar Excel data', {
            reason: error.message,
            stack: error.stack
        });
        return null;
    }
}

/**
 * Подготавливает спарсенные данные для вставки в БД SAP CAP.
 */
function mapToCapEntities(parsedData) {
    if (!parsedData) return {};

    const dbAssignments = [];
    const dbMonths = [];
    const dbPeople = [];
    const dbPeopleMonths = [];
    const dbChanges = [];
    const dbFindings = [];

    // 1. Assignments
    parsedData.assignments.forEach(assign => {
        const assignmentId = cds.utils.uuid();
        dbAssignments.push({
            ID: assignmentId,
            personProjectKey: assign.personProjectKey,
            department: assign.department,
            departmentAsPlanned: assign.departmentAsPlanned,
            rmEmail: assign.rmEmail,
            person: assign.person,
            employee: assign.employee,
            project: assign.project,
            pm: assign.pm,
            role: assign.role,
            level: assign.level,
            startDate: assign.startDate,
            endDate: assign.until,
            untilSource: assign.untilSource,
            pmEndDate: assign.pmEndDate,
            state: assign.state,
            says: assign.says,
            lastBookedMonth: assign.lastBookedMonth,
            filePlannedTo: assign.filePlannedTo,
            planFormat: assign.planFormat,
            fileId: assign.fileId,
            planName: assign.planName
        });

        assign.months.forEach(m => {
            dbMonths.push({
                ID: cds.utils.uuid(),
                assignment_ID: assignmentId,
                monthLabel: m.monthLabel,
                fte: parseFloat(m.fte.toFixed(2)),
                workedPlanH: m.workedPlanH,
                paidPlanH: m.paidPlanH
            });
        });
    });

    // 2. People
    parsedData.people.forEach(p => {
        dbPeople.push({
            personKey: p.personKey,
            person: p.person,
            alsoWrittenAs: p.alsoWrittenAs,
            role: p.role,
            level: p.level,
            department: p.department,
            planUpdated: p.planUpdated,
            projectsOnRecord: p.projectsOnRecord,
            earliestEndOnRecord: p.earliestEndOnRecord
        });

        p.months.forEach(m => {
            dbPeopleMonths.push({
                ID: cds.utils.uuid(),
                person_personKey: p.personKey,
                monthLabel: m.monthLabel,
                fte: parseFloat(m.fte.toFixed(2)),
                workedPlanH: m.workedPlanH,
                paidPlanH: m.paidPlanH
            });
        });
    });

    // 3. Changes
    if (parsedData.changes) {
        parsedData.changes.forEach((c, index) => {
            const parsedDate = safeParseDate(c['Change date']);
            dbChanges.push({
                changeId: index + 1,
                changedAt: parsedDate ? parsedDate.toISOString() : null,
                personProjectKey: `${String(c['Person'] || '').trim().toLowerCase()}||${String(c['Project'] || '').trim().toLowerCase()}`,
                person: String(c['Person'] || '').trim(),
                project: String(c['Project'] || '').trim(),
                department: c['Department'],
                pm: c['PM'],
                type: c['Change type'],
                metric: c['Metric'],
                month: c['Month'],
                prevVal: safeParseNumeric(c['Prev']),
                nextVal: safeParseNumeric(c['New']),
                delta: safeParseNumeric(c['Delta']),
                material: c['Material'] === true || String(c['Material']).toUpperCase() === 'TRUE'
            });
        });
    }

    // 4. Findings
    parsedData.findings.forEach(finding => {
        dbFindings.push({
            ID: cds.utils.uuid(),
            type: finding['Type'],
            severity: finding['Severity'],
            fixOwner: finding['Fix owner'],
            pmName: finding['PM'],
            subject: finding['Subject'],
            detail: finding['Detail'],
            planName: finding['Plan'],
            fileId: finding['Source File ID']
        });
    });

    return { dbAssignments, dbMonths, dbPeople, dbPeopleMonths, dbChanges, dbFindings };
}

module.exports = {
    parseRadarData,
    mapToCapEntities
};