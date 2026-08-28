const cds = require("@sap/cds");
const { syncEmployees } = require("./hrm-sync");
const { stack } = require("@sap/cds/lib/utils/cds-utils");
const { parsePnLData } = require('./pnl-parser');
const {
    sendGroupedEmailNotification,
    sendProjectChatNotification,
    sendCandidateAddedNotification,
    sendCandidateApprovedNotification,
    sendCandidateRejectedNotification
} = require('./notifications');
const {
  neutralizeFilter,
  calculateDurationInMonths,
  checkIsRMOnly,
  checkAndRevertPositionStatus,
  checkAndWithdrawCandidateFromOtherProjects
} = require('./utils/cds-helpers');
const { executeGoogleSync, fetchGoogleSheetData } = require('./utils/google-sheets');
const { computeProjectAnalytics, autoUpdateProjectStatus } = require('./utils/project-calculators');
const { performQuickFinanceRecalculation } = require('./utils/finance-recalculator');

const hrServiceHandler = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance, SystemAdmins } =
    srv.entities;

  // Запуск фоновой синхронизации со справочниками HRM и других фоновых задач
  cds.once('served', async () => {

    // ==========================================
    // 1. ТВОЙ СТАРЫЙ КОД (Синхронизация HRM)
    // ==========================================
    if (process.env.NODE_ENV === 'production' || process.env.ENABLE_HRM_SYNC === 'true') {
      console.log('--- Starting HRM Sync... ---');
      try {
        await syncEmployees();
      } catch (err) {
        console.error('Initial background sync failed:', err);
      }
    } else {
      console.log('--- Local Dev Mode: Skipping heavy HRM Sync. Using mock Employees from CSV ---');
    }

    // ==========================================
    // 2. НАШ НОВЫЙ КОД (Авто-закрытие проектов)
    // ==========================================

  if (process.env.NODE_ENV !== 'test') {   // Запускать таймер только если это НЕ тестовая среда Jest
    setInterval(async () => {
        try {
          console.log('--- Checking for expired projects ---');
          const tx = cds.tx();
          // Получаем сегодняшнюю дату в формате YYYY-MM-DD
          const today = new Date().toISOString().split('T')[0];

          // Ищем проекты со статусом Active, у которых endDate наступил вчера или раньше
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
            console.log(`[Auto-Finish] Successfully moved ${expiredProjects.length} projects to Finished status.`);

            // Обновляем фронтенд по вебсокету
            if (global.io) global.io.emit('data_updated');
          }
          await tx.commit();
        } catch (err) {
          console.error('Error in auto-finish cron job:', err);
        }
      }, 24 * 60 * 60 * 1000); // Таймер сработает через 24 часа после старта и будет крутиться каждый день
    }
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

  // --- ПРОВЕРКА ПРАВ: ПОЗИЦИИ ---
  srv.before("UPDATE", "Positions", async (req) => {
    // Админы и PM могут менять всё
    if (req.user.is("Admin") || req.user.is("ProjectManager")) return;

    if (req.user.is("ResourceManager")) {
      const posId = req.data.ID;
      if (!posId) return;

      const dbPos = await SELECT.one.from(Positions).where({ ID: posId });
      if (!dbPos) return;

      // 1. Проверяем, является ли он прямым ответственным
      let hasAccess = (dbPos.responsible === req.user.id);

      // 2. Если нет, проверяем, не дали ли ему делегированный доступ
      if (!hasAccess) {
        const { PositionAccesses, Employees } = srv.entities;
        const emp = await SELECT.one.from(Employees).where({ email: req.user.id });
        if (emp) {
            const accessRecord = await SELECT.one.from(PositionAccesses).where({ position_ID: posId, employee_ID: emp.ID });
            if (accessRecord) hasAccess = true;
        }
      }

      if (!hasAccess) {
        return req.error(
          403,
          "You cannot edit this position because you are not its responsible manager and you have not been granted access."
        );
      }

      const forbiddenFields = ["title", "tasks", "requirements", "notes", "responsible"];
      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbPos[field]) {
          return req.error(
            403,
            "You do not have permission to change the title, description, or responsible manager of this position."
          );
        }
      }
    }
  });
  // --- ПРОВЕРКА ПРАВ: ЗАПРЕТ УДАЛЕНИЯ ПОЗИЦИЙ ДЛЯ RM ---
  srv.before("SAVE", "Projects", async (req) => {
    const { positions, ID: projectId } = req.data;
    const project = req.data[0];
    const startDates = [] ;
    const endDates=[];
    console.log(positions )
    positions.forEach(pos => {
      console.log(pos.startDate,pos.endDate);
      pos.startDate && startDates.push(new Date(pos.startDate))
      pos.endDate && endDates.push(new Date(pos.endDate))
    });
    console.log(startDates,endDates);
    if (startDates.length > 0 && endDates.length > 0) {
      const startTimestamps = startDates.map(date => date.getTime());
      const endTimestamps = endDates.map(date => date.getTime());
      
      const minTimestamp = Math.min(...startTimestamps);
      const maxTimestamp = Math.max(...endTimestamps);

      const smallestDateString = new Date(minTimestamp).toISOString().split('T')[0];
      const biggestDateString = new Date(maxTimestamp).toISOString().split('T')[0];

      req.data.endDate = biggestDateString;
      req.data.startDate = smallestDateString
      
      console.log('Самая ранняя дата (Мин):', smallestDateString);
      console.log('Самая поздняя дата (Макс):', biggestDateString);
    }
    // Защита: RM не может удалять позиции из проекта (Админ и PM - могут)
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
      const dbPositions = await SELECT.from(Positions).where({
        project_ID: projectId,
      });
      if (positions && dbPositions.length > positions.length) {
        return req.error(
          403,
          "You do not have permission to delete positions from the project. Contact the Project Manager."
        );
      }
    }

    if (!positions || positions.length === 0) return;

    const candidateEmployeeIds = [];
    const activeCandidates = [];

    positions.forEach((pos) => {
      if (pos.candidates && pos.candidates.length > 0) {
        pos.candidates.forEach((candidate) => {
          if (candidate.employee_ID && candidate.status !== "Rejected") {
            candidateEmployeeIds.push(candidate.employee_ID);
            activeCandidates.push(candidate);
          }
        });
      }
    });

    if (candidateEmployeeIds.length === 0) return;

    // Проверка №3: Обязательный Cost
    for (const candidate of activeCandidates) {
      if (!candidate.cost || candidate.cost <= 0) {
        return req.error(
          400,
          "Please specify the Cost for the selected candidate."
        );
      }
    }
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

  // Создание позиции
  srv.before("addPosition", "Projects", async (req) => {
    if (!req.user.is("ProjectManager") && !req.user.is("Admin")) {
      return req.error(403, "Only Project Manager or Admin can add new positions.");
    }
  });


  // ==========================================
  // БИЗНЕС-ЛОГИКА ПРОЕКТОВ И РАСЧЕТЫ
  // ==========================================

  srv.before(["CREATE", "UPDATE"], "Projects", async (req) => {
    const { startDate, endDate, googleChatWebhook } = req.data;

    if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
      return req.error(
        400,
        "Project start date cannot be later than its end date."
      );
    }

    if (googleChatWebhook && !googleChatWebhook.startsWith('https://chat.googleapis.com/v1/spaces/')) {
      return req.error(
        400,
        "Please provide a valid Google Chat Webhook URL (must start with https://chat.googleapis.com/v1/spaces/...).",
        "googleChatWebhook"
      );
    }

    if (startDate && endDate) {
      req.data.duration = calculateDurationInMonths(startDate, endDate);
    }
  });

  srv.before("CREATE", "Projects", async (req) => {
    if (req.user.is("ProjectManager")) {
      req.data.ownerEmail = req.user.id;
    }
  });

  srv.after("READ", ["Positions", "Positions.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const positions = Array.isArray(data) ? data : [data];
    const posIds = positions.map(p => p.ID).filter(Boolean);

    if (posIds.length > 0) {
      // 1. Читаем финансы
      const allFinance = await SELECT.from(PositionMonthlyFinance)
        .where({ position_ID: { in: posIds } });
      const financeByPosition = Object.groupBy(allFinance, f => f.position_ID);

      // 2. УМНАЯ ПРОВЕРКА КАНДИДАТОВ И СТАТУСОВ
      const CandEntity = req.target.name === "HRService.Positions.drafts" ? Candidates.drafts : Candidates;
      const allCandidates = await SELECT.from(CandEntity)
        .columns('position_ID', 'status')
        .where({ position_ID: { in: posIds } });
      const candsByPos = Object.groupBy(allCandidates, c => c.position_ID);

      // Reading positionStatus from the service entity projection
      const PosEntity = req.target.name === "HRService.Positions.drafts" ? Positions.drafts : Positions;
      const dbPositions = await SELECT.from(PosEntity)
        .columns('ID', 'positionStatus')
        .where({ ID: { in: posIds } });
      const statusMap = new Map(dbPositions.map(p => [p.ID, p.positionStatus]));

      for (const pos of positions) {
        if (!pos.ID) continue;
        pos.isRM = isRMOnly;
        pos.editControl = isRMOnly ? 1 : 3;
        // Достаем всех кандидатов текущей позиции
        const posCandidates = candsByPos[pos.ID] || [];
        const isOccupied = posCandidates.some(c => c.status === 'Approved');

        const hasProposed = posCandidates.some(c => c.status === 'Proposed');
        // Получаем 100% точный статус прямо из базы данных (на случай если Fiori его не запросил)
        const realStatus = statusMap.get(pos.ID) || 'Draft';

        if (isOccupied) {
            pos.positionStatus = 'Filled';
            pos.criticality = 3;
            pos.isActionEnabled = false;
        } else if (hasProposed) {
            // Если есть предложенные кандидаты, статус In review
            pos.positionStatus = realStatus === 'Draft' ? 'Draft' : 'In review';
            pos.isActionEnabled = (pos.positionStatus === 'Open' || pos.positionStatus === 'In review' || pos.positionStatus === 'Draft');
        } else {
            // Теперь мы опираемся на реальный статус из БД, а не на урезанный как фронтенда
            pos.positionStatus = realStatus === 'Draft' ? 'Draft' : 'Open';

            // Добавлять кандидатов можно ТОЛЬКО в открытые позиции
            pos.isActionEnabled = (pos.positionStatus === 'Open' || pos.positionStatus === 'Draft');
        }

        // 3. Считаем финансы
        const finance = financeByPosition[pos.ID] || [];
        const calcPaid = finance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
        const calcWorked = finance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
        const calcNetProfit = finance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);
        pos.totalPaid = parseFloat(calcPaid.toFixed(2));
        pos.totalWorked = parseFloat(calcWorked.toFixed(2));
        pos.totalNetProfit = parseFloat(calcNetProfit.toFixed(2));

        if (realStatus === 'Cancelled') {
            pos.positionStatus = 'Cancelled';
            pos.criticality = 0; // Серый цвет
            pos.isActionEnabled = false;
            pos.isDeletable = false;
            pos.isCancelPositionEnabled = false;
        } else {
            if (realStatus === 'Draft' || (realStatus === 'Open' && posCandidates.length === 0)) {
                pos.isDeletable = true;          // Можно удалять крестиком
                pos.isCancelPositionEnabled = false; // Кнопка Cancel скрыта
            } else {
                pos.isDeletable = false;         // Крестик скрыт!
                pos.isCancelPositionEnabled = true;  // Показываем кнопку Cancel
            }
        }
      }
    }
  });

  srv.on("getUserInfo", async (req) => {
    const isRM = checkIsRMOnly(req);
    const isAdmin = req.user.is("Admin");
    return { 
        isRM: isRM, 
        canCreate: !isRM, 
        isAdmin: isAdmin
    };
  });

  // ==========================================
  // РАСЧЕТЫ ДЛЯ ПРОЕКТОВ (Только чтение, OData-строки)
  // ==========================================
  srv.after("READ", ["Projects", "Projects.drafts"], async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];
    await computeProjectAnalytics(projects, req);
  });

  srv.after("READ", ["Candidates", "Candidates.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const cands = Array.isArray(data) ? data : [data];

    for (const c of cands) {
      c.isRM = isRMOnly; // Заполняем флаг
    }
  });

  // ==========================================
  // ВАЛИДАЦИЯ АДМИНИСТРАТОРОВ (ЗАЩИТА ОТ ДУБЛИКАТОВ)
  // ==========================================
  srv.before("SAVE", "SystemAdmins", async (req) => {
    const { employee_ID, ID } = req.data;
    if (!employee_ID) return;

    const { SystemAdmins: SystemAdminsDB, Employees } = cds.entities('my.hrms');

    // 1. Проверяем, не является ли он уже администратором в самой таблице Employees
    const emp = await SELECT.one.from(Employees).where({ ID: employee_ID });
    if (emp && emp.isAdmin) {
      return req.error(
        400,
        "Этот сотрудник уже обладает правами администратора по умолчанию (из HRM).",
        "in/employee_ID"
      );
    }

    // 2. Проверяем дубликаты в реестре SystemAdmins
    const existing = await SELECT.one.from(SystemAdminsDB).where({
      employee_ID: employee_ID,
      ID: { '!=': ID }
    });

    if (existing) {
      return req.error(
        400,
        "Этот сотрудник уже добавлен в список администраторов.",
        "in/employee_ID"
      );
    }
  });


  // ==========================================
  // ЭКШЕНЫ (ACTIONS)
  // ==========================================

  srv.on("cancelRequest", [Positions, Positions.drafts], async (req) => {
    const { Candidates, Positions } = cds.entities('my.hrms');
    const posId = req.params[req.params.length - 1].ID;

    const pos = await SELECT.one.from(Positions).where({ ID: posId });
    if (!pos) return req.error(404, "Position not found.");

    // Наша защита из предыдущего шага
    const approvedCands = await SELECT.from(Candidates).where({ position_ID: posId, status: "Approved" });
    if (approvedCands.length > 0) {
      return req.error(400, "Cannot revert position to Draft because it already has an approved candidate.");
    }

    // 1. Меняем статус позиции на Draft
    await UPDATE(Positions).set({ status: "Draft" }).where({ ID: posId });

    // 2. ЗАПУСКАЕМ АВТООБНОВЛЕНИЕ СТАТУСА ПРОЕКТА
    if (pos.project_ID) {
      await autoUpdateProjectStatus(pos.project_ID, req);
    }

    req.info("Request canceled. Position status changed to Draft.");
  });

  srv.on("sendRequest", [Positions, Positions.drafts], async (req) => {
    const posId = (req.params && req.params.length > 0) ? req.params[req.params.length - 1].ID : req.data.ID;
    if (!posId) return req.error(400, "Position ID is missing");

    const { Candidates, Positions, Projects } = cds.entities('my.hrms');

    // --- НАШИ ИЗМЕНЕНИЯ ДЛЯ IN REVIEW ---
    const approvedCands = await SELECT.from(Candidates).where({ position_ID: posId, status: "Approved" });
    const proposedCands = await SELECT.from(Candidates).where({ position_ID: posId, status: "Proposed" });
    
    let targetStatus = "Open";
    if (approvedCands.length > 0) targetStatus = "Filled";
    else if (proposedCands.length > 0) targetStatus = "In review";
    // ------------------------------------

    // 1. Меняем статус позиции
    await UPDATE(Positions).with({ status: targetStatus }).where({ ID: posId });

    // 2. ЗАПУСКАЕМ АВТООБНОВЛЕНИЕ СТАТУСА ПРОЕКТА (из ветки main)
    const pos = await SELECT.one.from(Positions).where({ ID: posId });
    if (pos && pos.project_ID) {
      await autoUpdateProjectStatus(pos.project_ID, req);

      // 3. НОТИФИКАЦИИ (из твоей ветки feature/notifications)
      // Нам нужен объект проекта, чтобы передать его в письмо/чат
      const proj = await SELECT.one.from(Projects).where({ ID: pos.project_ID });

      if (proj && pos.responsible) {
        // --- ГРУППИРОВКА ПИСЕМ В ОДНО (ЧЕРЕЗ ГЛОБАЛЬНЫЙ КОНТЕКСТ) ---
        // 1. Создаем Map (корзину) в рамках единого Batch-запроса от Fiori
        req.context._emailQueue = req.context._emailQueue || new Map();

        // 2. Ключ группировки: email RM + ID проекта
        const key = `${pos.responsible}|${proj.ID}`;
        const rmEmp = await SELECT.one.from(Employees).where({ email: pos.responsible });
        if (!req.context._emailQueue.has(key)) {
          // Если для этого RM еще нет корзины, создаем её
          req.context._emailQueue.set(key, {
            rmEmail: pos.responsible,
            rmGoogleId: rmEmp ? rmEmp.googleId : null,
            project: proj,
            positions: []
          });
        }

        // 3. Кладем позицию в корзину нужного RM
        req.context._emailQueue.get(key).positions.push(pos);

        // 4. Ставим таймер на полсекунды
        if (!req.context._emailTimeout) {
          req.context._emailTimeout = setTimeout(() => {
            const groups = Array.from(req.context._emailQueue.values());
            req.context._emailQueue.clear(); // clearing queue

            // Специальная корзина для чата (группируем по проектам)
            const chatProjects = new Map();

            for (const group of groups) {
              // Send grouped email to each RM
              sendGroupedEmailNotification(group.rmEmail, group.positions, group.project)
                .catch(err => console.error("Error sending email:", err));

              // Собираем данные для Google Chat в новую структуру
              if (!chatProjects.has(group.project.ID)) {
                chatProjects.set(group.project.ID, {
                  project: group.project,
                  rmGroups: [] // Сюда сложим всех RM этого проекта
                });
              }
              chatProjects.get(group.project.ID).rmGroups.push({
                rmEmail: group.rmEmail,
                rmGoogleId: group.rmGoogleId,
                positions: group.positions
              });
            }

            // Отправляем единое уведомление в чат (один заголовок + ответы)
            for (const chatData of chatProjects.values()) {
                sendProjectChatNotification(chatData.project, chatData.rmGroups)
                .catch(err => console.error("Error sending to Chat:", err));
            }
          }, 500);
        }
      }
    }

    req.info(`Request sent! Position status updated to ${targetStatus}.`);
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    // При старте ставим статус Active и запоминаем, что проект был начат
    await UPDATE(req.subject).with({ status: "Active", isStarted: true });
    req.info("Project started! Good luck, team.");
  });

  srv.on("finishProject", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "Finished" });
    req.info("Project marked as Finished!");
  });

  srv.on("cancelPosition", [Positions, Positions.drafts], async (req) => {
    const posId = (req.params && req.params.length > 0) ? req.params[req.params.length - 1].ID : req.data.ID;
    if (!posId) return req.error(400, "Position ID is missing");

    const tx = cds.tx(req);
    const { Positions, Candidates, PositionMonthlyFinance, Projects } = cds.entities('my.hrms');

    const pos = await tx.run(SELECT.one.from(Positions).where({ ID: posId }));
    if (!pos) return req.error(404, "Position not found");
    if (pos.status === 'Cancelled') return req.info("Position is already cancelled.");

    const cands = await tx.run(SELECT.from(Candidates).where({ position_ID: posId }));
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const currentMonthStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;

    for (const cand of cands) {
      if (cand.status === 'Proposed') {
        await tx.run(UPDATE(Candidates).set({ status: 'Rejected', rejectReason: 'Position cancelled' }).where({ ID: cand.ID }));
      } else if (cand.status === 'Approved') {
        await tx.run(UPDATE(Candidates).set({ endDate: todayStr }).where({ ID: cand.ID }));
      }
    }

    const finances = await tx.run(SELECT.from(PositionMonthlyFinance).where({ position_ID: posId }));
    for (const fin of finances) {
      if (fin.month > currentMonthStr) {
        await tx.run(UPDATE(PositionMonthlyFinance).set({ paid: 0, worked: 0, netProfit: 0 }).where({ ID: fin.ID }));
      }
    }

    await tx.run(UPDATE(Positions).set({ status: 'Cancelled' }).where({ ID: posId }));

    if (pos.project_ID) {
      await autoUpdateProjectStatus(pos.project_ID, req);
      await tx.run(UPDATE(Projects).set({ modifiedAt: today.toISOString() }).where({ ID: pos.project_ID }));
      // Оставляем обычный вызов сокета без задержек
      if (global.io) global.io.emit('data_updated'); 
    }

    req.info("Position successfully cancelled.");
    return await tx.run(SELECT.one.from(req.target).where({ ID: posId }));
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
        parserCell: p.parserCell,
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
    const projectId = req.params[req.params.length - 1].ID;
    const { selectedCells } = req.data; // Массив ['C25', 'C36'] от фронтенда

    if (!selectedCells || selectedCells.length === 0) {
      return req.info("Import canceled: no positions selected.");
    }

    const tx = cds.tx(req);
    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));

    try {
      const parsedData = await fetchGoogleSheetData(project, tx);
      if (!parsedData) return req.error(404, "No data found in the spreadsheet.");

      // 1. ФИЛЬТРУЕМ ПОЗИЦИИ: Оставляем только те, что выбрал PM в чекбоксах!
      const positionsToImport = parsedData.positions.filter(p => selectedCells.includes(p.parserCell));

      // 2. Вычисляем границы дат: берем текущие даты проекта за основу, 
      // чтобы новые позиции могли только "расширять" проект, а не сужать его.
      let minStart = project.startDate || null;
      let maxEnd = project.endDate || null;

      positionsToImport.forEach(p => {
        if (p.startDate) {
          // Если текущей даты старта нет, ИЛИ новая дата старта раньше текущей
          if (!minStart || p.startDate < minStart) minStart = p.startDate;
        }
        if (p.endDate) {
          // Если текущей даты конца нет, ИЛИ новая дата конца позже текущей
          if (!maxEnd || p.endDate > maxEnd) maxEnd = p.endDate;
        }
      });

      // 3. Обновляем даты проекта динамически
      if (minStart && maxEnd) {
        const calcDuration = calculateDurationInMonths(minStart, maxEnd);
        await tx.run(UPDATE(Projects).set({
          startDate: minStart,
          endDate: maxEnd,
          duration: calcDuration
        }).where({ ID: projectId }));
      }

      const allPosDepts = await tx.run(SELECT.from('my.hrms.PositionDepartments'));
      const dbPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
      const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();

      for (const parsed of positionsToImport) {
        const posDept = allPosDepts.find(pd => (pd.positionTitle || '').toLowerCase() === (parsed.position || '').toLowerCase());
        const deptId = posDept ? posDept.defaultDepartment_ID : null;
        let dbPos = dbPositions.find(p => p.parserCell === parsed.parserCell);
        if (!dbPos) {
          dbPos = dbPositions.find(p => (p.title || '').toLowerCase() === parsed.position.toLowerCase());
        }

        let posId;
        if (dbPos) {
          posId = dbPos.ID;
          await tx.run(UPDATE(Positions).set({
            title: parsed.position,
            departmentConfig_ID: deptId,
            grade: parsed.grade || dbPos.grade,
            responsible: parsed.responsibleRM || dbPos.responsible,
            parserCell: parsed.parserCell,
            plannedCost: parsed.salaryGross || 0,
            startDate: parsed.startDate || dbPos.startDate,
            endDate: parsed.endDate || dbPos.endDate
          }).where({ ID: posId }));
        } else {
          posId = cds.utils.uuid();
          await tx.run(INSERT.into(Positions).entries({
            ID: posId,
            project_ID: projectId,
            title: parsed.position,
            departmentConfig_ID: deptId,
            grade: parsed.grade,
            location: "any",
            responsible: parsed.responsibleRM || "",
            parserCell: parsed.parserCell,
            plannedCost: parsed.salaryGross || 0,
            startDate: parsed.startDate,
            endDate: parsed.endDate,
            status: 'Draft',
            IsActiveEntity: true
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
              paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit,
              IsActiveEntity: true
            }));
          }
        }
      }

      req.on('succeeded', () => {
        if (global.io) global.io.emit('data_updated');
      });
      req.info(`Successfully imported positions: ${positionsToImport.length}`);

    } catch (e) {
      console.error("[Manual Sync Error]", e);
      req.error(500, "Error parsing spreadsheet: " + e.message);
    }
  });

  srv.on("giveAccess", "Projects", async (req) => {
    const projectId = req.params[req.params.length - 1].ID;
    const { employee_ID, position_IDs } = req.data;
    const { PositionAccesses } = srv.entities;

    if (!employee_ID || !position_IDs || position_IDs.length === 0) {
      return req.error(400, "Please select an employee and at least one position.");
    }

    const tx = cds.tx(req);
    let count = 0;

    for (const posId of position_IDs) {
      // Проверяем, нет ли уже такого доступа
      const exists = await tx.run(
        SELECT.one.from(PositionAccesses).where({ position_ID: posId, employee_ID: employee_ID })
      );
      if (!exists) {
        await tx.run(INSERT.into(PositionAccesses).entries({
          ID: cds.utils.uuid(),
          project_ID: projectId,
          position_ID: posId,
          employee_ID: employee_ID
        }));
        count++;
      }
    }
    
    req.info(`Successfully granted access to ${count} positions!`);
  });

  srv.on("revokeAccess", "Projects", async (req) => {
    const { access_ID } = req.data;
    const { PositionAccesses } = srv.entities;
    
    await cds.tx(req).run(DELETE.from(PositionAccesses).where({ ID: access_ID }));
    req.info("Access revoked successfully.");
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
    const candidateId = req.params[req.params.length - 1].ID;
    const tx = cds.tx(req);

    // FIX: Include employee_ID in the query
    const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID", "employee_ID").where({ ID: candidateId }));
    if (!candidate) return req.error(404, "Candidate not found");

    let projectId = null;
    if (candidate.position_ID) {
      const PosEntity = req.target.name.includes('drafts') ? Positions.drafts : Positions;
      const pos = await tx.run(SELECT.one.from(PosEntity).columns("project_ID").where({ ID: candidate.position_ID }));
      if (pos) projectId = pos.project_ID;
    }

    const approvedInPos = await tx.run(SELECT.from(Candidates).where({ position_ID: candidate.position_ID, status: "Approved" }));
    if (approvedInPos.length >= 2) {
      return req.error(400, "This position is already filled with 2 candidates.");
    }

    await tx.run(UPDATE(req.target).set({ status: "Approved" }).where({ ID: candidateId }));

    await UPDATE(Positions)
      .set({ status: "Filled" })
      .where({ ID: candidate.position_ID });

    if (projectId) {
      const proj = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
      const pos = await tx.run(SELECT.one.from(Positions).where({ ID: candidate.position_ID }));
      await autoUpdateProjectStatus(projectId, req); 
      const emp = await tx.run(SELECT.one.from(Employees).where({ ID: candidate.employee_ID }));

      if (proj && pos && emp) {
        const rmEmp = await tx.run(SELECT.one.from(Employees).where({ email: pos.responsible }));
        const pmEmp = await tx.run(SELECT.one.from(Employees).where({ email: proj.ownerEmail }));
        sendCandidateApprovedNotification(
          pos.responsible, 
          proj.ownerEmail, 
          emp, 
          pos, 
          proj,
          rmEmp ? rmEmp.googleId : null,
          pmEmp ? pmEmp.googleId : null
        ).catch(console.error);
      }
      
      await tx.run(UPDATE(Projects)
          .set({ modifiedAt: new Date().toISOString() })
          .where({ ID: projectId }));

      req.info("Candidate approved successfully.");
      if (global.io) {
        global.io.emit('data_updated');
      }
      return await tx.run(SELECT.one.from(req.target).where({ ID: candidateId }));
    }
  });

  // --- ИСПРАВЛЕННЫЙ ЭКШЕН ОТКЛОНЕНИЯ ---
  srv.on("rejectCandidate", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;
    const { reason } = req.data;

    if (!reason || reason.trim() === "") {
      return req.error(400, "A rejection reason is required.");
    }

    const tx = cds.tx(req);

    // FIX: Include employee_ID in the query
    const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID", "employee_ID").where({ ID: candidateId }));
    let projectId = null;

    if (candidate && candidate.position_ID) {
      const PosEntity = req.target.name.includes('drafts') ? Positions.drafts : Positions;
      const pos = await tx.run(SELECT.one.from(PosEntity).columns("project_ID").where({ ID: candidate.position_ID }));
      if (pos) projectId = pos.project_ID;
    }

    await tx.run(UPDATE(req.target)
      .set({ status: "Rejected", rejectReason: reason })
      .where({ ID: candidateId })
    );

    if (candidate && candidate.position_ID) {
      await checkAndRevertPositionStatus(candidate.position_ID, tx);

      const pos = await tx.run(SELECT.one.from(Positions).where({ ID: candidate.position_ID }));
      const proj = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
      const emp = await tx.run(SELECT.one.from(Employees).where({ ID: candidate.employee_ID }));

      if (pos && proj && emp) {
        const rmEmp = await tx.run(SELECT.one.from(Employees).where({ email: pos.responsible }));
        const pmEmp = await tx.run(SELECT.one.from(Employees).where({ email: proj.ownerEmail }));
        sendCandidateRejectedNotification(
          pos.responsible,
          reason,
          emp,
          pos,
          proj,
          rmEmp ? rmEmp.googleId : null
        ).catch(console.error);
      }
    }

    if (projectId) {
      await autoUpdateProjectStatus(projectId, req);

      await tx.run(UPDATE(Projects)
          .set({ modifiedAt: new Date().toISOString() })
          .where({ ID: projectId }));

      return await tx.run(SELECT.one.from(req.target).where({ ID: candidateId }));
    }

    req.info("Candidate rejected. Reason saved.");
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

    const currentCost = cost !== undefined ? cost : cand.cost;
    if (currentCost > 0) {
      if (proj.budget && Number(currentCost) > proj.budget - proj.usedBudget) {
        req.warn({
          message: `Candidate cost (${currentCost}) exceeds the project's total budget (${proj.budget})`,
          target: "cost",
        });
      }
    }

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

  srv.on("addCandidate", async (req) => {
    const tx = cds.tx(req);
    const positionId = req.params[req.params.length - 1].ID;
    const { employee_ID, cost, startDate, endDate } = req.data;
    
    const dbPositions = cds.entities('my.hrms').Positions;
    const dbProjects = cds.entities('my.hrms').Projects;

    if (!employee_ID || !cost || cost <= 0) {
      return req.error(400, "Please select an Employee and specify a valid Cost.");
    }
    const pos = await tx.run(
      SELECT.one.from(dbPositions)
        .where({ ID: positionId })
        .forUpdate() 
    );

    if (!pos) {
      return req.error(404, "Position not found.");
    }

    //УМНАЯ ПРОВЕРКА ВМЕСТО ТЕКСТОВОГО СТАТУСА
    const approvedCands = await tx.run(
      SELECT.from(Candidates).where({ position_ID: positionId, status: "Approved" })
    );
    
    if (approvedCands.length > 0) {
      return req.error(422, "Position is already filled (has an approved candidate).");
    }

    const existsInCandidates = await tx.run(
      SELECT.one.from(Candidates).columns("ID").where({ position_ID: positionId, employee_ID: employee_ID })
    );
    
    if (existsInCandidates) {
      return req.error(422, "This employee is already assigened as a candidate");
    }

    if (pos.project_ID) {
      // Блокируем проект, чтобы безопасно пересчитать бюджет и статусы
      const proj = await tx.run(
        SELECT.one.from(dbProjects)
          .where({ ID: pos.project_ID })
          .forUpdate() 
      );

      if (proj) {
        if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
          return req.error(400, "Дата начала работы не может быть позже даты окончания.", "startDate");
        }

        if (
          startDate &&
          proj.startDate &&
          new Date(startDate) < new Date(proj.startDate)
        ) {
          req.warn(
            400,
            `Warning: Candidate starts before the project start date (${proj.startDate}).`,
            "startDate"
          );
        }

        if (
          endDate &&
          proj.endDate &&
          new Date(endDate) > new Date(proj.endDate)
        ) {
          req.warn(
            400,
            `Warning: Candidate will work past the project end date (${proj.endDate}).`,
            "endDate"
          );
        }

        if (
          proj.budget &&
          Number(cost) > proj.budget - (proj.usedBudget || 0)
        ) {
          req.warn(
            "Warning: This candidate's cost exceeds the remaining project budget!"
          );
        }

        const emp = await tx.run(
          SELECT.one.from(Employees).where({ ID: employee_ID })
        );
        if (
          emp &&
          pos.location && 
          pos.location !== "any" && 
          pos.location !== emp.location
        ) {
          req.warn(
            `Warning: Employee location (${emp.location}) does not match project location (${pos.location})`
          );
        }
      }
    }

    await tx.run(
      INSERT.into(Candidates).entries({
        ID: cds.utils.uuid(),
        position_ID: positionId,
        employee_ID: employee_ID,
        cost: cost,
        status: "Proposed",
        startDate: startDate,
        endDate: endDate,
      })
    );

    // --- 1. МЕНЯЕМ СТАТУС ПОЗИЦИИ ---
    if (pos.status === 'Open') {
        await tx.run(
          UPDATE(Positions).set({ status: 'In review' }).where({ ID: positionId })
        );
    }

    // --- 2. ЯДЕРНЫЙ СБРОС КЭША ПРОЕКТА ---

    if (pos && pos.project_ID) {
    const proj = await SELECT.one.from(Projects).where({ ID: pos.project_ID });
    const emp = await SELECT.one.from(Employees).where({ ID: employee_ID });
    
    // Ensure we fetch the full position object including the title!
    const fullPos = await SELECT.one.from(Positions).where({ ID: pos.ID });

    if (proj && emp && fullPos) {
        const pmEmp = await SELECT.one.from(Employees).where({ email: proj.ownerEmail });
        const pmGoogleId = pmEmp ? pmEmp.googleId : null;

        sendCandidateAddedNotification(proj.ownerEmail, emp, fullPos, proj, pmGoogleId).catch(console.error);
    }

    await autoUpdateProjectStatus(pos.project_ID, req); 
    
    await tx.run(
        UPDATE(Projects)
        .set({ modifiedAt: new Date().toISOString() })
        .where({ ID: pos.project_ID })
    );
};

    req.info("Candidate successfully added to the position!");

    if (global.io) {
      req.on('succeeded', () => {
        global.io.emit('data_updated');
      });
    }
    return;
});

  srv.on("addPosition", async (req) => {
    const proj = await SELECT.one.from(req.subject);
    if (!proj) return req.error(404, "Project not found");

    const { title, tasks, requirements, notes, location, responsible, stack, grade, parserCell } = req.data;

    if (!title || !responsible) {
      return req.error(
        400,
        "Please provide a Title and assign a Responsible RM."
      );
    }

    if (proj.ownerEmail !== req.user.id && !req.user.is("Admin")) {
      return req.error(403, "You can only add positions to your own projects.");
    }

    const isActive = proj.IsActiveEntity;
    const monthlyEntries = [];
    const currentYear = new Date().getFullYear();

    for (let i = 1; i <= 12; i++) {
      const monthStr = String(i).padStart(2, "0");

      monthlyEntries.push({
        ID: cds.utils.uuid(),
        IsActiveEntity: isActive,
        month: `${currentYear}-${monthStr}`,
        paid: 0.0,
        worked: 0.0,
        netProfit: 0.0,
      });
    }
    const posDept = await SELECT.one.from('my.hrms.PositionDepartments').where({ positionTitle: title });
    const deptId = posDept ? posDept.defaultDepartment_ID : null;
    const posId = cds.utils.uuid(); // <-- СОХРАНЯЕМ СГЕНЕРИРОВАННЫЙ ID

    await INSERT.into(Positions).entries({
      ID: posId, // <-- Используем переменную
      IsActiveEntity: isActive,
      project: { ID: proj.ID },
      title: title,
      departmentConfig_ID: deptId,
      tasks: tasks,
      requirements: requirements,
      notes: notes,
      location: location || "any",
      responsible: responsible,
      stack: stack || "",
      grade: grade || "",
      status: "Draft",
      parserCell: parserCell || "",
      monthlyFinance: monthlyEntries,
    });

    await autoUpdateProjectStatus(proj.ID, req);

    req.info("Position successfully added with monthly finance schedule!");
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