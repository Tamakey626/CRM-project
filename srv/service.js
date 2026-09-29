const cds = require("@sap/cds");
const { grantBulkPositionAccess, revokePositionAccess } = require('./utils/access-service');
const { getLogger } = require('./utils/logger-service');
const axios = require('axios');
const { parseRadarData, mapToCapEntities } = require('./radar-parser');

const {
  neutralizeFilter,
  checkIsRMOnly,
  checkAndWithdrawCandidateFromOtherProjects,
  validateSystemAdminAssignment,
  resolveAvailableDepartments
} = require('./helpers/cds-helpers');
const {
  applyPositionReadScopeFilter,
  validatePositionDeletePermission,
  validateProjectUpdatePermission
} = require('./helpers/security-masks');
const { handleServiceError } = require('./helpers/error-handler');
const { handleProjectPnLPreview } = require('./helpers/pnl-helpers');

const { executeGoogleSync, fetchGoogleSheetData, importPositionsFromPnL } = require('./utils/google-sheets');
const { processUserInfoResolution } = require('./utils/user-service');
const {
  computeProjectAnalytics,
  autoUpdateProjectStatus,
  processProjectSaveValidation,
  validateProjectDatesAndWebhooks,
  updateProjectStatusViaAction
} = require('./utils/project-calculators');
const {
  processQuickFinanceInlineEdit
} = require('./utils/finance-recalculator');
const {
  proposeNewCandidate,
  processCandidateHrmProfileLink,
  processQuickCandidateInlineEdit,
  processCandidateRemoval,
  processCandidateDraftUpdateValidation
} = require('./utils/candidate-service');
const {
  computePositionsRuntimeExtensions,
  processPositionCancellation,
  processPositionRequest,
  proposeNewPosition,
  processPositionUpdateValidation,
  processPositionRequestCancellation
} = require('./utils/position-calculators');
const { approveCandidate, rejectCandidate } = require('./utils/candidate-lifecycle');
const { photoPath } = require('./utils/hrm-photos');
const {
  maskSensitiveProjectDataForDM,
  maskSensitiveCandidateDataForDM,
  maskProjectControlFlagsForRM
} = require('./utils/security-masks');

const hrServiceHandler = (srv) => {
  const { Candidates, Projects, Positions, PositionMonthlyFinance } =
    srv.entities;

  // ==========================================
  // INFRASTRUCTURE & CORE TELEMETRY
  // ==========================================

  // === GLOBAL SERVICE ERROR LOGGING INTERCEPTOR ===
  srv.on('error', (err, req) => {
    handleServiceError(err, req);
  });

  // === BACKGROUND UTILITIES & CORE SERVICE INITIALIZATION ===
  cds.once('served', async () => {
    const LOG_SYNC = getLogger('hrm-sync');
    const LOG_CRON = getLogger('cron');

    const { runHrmDirectorySync, processProjectExpiration } = require('./helpers/cds-served-helpers');
    const { syncEmployees } = require("./hrm-sync");
    const { checkAndExpirePastProjects } = require("./utils/project-calculators");

    // 1. Run sync check on startup
    await runHrmDirectorySync(syncEmployees, LOG_SYNC);

    // 2. Establish 24-hour Interval for Expired Projects
    setInterval(async () => {
      try {
        console.log('--- Checking for expired projects ---');
        const tx = cds.tx();
        const today = new Date().toISOString().split('T')[0];

        await processProjectExpiration(tx, Projects, today, LOG_CRON);
      } catch (err) {
        LOG_CRON.critical('Auto-finish cron job failed', {
          reason: err.message,
          stack: err.stack
        });
      }
      await checkAndExpirePastProjects(LOG_CRON);
    }, 24 * 60 * 60 * 1000);
  });

  // ==========================================
  // RIGHTS CHECKS (FIELD-LEVEL SECURITY)
  // ==========================================

  // === FIELD-LEVEL SECURITY: POSITIONS READ SCOPING ===
  srv.before("READ", ["Positions", "Positions.drafts"], (req) => {
    applyPositionReadScopeFilter(req);
  });

  // === FIELD-LEVEL SECURITY: POSITIONS DELETE CONTROL ===
  srv.before("DELETE", ["Positions", "Positions.drafts"], (req) => {
    validatePositionDeletePermission(req);
  });

  // === FIELD-LEVEL SECURITY: PROJECTS READ SCOPING ===
  srv.before("READ", ["Projects", "Projects.drafts"], (req) => {
      if (req.query && req.query.SELECT && req.query.SELECT.where) {
        neutralizeFilter(req.query.SELECT.where, 'positionStatus');
      }
    });

  // === FIELD-LEVEL SECURITY: PROJECTS UPDATE CONTROL ===
  srv.before("UPDATE", "Projects", async (req) => {
    await validateProjectUpdatePermission(req);
  });

  // ==========================================
  // POSITION SECURITY FIELD-LEVEL ACCESS CONTROL
  // ==========================================

  // === FIELD-LEVEL SECURITY: POSITIONS UPDATE CONTROL ===
  srv.before("UPDATE", "Positions", async (req) => {
    if (req.user.is("DeliveryManager")) {
      return req.error(403, "Delivery Managers are not allowed to edit positions.");
    }

    await processPositionUpdateValidation(req);
  });

  // === FIELD-LEVEL SECURITY: PROJECTS SAVE CONTROL ===
  srv.before("SAVE", "Projects", async (req) => {
    await processProjectSaveValidation(req);
  });

  // ==========================================
  // RIGHTS CHECKS: BUTTONS & FINANCE PROTECTION
  // ==========================================

  // === FIELD-LEVEL SECURITY: POSITION MONTHLY FINANCE MODIFICATION CONTROL ===
  srv.before(["CREATE", "UPDATE", "DELETE"], "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Only Project Manager or Admin can edit the finance table.");
    }
  });

  // === FIELD-LEVEL SECURITY: QUICK EDIT FINANCE ACTION CONTROL ===
  srv.before("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Only Project Manager or Admin can use quick finance edit.");
    }
  });

  // === CANDIDATE LIFE PROFILE UTILITY INTERCEPTOR ===
  srv.on("openHrmProfile", [Candidates, Candidates.drafts], async (req) => {
    return await processCandidateHrmProfileLink(req);
  });

  // ==========================================
  // БИЗНЕС-ЛОГИКА ПРОЕКТОВ И РАСЧЕТЫ
  // ==========================================

  srv.before(["CREATE", "UPDATE"], "Projects", async (req) => {
    await validateProjectDatesAndWebhooks(req);
  });

  srv.before("CREATE", "Projects", async (req) => {
    if (req.user.is("ProjectManager")) {
      req.data.ownerEmail = req.user.id;
    }
  });

  // === POSITIONS RUNTIME EXTENSIONS & OBFUSCATION ===
  srv.after("READ", ["Positions", "Positions.drafts"], async (data, req) => {
    await computePositionsRuntimeExtensions(data, req);
  });

  // === USER SECURITY AND PROFILE CONTEXT RESOLUTION ===
  srv.on("getUserInfo", async (req) => {
    return await processUserInfoResolution(req, photoPath);
  });

  // === RESOLVE AVAILABLE DEPARTMENTS FOR SELECTOR ===
  srv.on("getAvailableDepartments", async (req) => {
    return await resolveAvailableDepartments(req);
  });

  // ==========================================
  // PROJECT LIFECYCLE METRICS & RUNTIME READ EXTENSIONS
  // ==========================================
  srv.after("READ", ["Projects", "Projects.drafts"], async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];
    await computeProjectAnalytics(projects, req);

    // Isolate action control flags for Resource Manager context
    maskProjectControlFlagsForRM(data, req);

    // Isolate sensitive data visibility layers via dedicated masking utility
    maskSensitiveProjectDataForDM(data, req);
  });

  srv.after("READ", ["Candidates", "Candidates.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const cands = Array.isArray(data) ? data : [data];

    for (const c of cands) {
      c.isRM = isRMOnly;
    }

    const columns = req.query?.SELECT?.columns;
    const wantsPhoto = !columns || columns.some(col => col === '*' || col.ref?.[0] === 'photoUrl');
    const withPhoto = wantsPhoto ? cands.filter(c => c && c.ID) : [];
    if (withPhoto.length) {
      const rows = await SELECT.from('my.hrms.Candidates').columns('ID', 'employee_ID', 'employee.photoFile as photoFile')
        .where({ ID: { in: withPhoto.map(c => c.ID) } });
      const byId = new Map(rows.map(r => [r.ID, r]));
      for (const c of withPhoto) {
        const row = byId.get(c.ID);
        c.photoUrl = row?.photoFile ? photoPath(row.employee_ID) : null;
      }
    }

    maskSensitiveCandidateDataForDM(data, req);
  });

  // ==========================================
  // V_SYSTEM_ADMINS VALIDATION (DUPLICATE PROTECTION)
  // ==========================================
  srv.before("SAVE", "SystemAdmins", async (req) => {
    await validateSystemAdminAssignment(req);
  });

  // ==========================================
  // ACTIONS
  // ==========================================

  // ==========================================
  // РАДАР РЕСУРСОВ: СИНХРОНИЗАЦИЯ
  // ==========================================
  srv.on("syncRadar", async (req) => {
    try {
      // Читаем ID таблицы из .env файла
      const sheetId = process.env.RADAR_SHEET_ID;
      
      if (!sheetId) {
        return req.error(500, "Server configuration error: RADAR_SHEET_ID is missing in .env");
      }

      const exportUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;
      
      req.info(`Downloading Radar data from Google Sheets (${sheetId})...`);
      
      // 1. Скачиваем файл в оперативную память
      const response = await axios.get(exportUrl, { responseType: 'arraybuffer' });
      
      // 2. Парсим Excel в JSON
      const parsedData = parseRadarData(response.data);
      if (!parsedData) {
        return req.error(500, "Error parsing Radar spreadsheet.");
      }

      // 3. Мапим данные под структуру базы данных CAP
      const { 
        dbAssignments, dbMonths, 
        dbPeople, dbPeopleMonths, 
        dbChanges, dbFindings 
      } = mapToCapEntities(parsedData);

      const tx = cds.tx(req);

      // 4. Очищаем старые данные радара перед заливкой новых
      await tx.run(DELETE.from(srv.entities.RadarAssignmentMonths));
      await tx.run(DELETE.from(srv.entities.RadarAssignments));
      await tx.run(DELETE.from(srv.entities.RadarPeopleMonths));
      await tx.run(DELETE.from(srv.entities.RadarPeople));
      await tx.run(DELETE.from(srv.entities.RadarChanges));
      await tx.run(DELETE.from(srv.entities.RadarFindings));

      // 5. Пакетно вставляем новые данные
      if (dbAssignments?.length) await tx.run(INSERT.into(srv.entities.RadarAssignments).entries(dbAssignments));
      if (dbMonths?.length) await tx.run(INSERT.into(srv.entities.RadarAssignmentMonths).entries(dbMonths));
      if (dbPeople?.length) await tx.run(INSERT.into(srv.entities.RadarPeople).entries(dbPeople));
      if (dbPeopleMonths?.length) await tx.run(INSERT.into(srv.entities.RadarPeopleMonths).entries(dbPeopleMonths));
      if (dbChanges?.length) await tx.run(INSERT.into(srv.entities.RadarChanges).entries(dbChanges));
      if (dbFindings?.length) await tx.run(INSERT.into(srv.entities.RadarFindings).entries(dbFindings));

      const successMsg = `Radar sync complete! Inserted ${dbAssignments.length} assignments, ${dbPeople.length} people, and ${dbFindings.length} findings.`;
      
      // Оповещаем все подключенные UI5 клиенты о том, что данные обновились
      if (global.io) global.io.emit('data_updated');
      
      return successMsg;

    } catch (error) {
      getLogger('radar').error("syncRadar failed", { reason: error.message, stack: error.stack });
      return req.error(500, "Failed to sync radar data: " + error.message);
    }
  });

  srv.on("cancelRequest", [Positions, Positions.drafts], async (req) => {
    return await processPositionRequestCancellation(req);
  });

  srv.on("sendRequest", [Positions, Positions.drafts], async (req) => {
    return await processPositionRequest(req);
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    return await updateProjectStatusViaAction(req, "Active", "Project started! Good luck, team.");
  });

  srv.on("finishProject", [Projects, Projects.drafts], async (req) => {
    return await updateProjectStatusViaAction(req, "Finished", "Project marked as Finished!");
  });

  srv.on("cancelPosition", [Positions, Positions.drafts], async (req) => {
    return await processPositionCancellation(req);
  });

  // === PNL SPREADSHEET PREVIEW UTILITY INTERCEPTOR ===
  srv.on("previewPnL", "Projects", async (req) => {
    return await handleProjectPnLPreview(req, Projects, fetchGoogleSheetData);
  });

  // === PNL SPREADSHEET SELECTIVE IMPORT INTERCEPTOR ===
  srv.on("syncPnL", "Projects", async (req) => {
    return await importPositionsFromPnL(req);
  });

  srv.on("giveAccess", "Projects", async (req) => {
    return await grantBulkPositionAccess(req);
  });

  srv.on("revokeAccess", "Projects", async (req) => {
    return await revokePositionAccess(req);
  });


  // Отключаем старый "Auto-sync" на SAVE (он больше не нужен, PM должен всё делать осознанно через кнопку)
  srv.on("SAVE", "Projects", async (req, next) => {
    // 1. Выполняем стандартное сохранение (Draft переносится в активную таблицу БД)
    const result = await next();
    
    if (result && result.ID) {

      // 2. Запускаем пересчет статуса проекта на основе актуальных данных
      await autoUpdateProjectStatus(result.ID, req);
      
      // 3. Подтягиваем свежий статус и цвет из проекции сервиса
      const updatedProject = await cds.tx(req).run(
        SELECT.one.from(Projects).where({ ID: result.ID })
      );
      
      // 4. Подменяем статус в ответе сервера, чтобы Fiori 
      // мгновенно обновил UI на странице без перезагрузки (F5)
      if (updatedProject) {
        result.status = updatedProject.status;
        result.criticality = updatedProject.criticality;
      }
    }
    return result;
  });

  srv.on("approve", [Candidates, Candidates.drafts], async (req) => {
    return await approveCandidate(req);
  });

  srv.on("rejectCandidate", [Candidates, Candidates.drafts], async (req) => {
    return await rejectCandidate(req);
  });


// ==========================================
  // AUTO-WITHDRAW CANDIDATE FROM OTHER PROJECTS
  // ==========================================
  // Hook 1: Triggers on direct UPDATE
  srv.after("UPDATE", "Candidates", async (data, req) => {
    if (data.status === 'Approved') {
      await checkAndWithdrawCandidateFromOtherProjects(data.ID, req);
      if (global.io) global.io.emit('data_updated');
    }
  });

  // Hook 2: Triggers on Fiori SAVE action
  srv.after("SAVE", "Projects", async (data, req) => {
    const tx = cds.tx(req);
    const { Candidates } = cds.entities('my.hrms');

    // Find all Approved candidates inside this project
    const approvedCandidates = await tx.run(
      SELECT.from(Candidates).where({ status: 'Approved' })
    );

    for (const cand of approvedCandidates) {
      await checkAndWithdrawCandidateFromOtherProjects(cand.ID, req);
    }
    if (global.io) global.io.emit('data_updated');
  });

  // === FIELD-LEVEL SECURITY: CANDIDATE DRAFTS MOVEMENT CONTROL ===
  srv.before("UPDATE", "Candidates.drafts", async (req) => {
    return await processCandidateDraftUpdateValidation(req);
  });

  // === LIFECYCLES AND CANDIDATE PROPOSITIONS ===
  srv.on("addCandidate", async (req) => {
    return await proposeNewCandidate(req);
  });

  srv.on("addPosition", async (req) => {
    return await proposeNewPosition(req);
  });

  srv.on("quickEditCandidate", [Candidates, Candidates.drafts], async (req) => {
    return await processQuickCandidateInlineEdit(req);
  });

  srv.on("removeCandidate", [Candidates, Candidates.drafts], async (req) => {
    return await processCandidateRemoval(req);
  });

  // === FINANCIAL SLOTS INLINE OPERATION INTERCEPTOR ===
  srv.on("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    return await processQuickFinanceInlineEdit(req, PositionMonthlyFinance);
  });
}

hrServiceHandler.executeGoogleSync = executeGoogleSync;
module.exports = hrServiceHandler;