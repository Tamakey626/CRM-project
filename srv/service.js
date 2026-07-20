const cds = require("@sap/cds");
const { google } = require('googleapis');
const { syncEmployees } = require("./hrm-sync");
const { stack } = require("@sap/cds/lib/utils/cds-utils");

const hrServiceHandler = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance } =
    srv.entities;

  // Запуск фоновой синхронизации со справочниками HRM


  cds.once('served', async () => {
    // Запускаем полную синхронизацию ТОЛЬКО на проде или если явно попросили в .env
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
  });

  // ==========================================
  // ГЛОБАЛЬНАЯ ЗАЩИТА: Наблюдателям (Observer) запрещены ЛЮБЫЕ действия (Actions)
  // ==========================================
  srv.before(["addPosition", "addCandidate", "approve", "rejectCandidate", "quickEditFinance", "sendRequest", "startProject"], async (req) => {
    if (req.user.is("Observer") && !req.user.is("Admin") && !req.user.is("ProjectManager") && !req.user.is("ResourceManager")) {
      return req.error(403, "Наблюдателям (Observer) запрещено выполнять действия в системе.");
    }
  });

  // ==========================================
  // ПРОВЕРКИ ПРАВ (FIELD-LEVEL SECURITY)
  // ==========================================

  // --- ПРОВЕРКА ПРАВ: ПРОЕКТЫ ---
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
        "location",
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
            `Вы не можете изменять данные проекта (${field}). Это право есть только у Project Manager.`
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

      if (dbPos.responsible !== req.user.id) {
        return req.error(
          403,
          "Вы не можете редактировать эту позицию, так как вы не являетесь её ответственным менеджером."
        );
      }

      const forbiddenFields = ["title", "description", "responsible"];
      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbPos[field]) {
          return req.error(
            403,
            "У вас нет прав изменять название, описание или ответственного в позиции."
          );
        }
      }
    }
  });

  // --- ПРОВЕРКА ПРАВ: ЗАПРЕТ УДАЛЕНИЯ ПОЗИЦИЙ ДЛЯ RM ---
  srv.before("SAVE", "Projects", async (req) => {
    const { positions, ID: projectId } = req.data;

    // Защита: RM не может удалять позиции из проекта (Админ и PM - могут)
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin")) {
      const dbPositions = await SELECT.from(Positions).where({
        project_ID: projectId,
      });
      if (positions && dbPositions.length > positions.length) {
        return req.error(
          403,
          "У вас нет прав удалять позиции из проекта. Обратитесь к Project Manager."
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

    // Проверка №1: Один человек на две позиции
    const uniqueIds = new Set(candidateEmployeeIds);
    if (uniqueIds.size < candidateEmployeeIds.length) {
      return req.error(
        400,
        "Один сотрудник не может занимать две позиции в рамках одного проекта."
      );
    }

    // Проверка №2: Занятость в других проектах
    const existingCandidates = await SELECT.from(Candidates)
      .columns("employee_ID", "position_ID")
      .where({
        employee_ID: { in: Array.from(uniqueIds) },
        status: "Approved",
      });

    for (const existing of existingCandidates) {
      if (existing.position_ID) {
        const pos = await SELECT.one
          .from(Positions)
          .columns("project_ID")
          .where({ ID: existing.position_ID });
        if (pos && pos.project_ID !== projectId) {
          return req.error(
            400,
            "Ошибка: Вы пытаетесь добавить сотрудника, который уже работает на другом проекте!"
          );
        }
      }
    }

    // Проверка №3: Обязательный Cost
    for (const candidate of activeCandidates) {
      if (!candidate.cost || candidate.cost <= 0) {
        return req.error(
          400,
          "Пожалуйста, укажите стоимость (Cost) для выбранного кандидата."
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
    const { startDate, endDate } = req.data;
    if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
      return req.error(
        400,
        "Дата начала проекта не может быть позже даты его окончания."
      );
    }

    if (startDate && endDate) {
      req.data.duration = calculateDurationInMonths(startDate, endDate);
    }
  });

  srv.before("NEW", "Projects", async (req) => {
    req.data.ownerEmail = req.user.id;
  });

  srv.after("READ", ["Positions", "Positions.drafts"], async (data) => {
    const positions = Array.isArray(data) ? data : [data];
    const posIds = positions.map(p => p.ID).filter(Boolean);
    if (posIds.length > 0) {
      const allFinance = await SELECT.from(PositionMonthlyFinance)
        .where({ position_ID: { in: posIds } });

      const financeByPosition = Object.groupBy(allFinance, f => f.position_ID);
      for (const pos of positions) {
        if (!pos.ID) continue;
        const finance = financeByPosition[pos.ID] || []
        const calcPaid = finance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
        const calcWorked = finance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
        const calcNetProfit = finance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);
        pos.totalPaid = parseFloat(calcPaid.toFixed(2));
        pos.totalWorked = parseFloat(calcWorked.toFixed(2));
        pos.totalNetProfit = parseFloat(calcNetProfit.toFixed(2));
      }
    }
  });

  // ==========================================
  // РАСЧЕТЫ ДЛЯ ПРОЕКТОВ (Только чтение, OData-строки)
  // ==========================================
  // ДОБАВЛЕН МАССИВ С .drafts:
  srv.after("READ", ["Projects", "Projects.drafts"], async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];
    for (const project of projects) {
      project.usedBudget = 0;
      project.totalPaid = 0;
      project.totalWorked = 0;
      project.totalNetProfit = 0;
      project.profitCoefficient = 0.00;
    }
    const projectIds = projects.map(p => p.ID).filter(Boolean);
    if (projectIds.length === 0) return;

    // 1. Предзагружаем недостающие данные по длительности (если Fiori их не запросил через $select)
    const projectsMissingDuration = projects.filter(p => p.duration === undefined && !(p.startDate && p.endDate));
    if (projectsMissingDuration.length > 0) {
      const missingIds = projectsMissingDuration.map(p => p.ID);
      const dbProjs = await SELECT.from(Projects).where({ ID: { in: missingIds } }).columns('ID', 'startDate', 'endDate', 'duration');
      const dbProjsMap = new Map(dbProjs.map(p => [p.ID, p]));
      for (const p of projectsMissingDuration) {
        const dbP = dbProjsMap.get(p.ID);
        if (dbP) {
          p.duration = dbP.duration || calculateDurationInMonths(dbP.startDate, dbP.endDate);
        }
      }
    }

    // 2. Делаем МАССОВЫЙ запрос позиций для всех проектов
    const allPositions = await SELECT.from(Positions)
      .where({ project_ID: { in: projectIds } })
      .columns("ID", "project_ID");

    const positionIds = allPositions.map(p => p.ID);

    if (positionIds.length > 0) {
      // 3. Делаем МАССОВЫЕ запросы финансов и кандидатов только для найденных позиций
      const allFinance = await SELECT.from(PositionMonthlyFinance).where({ position_ID: { in: positionIds } });
      const approvedCandidates = await SELECT.from(Candidates).where({ position_ID: { in: positionIds }, status: "Approved" }).columns("position_ID", "cost");

      // 4. Группируем данные в памяти для быстрого доступа (О(1))
      const positionsByProject = Object.groupBy(allPositions, p => p.project_ID);
      const financeByPosition = Object.groupBy(allFinance, f => f.position_ID);
      const candidatesByPosition = Object.groupBy(approvedCandidates, c => c.position_ID);

      // 5. Рассчитываем тоталы в памяти, без обращений к БД
      for (const project of projects) {
        if (!project.ID) continue;

        let calcUsedBudget = 0;
        let calcTotalPaid = 0;
        let calcTotalWorked = 0;
        let calcTotalNetProfit = 0;

        const projPositions = positionsByProject[project.ID] || [];

        for (const pos of projPositions) {
          // Финансы позиции
          const posFinance = financeByPosition[pos.ID] || [];
          calcTotalPaid += posFinance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
          calcTotalWorked += posFinance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
          calcTotalNetProfit += posFinance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);

          // Бюджет позиции (с учетом длительности)
          let currentDuration = project.duration || (project.startDate && project.endDate ? calculateDurationInMonths(project.startDate, project.endDate) : 0);

          if (currentDuration > 0) {
            const posCandidates = candidatesByPosition[pos.ID] || [];
            calcUsedBudget += posCandidates.reduce((sum, cand) => sum + (Number(cand.cost || 0) * currentDuration), 0);
          }
        }

        // Записываем строковые значения для UI
        project.usedBudget = parseFloat(calcUsedBudget.toFixed(2));
        project.totalPaid = parseFloat(calcTotalPaid.toFixed(2));
        project.totalWorked = parseFloat(calcTotalWorked.toFixed(2));
        project.totalNetProfit = parseFloat(calcTotalNetProfit.toFixed(2));
        if (calcTotalWorked > 0) {
          project.profitCoefficient = parseFloat((calcTotalNetProfit / calcTotalWorked).toFixed(2));
        } else {
          project.profitCoefficient = 0.00;
        }
        console.log(project);
      }
    }
  });

  async function autoUpdateProjectStatus(projectId, req) {
    const { Projects, Positions } = cds.entities('my.hrms');
    const tx = cds.tx(req);
    
    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    // Если проект уже запущен (Active), мы не меняем его статус автоматически
    if (!project || project.status === 'Active') return;

    const allPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
    
    // Если позиций нет, возвращаем в Draft
    if (allPositions.length === 0) {
      if (project.status !== 'Draft') {
        await tx.run(UPDATE(Projects).set({ status: 'Draft' }).where({ ID: projectId }));
      }
      return;
    }

    // Проверяем, есть ли хотя бы одна открытая позиция
    const hasOpen = allPositions.some(p => p.status === 'Open');
    const newStatus = hasOpen ? 'OpenStaffing' : 'ClosedStaffing';

    if (project.status !== newStatus) {
      await tx.run(UPDATE(Projects).set({ status: newStatus }).where({ ID: projectId }));
    }
  }
  
  // Автоматически меняет статус на OpenStaffing
  srv.before("DELETE", "Positions", async (req) => {
    const pos = await SELECT.one.from(Positions).where({ ID: req.data.ID });
    if (pos) req.context._deletedProjectId = pos.project_ID;
  });

  srv.after("DELETE", "Positions", async (data, req) => {
    if (req.context._deletedProjectId) {
      await autoUpdateProjectStatus(req.context._deletedProjectId, req);
    }
  });

  // ==========================================
  // ЭКШЕНЫ (ACTIONS)
  // ==========================================

  srv.on("sendRequest", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "OpenStaffing" });
    req.info("Запрос на специалистов успешно отправлен руководителям отделов!");
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "Active" });
    req.info("Проект запущен! Удачи команде.");
  });

  srv.on("SAVE", "Projects", async (req, next) => {
    const projectId = req.data.ID;

    // 1. Фиксируем старые данные из АКТИВНОЙ БД (до того, как черновик перезапишет их)
    const oldProj = await SELECT.one.from(Projects).where({ ID: projectId });
    const oldLink = oldProj?.googleSheetLink;
    const oldAuto = oldProj?.isAutoParser;
    const oldPositions = await SELECT.from(Positions).where({ project_ID: projectId });

    // 2. Выполняем стандартную логику CAP (сохранение/активация черновика)
    const result = await next();

    // 3. Получаем новые данные ПОСЛЕ сохранения
    const newProj = await SELECT.one.from(Projects).where({ ID: projectId });

    // Если ссылки на гугл-таблицу нет, выходим (синхронизировать нечего)
    if (!newProj || !newProj.googleSheetLink) return result;

    // 4. Сравниваем, изменились ли наши 3ггерные параметры
    let needsSync = false;

    // - Изменилась ссылка или чекбокс парсера
    if (newProj.googleSheetLink !== oldLink || newProj.isAutoParser !== oldAuto) {
      needsSync = true;
    } else {
      // - Изменилась ячейка хотя бы у одной позиции
      const newPositions = await SELECT.from(Positions).where({ project_ID: projectId });
      for (const np of newPositions) {
        const op = oldPositions.find((p) => p.ID === np.ID);
        // Если позиция новая с заполненной ячейкой, либо ячейка старой позиции поменялась
        if ((!op && np.parserCell) || (op && op.parserCell !== np.parserCell)) {
          needsSync = true;
          break;
        }
      }
    }

    // 5. Запускаем парсер, если обнаружены изменения
    if (needsSync) {
      try {
        // Обязательно прокидываем req, чтобы парсер выполнился в рамках текущей транзакции SAVE
        await executeGoogleSync(projectId, req);
        req.info("Изменения сохранены, финансы автоматически синхронизированы с Google Sheets!");
      } catch (e) {
        console.error("[Auto-Sync Error]", e);
        // Используем warn, чтобы проект сохранился, но юзер увидел, что с таблицей что-то не так
        req.warn("Проект сохранен, но произошла ошибка парсинга Google Таблицы: " + e.message);
      }
    }

    return result;
  });

  srv.on("approve", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;
    const candidate = await SELECT.one
      .from(Candidates)
      .columns("position_ID")
      .where({ ID: candidateId });
    if (!candidate) return req.error(404, "Candidate not found");
    const pos = await SELECT.one
      .from(Positions)
      .columns("project_ID", "status")
      .where({ ID: candidate.position_ID });
    console.log("pos", pos)
    if (pos.status === "Filled") {
      return req.error(400, "This position is already filled")
    }
    const projectId = pos ? pos.project_ID : null;

    await UPDATE(Candidates)
      .set({ status: "Approved" })
      .where({ ID: candidateId });
    await UPDATE(Positions)
      .set({ status: "Filled" })
      .where({ ID: candidate.position_ID });

    await UPDATE(Candidates).set({ status: "Rejected" }).where({
      position_ID: candidate.position_ID,
      status: "Proposed",
      ID: { "<>": candidateId },
    });

    if (projectId) {
      await autoUpdateProjectStatus(projectId, req);
      req.info("Кандидат успешно утвержден.");
    }
  });

  srv.on("rejectCandidate", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;
    const { reason } = req.data;

    if (!reason || reason.trim() === "") {
      return req.error(400, "Необходимо указать причину отклонения.");
    }

    await UPDATE(Candidates)
      .set({ status: "Rejected", rejectReason: reason })
      .where({ ID: candidateId });
    req.info("Кандидат отклонен. Причина сохранена.");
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
          message: `Стоимость кандидата (${currentCost}) превышает общий бюджет проекта (${proj.budget})`,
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
        proj.location &&
        proj.location !== "any" &&
        proj.location !== emp.location
      ) {
        req.warn({
          message: `Локация сотрудника (${emp.location}) не совпадает с локацией проекта (${proj.location})`,
          target: "employee_ID",
        });
      }
    }
  });

  srv.on("addCandidate", async (req) => {
    const positionId = req.params[req.params.length - 1].ID;
    const { employee_ID, cost, startDate, endDate } = req.data;
    //Проверка на повторное добавление 
    const { status } = await SELECT.one.from(Positions).columns("status").where({ ID: positionId })
    //Проверка статуса
    if (status === "Filled") {
      return req.error(422, "Position is already filled")
    }

    const existsInCandidates = await SELECT.one.from(Candidates).columns("ID").where({ position_ID: positionId, employee_ID: employee_ID })
    if (existsInCandidates) {
      return req.error(422, "This employee is already assigened as a candidate")
    }
    if (!employee_ID || !cost || cost <= 0) {
      return req.error(
        400,
        "Please select an Employee and specify a valid Cost."
      );
    }

    const pos = await SELECT.one.from(Positions).where({ ID: positionId });
    if (pos) {
      const proj = await SELECT.one
        .from(Projects)
        .where({ ID: pos.project_ID });

      if (proj) {
        if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
          return req.error(
            400,
            "Дата начала работы не может быть позже даты окончания.",
            "startDate"
          );
        }

        if (
          startDate &&
          proj.startDate &&
          new Date(startDate) < new Date(proj.startDate)
        ) {
          req.warn(
            400,
            `Внимание: Кандидат начинает работу раньше старта проекта (${proj.startDate}).`,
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
            `Внимание: Кандидат будет работать дольше даты окончания проекта (${proj.endDate}).`,
            "endDate"
          );
        }

        if (
          proj.budget &&
          Number(cost) > proj.budget - (proj.usedBudget || 0)
        ) {
          req.warn(
            "Внимание: Стоимость этого кандидата превышает остаток бюджета проекта!"
          );
        }

        const emp = await SELECT.one.from(Employees).where({ ID: employee_ID });
        if (
          emp &&
          proj.location &&
          proj.location !== "any" &&
          proj.location !== emp.location
        ) {
          req.warn(
            `Внимание: Локация сотрудника (${emp.location}) не совпадает с локацией проекта (${proj.location})`
          );
        }
      }
    }

    await INSERT.into(Candidates).entries({
      ID: cds.utils.uuid(),
      position_ID: positionId,
      employee_ID: employee_ID,
      cost: cost,
      status: "Proposed",
      startDate: startDate,
      endDate: endDate,
    });

    req.info("Кандидат успешно добавлен в позицию!");
  });

  srv.on("addPosition", async (req) => {
    const proj = await SELECT.one.from(req.subject);
    if (!proj) return req.error(404, "Project not found");

    const { title, description, responsible, stack, grade, parserCell } = req.data;

    if (!title || !responsible) {
      return req.error(
        400,
        "Please provide a Title and assign a Responsible RM."
      );
    }

    if (proj.createdBy !== req.user.id && !req.user.is("Admin")) {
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

    await INSERT.into(Positions).entries({
      ID: cds.utils.uuid(),
      IsActiveEntity: isActive,
      project: { ID: proj.ID },
      title: title,
      description: description,
      responsible: responsible,
      stack: stack || "",
      grade: grade || "",
      status: "Open",
      parserCell: parserCell || "",
      monthlyFinance: monthlyEntries,
    });

    await autoUpdateProjectStatus(proj.ID, req);

    req.info("Позиция успешно добавлена с финансовой картой периодов!");
  });

  srv.on("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    const rowId = req.params[req.params.length - 1].ID;
    const { paid, worked, netProfit } = req.data;

    if (paid === undefined || worked === undefined || netProfit === undefined) {
      return req.error(400, "Please provide all the values values.");
    }

    await UPDATE(PositionMonthlyFinance)
      .set({
        paid: parseFloat(paid),
        worked: parseFloat(worked),
        netProfit: parseFloat(netProfit)
      })
      .where({ ID: rowId });

    req.info("Finance record updated successfully!");
    const updatedRow = await SELECT.one.from(PositionMonthlyFinance).where({ ID: rowId });
    return updatedRow;
  });
};

function calculateDurationInMonths(startStr, endStr) {
  const start = new Date(startStr);
  const end = new Date(endStr);
  let months = (end.getFullYear() - start.getFullYear()) * 12;
  months -= start.getMonth();
  months += end.getMonth();
  if (end.getDate() >= start.getDate()) {
    months += 1;
  }
  return months <= 0 ? 1 : months;
}

function normalizeCell(val) {
  if (!val) return '';
  let s = val.toString().trim().toUpperCase();
  if (s.includes('!')) {
    s = s.split('!')[1];
  }
  if (/^\d+$/.test(s)) {
    return 'C' + s;
  }
  return s;
}

// Добавляем параметр req со значением по умолчанию
async function executeGoogleSync(projectId, req = null) {
  const { Projects, Positions, PositionMonthlyFinance } = cds.entities('my.hrms');

  // ИЗМЕНЕНИЕ 1: Умное управление транзакциями.
  // Если есть req (вызов из Fiori), берем его транзакцию. Иначе - создаем новую (Webhook).
  const tx = req ? cds.tx(req) : cds.db.tx();

  try {
    // Везде используем tx.run вместо db.run
    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    if (!project || !project.googleSheetLink) {
      if (!req) await tx.rollback();
      return;
    }

    const match = project.googleSheetLink.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) {
      if (!req) await tx.rollback();
      return;
    }
    const spreadsheetId = match[1];

    const { google } = require('googleapis');

    let auth;

    // 1. Проверяем наличие ключей
    if (!process.env.GOOGLE_CREDENTIALS) {
      throw new Error("Переменная окружения GOOGLE_CREDENTIALS не задана. Проверьте .env файл.");
    }

    // 2. Парсим ключи
    try {
      const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS);
      auth = new google.auth.GoogleAuth({
        credentials,
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      });
    } catch (err) {
      throw new Error("Ошибка парсинга GOOGLE_CREDENTIALS. Убедитесь, что переменная содержит валидный JSON (сжат в одну строку).");
    }

    const sheets = google.sheets({ version: 'v4', auth });

    // 3. Безопасный запрос к API Google
    let response;
    try {
      response = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Sheet1!C2:P',
      });
    } catch (apiError) {
      // Перехватываем самые частые ошибки API для понятного лога/ответа пользователю
      if (apiError.code === 403) {
        throw new Error(`Нет доступа к таблице. Убедитесь, что вы выдали права на чтение (Viewer) сервисному аккаунту.`);
      }
      if (apiError.code === 404) {
        throw new Error(`Таблица не найдена. Проверьте правильность ID: ${spreadsheetId}`);
      }

      // Пробрасываем остальные ошибки (500, Rate Limit и т.д.)
      throw new Error(`Ошибка API Google Sheets: ${apiError.message}`);
    }

    const rows = response.data.values;
    if (!rows || rows.length === 0) {
      if (!req) await tx.commit();
      return;
    }

    const parsedData = [];
    let currentBlock = null;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length === 0) continue;

      const colC = (row[0] || '').trim();
      const colD = (row[1] || '').trim().toLowerCase();

      if (colC !== '') {
        currentBlock = { title: colC, startRow: i + 2, months: {} };
        for (let m = 1; m <= 12; m++) {
          currentBlock.months[m] = { paid: 0, worked: 0, netProfit: 0 };
        }
        parsedData.push(currentBlock);
      }
      if (!currentBlock) continue;

      let metricName;
      if (colD === 'work' || colD === 'worked') metricName = 'worked';
      else if (colD === 'net') metricName = 'netProfit';
      else if (colD === 'paid') metricName = 'paid';
      else continue;

      for (let m = 1; m <= 12; m++) {
        currentBlock.months[m][metricName] = parseFloat(row[m + 1]) || 0;
      }
    }

    const currentYear = new Date().getFullYear();
    const dbPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }).orderBy("ID"));

    if (project.isAutoParser != false) {
      const positionsByTitle = {};
      for (const p of dbPositions) {
        const key = (p.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (!positionsByTitle[key]) positionsByTitle[key] = [];
        positionsByTitle[key].push(p);
      }

      const usedIndex = {};
      for (const block of parsedData) {
        const titleKey = (block.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
        const queue = positionsByTitle[titleKey];
        if (!queue || queue.length === 0) continue;

        const idx = usedIndex[titleKey] || 0;
        if (idx >= queue.length) continue;
        const dbPosition = queue[idx];
        usedIndex[titleKey] = idx + 1;

        for (const [monthNum, metrics] of Object.entries(block.months)) {
          const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;
          await tx.run(
            UPDATE(PositionMonthlyFinance)
              .set({ paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit })
              .where({ position_ID: dbPosition.ID, month: monthStr })
          );
        }
      }
    } else {
      for (const dbPosition of dbPositions) {
        // Предполагается, что normalizeCell у тебя лежит где-то рядом в этом же файле
        const targetCell = normalizeCell(dbPosition.parserCell);
        if (!targetCell) continue;

        const block = parsedData.find(b => {
          const blockCell = 'C' + b.startRow;
          return normalizeCell(blockCell) === targetCell || normalizeCell(b.startRow.toString()) === targetCell;
        });

        if (!block) continue;

        for (const [monthNum, metrics] of Object.entries(block.months)) {
          const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;
          await tx.run(
            UPDATE(PositionMonthlyFinance)
              .set({ paid: metrics.paid, worked: metrics.worked, netProfit: metrics.netProfit })
              .where({ position_ID: dbPosition.ID, month: monthStr })
          );
        }
      }
    }

    // ИЗМЕНЕНИЕ 2: Коммитим только "свою" транзакцию (от Webhook). 
    // Транзакция от Fiori закоммитится сама в конце запроса.
    if (!req) {
      await tx.commit();
    }

    if (global.io) {
      global.io.emit('data_updated');
    }

  } catch (err) {
    if (!req) {
      await tx.rollback();
    }
    throw err;
  }
  
}

hrServiceHandler.executeGoogleSync = executeGoogleSync;
module.exports = hrServiceHandler;
