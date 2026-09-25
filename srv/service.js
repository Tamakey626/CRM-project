const cds = require("@sap/cds");
const { syncEmployees } = require("./hrm-sync");
const { grantBulkPositionAccess, revokePositionAccess } = require('./utils/access-service');
const { getLogger } = require('./utils/logger-service');
const axios = require('axios');
const { parseRadarData, mapToCapEntities } = require('./radar-parser');

const {
  neutralizeFilter,
  checkIsRMOnly,
  checkAndWithdrawCandidateFromOtherProjects,
  validateSystemAdminAssignment,
  resolveAvailableDepartments,
  resolveUserContext
} = require('./helpers/cds-helpers');
const { maskSensitiveProjectDataForDM,
  maskSensitiveCandidateDataForDM
 } = require('./helpers/security-masks');
const { executeGoogleSync, fetchGoogleSheetData, importPositionsFromPnL } = require('./utils/google-sheets');
const {
  computeProjectAnalytics,
  autoUpdateProjectStatus,
  processProjectSaveValidation,
  validateProjectDatesAndWebhooks,
  updateProjectStatusViaAction,
  checkAndExpirePastProjects
} = require('./utils/project-calculators');
const { performQuickFinanceRecalculation } = require('./utils/finance-recalculator');
const { proposeNewCandidate, processCandidateHrmProfileLink } = require('./utils/candidate-service');
const {
  computePositionsRuntimeExtensions,
  processPositionCancellation,
  processPositionRequest,
  proposeNewPosition,
  processPositionUpdateValidation,
  processPositionRequestCancellation
} = require('./utils/position-calculators');
const { approveCandidate, rejectCandidate } = require('./utils/candidate-lifecycle');
const { deriveUiPage } = require('./utils/get-ui-context');
const { requestContext } = require('./utils/get-request-context');

const hrServiceHandler = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance } =
    srv.entities;

  const LOG_DB = getLogger('db');

  srv.on('error', (err, req) => {
    const ctx = requestContext.getStore();
    const uiPage = ctx?.uiPage || deriveUiPage(req);

    const status = err.status || err.statusCode || 500;
    const isCritical = status >= 500;

    const logPayload = {
      entity: req.target?.name,
      uiPage,
      operation: req.event,
      payload: req.data,
      reason: err.message,
      stack: err.stack,
      userId: req.user?.id
    };

    if (isCritical) {
      const logCritical = typeof LOG_DB.critical === 'function'
        ? LOG_DB.critical.bind(LOG_DB)
        : LOG_DB.error.bind(LOG_DB);

      logCritical(`[SERVER ERROR ${status}] ${err.message}`, logPayload);
    } else {
      LOG_DB.warn(`[CLIENT ERROR ${status}] ${err.message}`, logPayload);
    }
  });

  // Запуск фоновой синхронизации со справочниками HRM и других фоновых задач
  cds.once('served', async () => {
    const LOG_SYNC = getLogger('hrm-sync');
    const LOG_CRON = getLogger('cron')

    if (process.env.NODE_ENV === 'production' || process.env.ENABLE_HRM_SYNC === 'true') {
      LOG_SYNC.info('Starting HRM sync');
      try {
        await syncEmployees();
        LOG_SYNC.info('HRM sync completed successfully');
      } catch (err) {
        LOG_SYNC.error('HRM sync failed', { reason: err.message, stack: err.stack });
      }
    } else {
      LOG_SYNC.info('Local dev mode: skipping HRM sync, using mock CSV data');
    }

    setInterval(async () => {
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
        LOG_CRON.critical('Auto-finish cron job failed', { 
          reason: err.message, 
          stack: err.stack 
        });
      }
      await checkAndExpirePastProjects(LOG_CRON);
    }, 24 * 60 * 60 * 1000);
  });

  // ==========================================
  // ПРОВЕРКИ ПРАВ (FIELD-LEVEL SECURITY)
  // ==========================================
    // --- ПРОВЕРКА ПРАВ: ПРОЕКТЫ ---
srv.before("READ", ["Positions", "Positions.drafts"], (req) => {
    if (req.query && req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
      req.query.where(`(responsible = '${req.user.id}' or exists accesses[employee.email = '${req.user.id}'] or departmentConfig.rmEmail = '${req.user.id}' or exists departmentConfig.stakeholders[email = '${req.user.id}']) and positionStatus != 'Draft'`);
    }
    if (req.query && req.query.SELECT && req.query.SELECT.where) {
      neutralizeFilter(req.query.SELECT.where, 'status');
    }
  });

  srv.before("DELETE", ["Positions", "Positions.drafts"], (req) => {
      if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
        getLogger('auth').warn('Delete blocked: insufficient permissions', {
          userId: req.user.id,
          entity: 'Positions',
          payload: { attemptedId: req.data?.ID }
        });
        return req.error(403, "Forbidden.");
      }
  });

  // 2. Мгновенная блокировка удаления в UI (Draft режим)
  srv.before("DELETE", ["Positions", "Positions.drafts"], (req) => {
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Forbidden.");
    }
  });

srv.before("READ", ["Projects", "Projects.drafts"], (req) => {
    if (req.query && req.query.SELECT && req.query.SELECT.where) {
      neutralizeFilter(req.query.SELECT.where, 'positionStatus');
    }
  });
  srv.before("UPDATE", "Projects", async (req) => {
    // Админы и PM могут менять всё, пропускаем их
    if (req.user.is("Admin") || req.user.is("ProjectManager")) return;
    if (req.user.is("DeliveryManager")) {
      return req.error(403, "Delivery Managers cannot edit project details.");
    }

    // Ограничения исключительно для Resource Manager
    if (req.user.is("ResourceManager")) {
      const forbiddenFields = [
        "name",
        "description",
        "budget",
        "duration",
        "ownerEmail",
      ];
      const dbProject = await SELECT.one
        .from(Projects)
        .where({ ID: req.data.ID });
      if (!dbProject) return;

      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbProject[field]) {
              return req.error(
                403,
                `You are not allowed to modify project field (${field}). Only a Project Manager can do this.`
              );
        }
      }
    }
  });

  // ==========================================
  // POSITION SECURITY FIELD-LEVEL ACCESS CONTROL
  // ==========================================
  srv.before("UPDATE", "Positions", async (req) => {
// 1. Сначала отсекаем Delivery Manager (твой код)
    if (req.user.is("DeliveryManager")) {
      return req.error(403, "Delivery Managers are not allowed to edit positions.");
    }

    // 2. Затем передаем управление логике из dev-ветки (для RM, PM и Admin)
    await processPositionUpdateValidation(req);
  });

  // --- ПРОВЕРКА ПРАВ: ЗАПРЕТ УДАЛЕНИЯ ПОЗИЦИЙ ДЛЯ RM ---
  srv.before("SAVE", "Projects", async (req) => {
    await processProjectSaveValidation(req);
  });

  // ==========================================
  // ПРОВЕРКИ ПРАВ: ЗАЩИТА КНОПОК И ФИНАНСОВ
  // ==========================================

  // Финансовая таблица доступна только PM и Admin
  srv.before(["CREATE", "UPDATE", "DELETE"], "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Only Project Manager or Admin can edit the finance table.");
    }
  });

  // Кнопка быстрого редактирования финансов
  srv.before("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Only Project Manager or Admin can use quick finance edit.");
    }
  });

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

  srv.on("getUserInfo", async (req) => {
    return resolveUserContext(req);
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

    const isRMOnly = checkIsRMOnly(req);
    if (isRMOnly) {
        projects.forEach(p => {
            p.isStartProjectEnabled = false;
            p.isFinishProjectEnabled = false;
        });
    }

    maskSensitiveProjectDataForDM(data, req);
  });

  srv.after("READ", ["Candidates", "Candidates.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const cands = Array.isArray(data) ? data : [data];

    for (const c of cands) {
      c.isRM = isRMOnly;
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
  // ЭКШЕНЫ (ACTIONS)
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

  // 1. ПРЕВЬЮ ПОЗИЦИЙ ДЛЯ МОДАЛЬНОГО ОКНА
  srv.on("previewPnL", "Projects", async (req) => {
    const projectId = req.params[req.params.length - 1].ID;
    const project = await SELECT.one.from(Projects).where({ ID: projectId });

    if (!project || !project.googleSheetLink) {
      return req.error(400, "Please add a Google Sheet link to the project and save it first.");
    }

    try {
      const parsedData = await fetchGoogleSheetData(project, cds.tx(req));
      if (!parsedData || !parsedData.positions) return [];

      // Возвращаем облегченный список для отрисовки в UI
      return parsedData.positions.map(p => ({
        title: p.position,
        grade: p.grade,
        department: p.department
      }));
    } catch (e) {
      return req.error(500, "Error parsing spreadsheet: " + e.message);
    }
  });

  // 2. ВЫБОРОЧНЫЙ ИМПОРТ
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

  srv.before("UPDATE", "Candidates.drafts", async (req) => {
    const { cost, employee_ID } = req.data;
    if (cost === undefined && employee_ID === undefined) return;

    const candId =
      req.data.ID ||
      (req.params && req.params.length > 0
        ? req.params[req.params.length - 1].ID
        : null);
    if (!candId) return;

    const cand = await SELECT.one.from(req.target).where({ ID: candId });
    if (!cand) return;

    const posId = cand.position_ID;
    if (!posId) return;

    let pos = await SELECT.one.from(Positions.drafts).where({ ID: posId });
    if (!pos) pos = await SELECT.one.from(Positions).where({ ID: posId });
    if (!pos) return;

    let proj = await SELECT.one
      .from(Projects.drafts)
      .where({ ID: pos.project_ID });
    if (!proj)
      proj = await SELECT.one.from(Projects).where({ ID: pos.project_ID });
    if (!proj) return;

    const currentEmpId =
      employee_ID !== undefined ? employee_ID : cand.employee_ID;
    if (currentEmpId) {
      const emp = await SELECT.one.from(Employees).where({ ID: currentEmpId });

      if (
        emp &&
        pos.location &&
        pos.location !== "any" &&
        pos.location !== emp.location
      ) {
        req.warn({
          message: `Employee location (${emp.location}) does not match project location (${pos.location})`,
          target: "employee_ID",
        });
      }
    }
    if (global.io) {
      global.io.emit('data_updated');
    }
  });

  // === Lifecycles and Candidate Propositions ===
  srv.on("addCandidate", async (req) => {
    return await proposeNewCandidate(req);
  });


  srv.on("addPosition", async (req) => {
    return await proposeNewPosition(req);
  });

  srv.on("quickEditCandidate", [Candidates, Candidates.drafts], async (req) => {
    // Получаем ID кандидата из параметров запроса
    const rowId = req.params[req.params.length - 1].ID;
    const { cost, startDate, endDate } = req.data;

    // Обезопасим себя от null/undefined, если нужно
    const safeCost = parseFloat(cost) || 0;

    // Обновляем запись в базе данных
    await UPDATE(Candidates)
      .set({
        cost: safeCost,
        startDate: startDate,
        endDate: endDate
      })
      .where({ ID: rowId });

    req.info("Candidate details updated successfully!");

    // Обязательно возвращаем обновленную строку, чтобы UI применил SideEffects
    const updatedRow = await SELECT.one.from(Candidates).where({ ID: rowId });
    return updatedRow;
  });

  srv.on("removeCandidate", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;

    const candidate = await SELECT.one.from(Candidates).where({ ID: candidateId });
    if (!candidate) return req.error(404, "Candidate not found.");

    const posId = candidate.position_ID;

    await DELETE.from(Candidates).where({ ID: candidateId });

    if (posId) {
      const pos = await SELECT.one.from(Positions).where({ ID: posId });
      if (pos && pos.project_ID) {
        await autoUpdateProjectStatus(pos.project_ID, req);
      }
    }

    req.info("Candidate removed from the position.");
  });

  srv.on("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    const rowId = req.params[req.params.length - 1].ID;
    const { paid, worked, netProfit } = req.data;

    await UPDATE(PositionMonthlyFinance)
      .set({ paid: parseFloat(paid) || 0, worked: parseFloat(worked) || 0, netProfit: parseFloat(netProfit) || 0 })
      .where({ ID: rowId });

    const updatedRow = await SELECT.one.from(PositionMonthlyFinance).where({ ID: rowId });

    await performQuickFinanceRecalculation(updatedRow, req);

    req.info("Finance record updated successfully!");
    return updatedRow;
  });
}

hrServiceHandler.executeGoogleSync = executeGoogleSync;
module.exports = hrServiceHandler;