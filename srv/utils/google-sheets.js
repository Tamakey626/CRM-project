const cds = require("@sap/cds");
const { parsePnLData } = require('../pnl-parser');
const { getLogger } = require('./logger-service');
const LOG = getLogger('google-sheets');
const { calculateDurationInMonths } = require('../helpers/cds-helpers');

// Google Sheets cache for 3 minutes
const NodeCache = require("node-cache");
const sheetCache = new NodeCache({ stdTTL: 180 });

function positionKey(title, grade) {
  return `${String(title || '').trim().toLowerCase()}|||${String(grade || '').trim().toLowerCase()}`;
}

/**
 * Internal Helper: Retrieves table ID, authenticates, and retrieves raw data and formulas
 */
async function _fetchRawGoogleData(googleSheetLink) {
  const { google } = require('googleapis');
  if (!googleSheetLink) return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(googleSheetLink);
  }  catch (e) {
      LOG.error('Invalid Google Sheet URL', {
          payload: { googleSheetLink },
          reason: e.message
      });
      throw new Error("Invalid URL format. Please check the Google Sheet URL field.");
    }

  const match = parsedUrl.pathname.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!match) throw new Error("Could not find spreadsheet ID in the URL.");
  const spreadsheetId = match[1];

  let targetGid = null;
  const searchGid = parsedUrl.searchParams.get('gid');
  const hashMatch = parsedUrl.hash.match(/gid=([0-9]+)/);

  if (hashMatch) targetGid = parseInt(hashMatch[1], 10);
  else if (searchGid) targetGid = parseInt(searchGid, 10);

  if (!process.env.GOOGLE_CREDENTIALS) {
    throw new Error("Environment variable GOOGLE_CREDENTIALS is not set. Check your .env file.");
  }

  let auth;
  try {
    const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS);
    auth = new google.auth.GoogleAuth({
      credentials,
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
  } catch (err) {
      LOG.critical('Failed to parse GOOGLE_CREDENTIALS', {
          payload: { credentials: process.env.GOOGLE_CREDENTIALS },
          reason: err.message
      });
    console.error(`[Sync] Failed to parse GOOGLE_CREDENTIALS: ${err.message}`);
    throw new Error("Failed to parse GOOGLE_CREDENTIALS. Ensure the variable contains valid JSON.");
  }

  const sheets = google.sheets({ version: 'v4', auth });
  let sheetTitle = 'Economics [Staff]';

  if (targetGid !== null) {
    try {
      const meta = await sheets.spreadsheets.get({ spreadsheetId });
      const targetSheet = (meta.data.sheets || []).find(
        s => s.properties && s.properties.sheetId === targetGid
      );
      if (targetSheet && targetSheet.properties.title) {
        sheetTitle = targetSheet.properties.title;
      }
    } catch (metaErr) {
      console.warn(`[Sync] Could not fetch sheet metadata for gid ${targetGid}: ${metaErr.message}, using default '${sheetTitle}'`);
    }
  }

  const rangeParam = `'${sheetTitle}'!A1:AZ`;
  try {
    const [valuesResp, formulasResp] = await Promise.all([
      sheets.spreadsheets.values.get({ spreadsheetId, range: rangeParam, valueRenderOption: 'UNFORMATTED_VALUE' }),
      sheets.spreadsheets.values.get({ spreadsheetId, range: rangeParam, valueRenderOption: 'FORMULA' })
    ]);

    return {
      rawValues: valuesResp.data.values || [],
      rawFormulas: formulasResp.data.values || []
    };
  } catch (apiError) {
    console.error(`[Sync] Google Sheets API error: ${apiError.message}`);
    if (apiError.code === 403) throw new Error("No access to the spreadsheet. Check service account permissions.");
    if (apiError.code === 404) throw new Error(`Spreadsheet or sheet '${sheetTitle}' not found.`);
    throw new Error(`Google Sheets API error: ${apiError.message}`);
  }
}

/**
 * 1. Basic Function of P&L Synchronization
 */
async function executeGoogleSync(projectId, req = null) {
  const { Projects, Positions, PositionMonthlyFinance } = cds.entities('my.hrms');
  const tx = req ? cds.tx(req) : cds.db.tx();

  try {
    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    if (!project || !project.googleSheetLink) {
      if (!req) await tx.rollback();
      return;
    }

    const googleData = await _fetchRawGoogleData(project.googleSheetLink);
    if (!googleData || googleData.rawValues.length === 0) {
      if (!req) await tx.commit();
      return;
    }

    const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();
    const { positions: positionsData, projectDates } = parsePnLData(googleData.rawValues, googleData.rawFormulas, currentYear);

    if (projectDates && projectDates.startDate && projectDates.endDate) {
      const calcDuration = calculateDurationInMonths(projectDates.startDate, projectDates.endDate);
      await tx.run(UPDATE(Projects).set({
        startDate: projectDates.startDate,
        endDate: projectDates.endDate,
        duration: calcDuration
      }).where({ ID: projectId }));
    }

    const allPosDepts = await tx.run(SELECT.from('my.hrms.PositionDepartments'));
    const dbPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));

    for (const parsed of positionsData) {
      const posDept = allPosDepts.find(pd => (pd.positionTitle || '').toLowerCase() === (parsed.position || '').toLowerCase());
      const deptId = posDept ? posDept.defaultDepartment_ID : null;
      let dbPos = dbPositions.find(p => positionKey(p.title, p.grade) === positionKey(parsed.position, parsed.grade));

      let posId;
      if (dbPos) {
        posId = dbPos.ID;
        await tx.run(UPDATE(Positions).set({
          title: parsed.position || dbPos.title,
          departmentConfig_ID: deptId,
          grade: parsed.grade || dbPos.grade,
          responsible: parsed.responsibleRM || dbPos.responsible,
          plannedCost: parsed.salaryGross || 0,
          startDate: parsed.startDate || dbPos.startDate,
          endDate: parsed.endDate || dbPos.endDate
        }).where({ ID: posId }));
      } else {
        posId = cds.utils.uuid();
        await tx.run(INSERT.into(Positions).entries({
          ID: posId, project_ID: projectId, title: parsed.position, departmentConfig_ID: deptId,
          grade: parsed.grade, responsible: parsed.responsibleRM || "",
          plannedCost: parsed.salaryGross || 0, startDate: parsed.startDate, endDate: parsed.endDate,
          status: 'Draft', IsActiveEntity: true
        }));
      }

      for (const [monthNum, metrics] of Object.entries(parsed.monthly)) {
        const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;
        const existingFin = await tx.run(SELECT.one.from(PositionMonthlyFinance).where({ position_ID: posId, month: monthStr }));

        if (existingFin) {
          await tx.run(UPDATE(PositionMonthlyFinance).set({
            paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit
          }).where({ ID: existingFin.ID }));
        } else {
          await tx.run(INSERT.into(PositionMonthlyFinance).entries({
            ID: cds.utils.uuid(), position_ID: posId, month: monthStr,
            paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit, IsActiveEntity: true
          }));
        }
      }
    }

    if (!req) {
      await tx.commit();
      if (global.io) global.io.emit('data_updated');
    } else {
      req.on('succeeded', () => {
        if (global.io) global.io.emit('data_updated');
      });
    }

  } catch (err) {
    if (!req) await tx.rollback();
    LOG.error('Google Sync execution failed', {
        entity: 'Positions',
        payload: { projectId },
        reason: err.message,
        stack: err.stack
    });
    throw err;
  }
}

/**
 * 2. Helper Function for Reading and Parsing Google Sheets with Caching
 */
async function fetchGoogleSheetData(project, _tx, { fresh = false } = {}) {
  if (!project || !project.googleSheetLink) return null;

  const cacheKey = `pnl_${project.googleSheetLink}`;
  const cachedSheet = fresh ? null : sheetCache.get(cacheKey);
  if (cachedSheet) {
    LOG.debug('Google Sheets cache hit', { payload: { projectId: project.ID } });
    console.log(`[Google Cache Hit] Returning cached P&L for project ${project.ID}`);
    return cachedSheet;
  }

  const googleData = await _fetchRawGoogleData(project.googleSheetLink);
  if (!googleData || googleData.rawValues.length === 0) return null;

  const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();
  const parsedData = parsePnLData(googleData.rawValues, googleData.rawFormulas, currentYear);

  sheetCache.set(cacheKey, parsedData);
  return parsedData;
}

/**
 * Internal Helper: Expands parent project date frames based on selective position boundaries.
 */
async function _rollupProjectDateBounds(tx, Projects, projectId, positions, currentProject, calculateDurationInMonths) {
  let minStart = currentProject.startDate || null;
  let maxEnd = currentProject.endDate || null;

  positions.forEach(p => {
    if (p.startDate && (!minStart || p.startDate < minStart)) minStart = p.startDate;
    if (p.endDate && (!maxEnd || p.endDate > maxEnd)) maxEnd = p.endDate;
  });

  if (minStart && maxEnd) {
    const calcDuration = calculateDurationInMonths(minStart, maxEnd);
    await tx.run(UPDATE(Projects).set({ startDate: minStart, endDate: maxEnd, duration: calcDuration }).where({ ID: projectId }));
  }
}

/**
 * Internal Helper: Batch upserts granular position target finance plans to optimize database overhead.
 */
async function _batchUpsertPositionFinances(tx, PositionMonthlyFinance, dbPositions, positionsToImport, currentYear) {
  const existingPosIds = dbPositions.map(p => p.ID).filter(Boolean);
  const allExistingFinances = existingPosIds.length > 0 
    ? await tx.run(SELECT.from(PositionMonthlyFinance).where({ position_ID: { in: existingPosIds } }))
    : [];

  const financeUpsertPlans = [];
  const financeInsertEntries = [];

  for (const parsed of positionsToImport) {
    for (const [monthNum, metrics] of Object.entries(parsed.monthly)) {
      const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;
      const existingFin = allExistingFinances.find(f => f.position_ID === parsed.ID && f.month === monthStr);

      if (existingFin) {
        financeUpsertPlans.push(
          tx.run(UPDATE(PositionMonthlyFinance).set({ paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit }).where({ ID: existingFin.ID }))
        );
      } else {
        financeInsertEntries.push({
          ID: cds.utils.uuid(), position_ID: parsed.ID, month: monthStr,
          paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit, IsActiveEntity: true
        });
      }
    }
  }

  if (financeUpsertPlans.length > 0) await Promise.all(financeUpsertPlans);
  if (financeInsertEntries.length > 0) await tx.run(INSERT.into(PositionMonthlyFinance).entries(financeInsertEntries));
}

/**
 * Internal Helper: Commits bulk array footprints for structural capacity allocations and warnings.
 */
async function _batchInsertEmployeeAllocations(tx, EmployeeAllocations, AllocationWarnings, Employees, allocations, warnings, freshPositions, projectId) {
  const allEmployees = await tx.run(SELECT.from(Employees));
  const bulkAllocEntries = [];
  const bulkWarningEntries = [];

  for (const alloc of allocations) {
    const matchedEmp = allEmployees.find(e => `${e.firstName} ${e.lastName}`.toLowerCase().includes((alloc.employeeRawName || '').toLowerCase()) || (e.email && alloc.employeeRawName && alloc.employeeRawName.toLowerCase().includes(e.email.split('@'))));
    if (matchedEmp) {
      const matchedPos = freshPositions.find(p => positionKey(p.title, p.grade) === positionKey(alloc.positionTitle, alloc.positionGrade));
      bulkAllocEntries.push({
        ID: alloc.ID, employee_ID: matchedEmp.ID, project_ID: projectId, position_ID: matchedPos ? matchedPos.ID : null,
        yearMonth: alloc.yearMonth, bookedHours: alloc.bookedHours, fte: alloc.fte, startDate: alloc.startDate,
        endDate: alloc.endDate, hasNoEndDate: alloc.hasNoEndDate, parserRawName: alloc.employeeRawName
      });

      const allocWarnings = warnings.filter(w => w.allocation_ID === alloc.ID);
      allocWarnings.forEach(warn => {
        bulkWarningEntries.push({ ID: warn.ID, allocation_ID: alloc.ID, type: warn.type || 'ExceedsNorm', message: warn.message });
      });
    }
  }

  if (bulkAllocEntries.length > 0) await tx.run(INSERT.into(EmployeeAllocations).entries(bulkAllocEntries));
  if (bulkWarningEntries.length > 0) await tx.run(INSERT.into(AllocationWarnings).entries(bulkWarningEntries));
}

/**
 * Core Export: Public API to process selective import of positions from parsed Google Sheet data.
 */
async function importPositionsFromPnL(req) {
  const projectId = req.params[req.params.length - 1].ID;
  const { selectedPositions } = req.data;
  const { Projects, Positions, PositionMonthlyFinance, Employees, ProductionCalendar, EmployeeAllocations, AllocationWarnings } = cds.entities('my.hrms');

  if (!selectedPositions || selectedPositions.length === 0) return req.info("Import canceled: no positions selected.");

  const tx = cds.tx(req);
  const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));

  try {
    const parsedData = await module.exports.fetchGoogleSheetData(project, tx);
    if (!parsedData) return req.error(404, "No data found in the spreadsheet.");

    const { parseAllocationsData } = require('../pnl-parser');
    const { calculateDurationInMonths } = require('../helpers/cds-helpers');

    const positionsToImport = parsedData.positions.filter(p => selectedPositions.includes(positionKey(p.position, p.grade)));

    await _rollupProjectDateBounds(tx, Projects, projectId, positionsToImport, project, calculateDurationInMonths);

    const allPosDepts = await tx.run(SELECT.from('my.hrms.PositionDepartments'));
    const dbPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
    const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();

    for (const parsed of positionsToImport) {
      const posDept = allPosDepts.find(pd => (pd.positionTitle || '').toLowerCase() === (parsed.position || '').toLowerCase());
      const deptId = posDept ? posDept.defaultDepartment_ID : null;
      let dbPos = dbPositions.find(p => positionKey(p.title, p.grade) === positionKey(parsed.position, parsed.grade));

      if (dbPos) {
        parsed.ID = dbPos.ID;
        await tx.run(UPDATE(Positions).set({ title: parsed.position, departmentConfig_ID: deptId, grade: parsed.grade || dbPos.grade, responsible: parsed.responsibleRM || dbPos.responsible, plannedCost: parsed.salaryGross || 0, startDate: parsed.startDate || dbPos.startDate, endDate: parsed.endDate || dbPos.endDate }).where({ ID: dbPos.ID }));
      } else {
        parsed.ID = cds.utils.uuid();
        await tx.run(INSERT.into(Positions).entries({ ID: parsed.ID, project_ID: projectId, title: parsed.position, departmentConfig_ID: deptId, grade: parsed.grade, location: "any", responsible: parsed.responsibleRM || "", plannedCost: parsed.salaryGross || 0, startDate: parsed.startDate, endDate: parsed.endDate, status: 'Draft', IsActiveEntity: true }));
      }
    }
    await _batchUpsertPositionFinances(tx, PositionMonthlyFinance, dbPositions, positionsToImport, currentYear);

    const freshPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
    const importedPositionKeys = positionsToImport.map(p => positionKey(p.position, p.grade));
    const targetPosIds = freshPositions.filter(p => importedPositionKeys.includes(positionKey(p.title, p.grade))).map(p => p.ID);

    if (targetPosIds.length > 0) {
      const oldAllocations = await tx.run(SELECT.from(EmployeeAllocations).columns('ID').where({ position_ID: { in: targetPosIds } }));
      const oldAllocIds = oldAllocations.map(a => a.ID);
      if (oldAllocIds.length > 0) {
        await tx.run(DELETE.from(AllocationWarnings).where({ allocation_ID: { in: oldAllocIds } }));
        await tx.run(DELETE.from(EmployeeAllocations).where({ ID: { in: oldAllocIds } }));
      }
    }

    const dbNorms = await tx.run(SELECT.from(ProductionCalendar));
    const dbNormsMap = {};
    dbNorms.forEach(n => { dbNormsMap[n.yearMonth] = n.normHours; });
    const { allocations, warnings } = parseAllocationsData(positionsToImport, currentYear, dbNormsMap);

    await _batchInsertEmployeeAllocations(tx, EmployeeAllocations, AllocationWarnings, Employees, allocations, warnings, freshPositions, projectId);

    tx.context.on('succeeded', () => { if (global.io) global.io.emit('data_updated'); });
    req.info(`Successfully imported positions: ${positionsToImport.length}`);

  } catch (e) {
    LOG.error('Failed to import positions from P&L', {
        entity: 'Positions',
        payload: { projectId, selectedPositionsCount: selectedPositions?.length },
        reason: e.message,
        stack: e.stack
    });
    return req.error(500, e.message);
  }
}

module.exports = {
  executeGoogleSync,
  fetchGoogleSheetData,
  importPositionsFromPnL
};
