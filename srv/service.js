const cds = require("@sap/cds");
const { syncEmployees } = require("./hrm-sync");
const { stack } = require("@sap/cds/lib/utils/cds-utils");

module.exports = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance } =
    srv.entities;

  // Запуск синхронизации
  syncEmployees();

  // --- ПРОВЕРКА ПРАВ: ПРОЕКТЫ ---
  srv.before("UPDATE", "Projects", async (req) => {
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager")) {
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
            `Вы не можете изменять данные проекта (${field}). Это право есть только у Project Manager.`,
          );
        }
      }
    }
  });

  // --- ПРОВЕРКА ПРАВ: ПОЗИЦИИ ---
  srv.before("UPDATE", "Positions", async (req) => {
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager")) {
      const posId = req.data.ID;
      if (!posId) return;

      const dbPos = await SELECT.one.from(Positions).where({ ID: posId });
      if (!dbPos) return;
      if (dbPos.responsible !== req.user.id) {
        return req.error(
          403,
          "Вы не можете редактировать эту позицию, так как вы не являетесь её ответственным менеджером.",
        );
      }

      const forbiddenFields = ["title", "description", "responsible"];
      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbPos[field]) {
          return req.error(
            403,
            "У вас нет прав изменять название, описание или ответственного в позиции.",
          );
        }
      }
    }
  });

  srv.before(["CREATE", "UPDATE"], "Projects", async (req) => {
    const { startDate, endDate } = req.data;
    if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
      return req.error(
        400,
        "Дата начала проекта не может быть позже даты его окончания.",
      );
    }

    // Если даты есть - считаем. Если нет - ставим 0 (или можешь оставить null, если поле опциональное)
    if (startDate && endDate) {
      req.data.duration = calculateDurationInMonths(startDate, endDate);
    }
  });

  // --- ФИНАНСОВЫЕ ИТОГИ ДЛЯ ПОЗИЦИЙ ---
  srv.after("READ", "Positions", async (data) => {
    const positions = Array.isArray(data) ? data : [data];
    for (const pos of positions) {
      if (!pos.ID) continue;
      const finance = await SELECT.from(PositionMonthlyFinance).where({ position_ID: pos.ID });
      pos.totalPaid       = finance.reduce((s, r) => s + (Number(r.paid)      || 0), 0);
      pos.totalWorked     = finance.reduce((s, r) => s + (Number(r.worked)    || 0), 0);
      pos.totalNetProfit  = finance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);
    }
  });

  // АВТОРАСЧЕТ ПРИ ЧТЕНИИ (Чтобы старые проекты в базе тоже правильно отображали длительность)
  srv.after("READ", "Projects", (each) => {
    if (each && each.startDate && each.endDate) {
      each.duration = calculateDurationInMonths(each.startDate, each.endDate);
    }
  });

  // --- ФИНАЛЬНОЕ СОХРАНЕНИЕ ПРОЕКТА (SAVE) ---
  srv.before("SAVE", "Projects", async (req) => {
    const { positions, ID: projectId } = req.data;

    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager")) {
      const dbPositions = await SELECT.from(Positions).where({
        project_ID: projectId,
      });
      if (positions && dbPositions.length > positions.length) {
        return req.error(
          403,
          "У вас нет прав удалять позиции из проекта. Обратитесь к Project Manager.",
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
        "Один сотрудник не может занимать две позиции в рамках одного проекта.",
      );
    }

    // Проверка №2: Занятость в других проектах (ИСПРАВЛЕНО ДЛЯ СТАРЫХ SQLITE)
    const existingCandidates = await SELECT.from(Candidates)
      .columns("employee_ID", "position_ID") // Убрали точку
      .where({
        employee_ID: { in: Array.from(uniqueIds) },
        status: "Approved",
      });

    for (const existing of existingCandidates) {
      if (existing.position_ID) {
        // Достаем проект отдельным простым запросом
        const pos = await SELECT.one
          .from(Positions)
          .columns("project_ID")
          .where({ ID: existing.position_ID });
        if (pos && pos.project_ID !== projectId) {
          return req.error(
            400,
            "Ошибка: Вы пытаетесь добавить сотрудника, который уже работает на другом проекте!",
          );
        }
      }
    }

    // Проверка №3: Обязательный Cost
    for (const candidate of activeCandidates) {
      if (!candidate.cost || candidate.cost <= 0) {
        return req.error(
          400,
          "Пожалуйста, укажите стоимость (Cost) для выбранного кандидата.",
        );
      }
    }
  });

  // --- РАСЧЕТ ИСПОЛЬЗОВАННОГО БЮДЖЕТА (ИСПРАВЛЕНО ДЛЯ СТАРЫХ SQLITE) ---
  srv.after("READ", "Projects", async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];

    for (const project of projects) {
      if (project.ID && project.duration) {
        // Шаг 1: Ищем ID позиций проекта
        const projectPositions = await SELECT.from(Positions)
          .where({ project_ID: project.ID })
          .columns("ID");
        const positionIds = projectPositions.map((p) => p.ID);

        // Шаг 2: Ищем кандидатов по этим ID (без точки)
        if (positionIds.length > 0) {
          const approvedCandidates = await SELECT.from(Candidates)
            .where({
              position_ID: { in: positionIds },
              status: "Approved",
            })
            .columns("cost");

          project.usedBudget = approvedCandidates.reduce((sum, cand) => {
            const candidateCost = cand.cost ? cand.cost : 0;
            return sum + Number(candidateCost) * project.duration;
          }, 0);

          // Финансовые итоги по всем позициям проекта
          const allFinance = await SELECT.from(PositionMonthlyFinance)
            .where({ position_ID: { in: positionIds } });
          project.totalPaid      = allFinance.reduce((s, r) => s + (Number(r.paid)      || 0), 0);
          project.totalWorked    = allFinance.reduce((s, r) => s + (Number(r.worked)    || 0), 0);
          project.totalNetProfit = allFinance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);
        } else {
          project.usedBudget = 0;
          project.totalPaid = project.totalWorked = project.totalNetProfit = 0;
        }
      } else {
        project.usedBudget = 0;
        project.totalPaid = project.totalWorked = project.totalNetProfit = 0;
      }
    }
  });

  // --- ЭКШЕНЫ ПРОЕКТА ---
  srv.on("sendRequest", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "RequestSent" });
    req.info("Запрос на специалистов успешно отправлен руководителям отделов!");
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "Active" });
    req.info("Проект запущен! Удачи команде.");
  });

  // --- APPROVE (ИСПРАВЛЕНО ДЛЯ СТАРЫХ SQLITE) ---
  srv.on("approve", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;

    // Ищем кандидата без точки
    const candidate = await SELECT.one
      .from(Candidates)
      .columns("position_ID")
      .where({ ID: candidateId });
    if (!candidate) return req.error(404, "Candidate not found");

    // Ищем проект отдельным запросом
    const pos = await SELECT.one
      .from(Positions)
      .columns("project_ID")
      .where({ ID: candidate.position_ID });
    const projectId = pos ? pos.project_ID : null;

    await UPDATE(Candidates)
      .set({ status: "Approved" })
      .where({ ID: candidateId });
    await UPDATE(Positions)
      .set({ status: "Filled" })
      .where({ ID: candidate.position_ID });

    if (projectId) {
      const allPositions = await SELECT.from(Positions).where({
        project_ID: projectId,
      });
      const allFilled = allPositions.every((p) => p.status === "Filled");

      if (allFilled) {
        await UPDATE(Projects)
          .set({ status: "TeamFormed" })
          .where({ ID: projectId });
        req.info("Кандидат утвержден. Команда проекта полностью сформирована!");
      } else {
        req.info("Кандидат успешно утвержден в команду!");
      }
    }
  });

  // --- REJECT ---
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

  // --- МГНОВЕННЫЕ ПРЕДУПРЕЖДЕНИЯ (PATCH / UPDATE) ---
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

    // 1. Проверка коста
    const currentCost = cost !== undefined ? cost : cand.cost;
    if (currentCost > 0) {
      if (proj.budget && Number(currentCost) > proj.budget - proj.usedBudget) {
        req.warn({
          message: `Стоимость кандидата (${currentCost}) превышает общий бюджет проекта (${proj.budget})`,
          target: "cost",
        });
      }
    }

    // 2. Проверка локации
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
    // Берем ID позиции
    const positionId = req.params[req.params.length - 1].ID;
    const { employee_ID, cost, startDate, endDate } = req.data;

    if (!employee_ID || !cost || cost <= 0) {
      return req.error(
        400,
        "Please select an Employee and specify a valid Cost.",
      );
    }

    // Ищем позицию и проект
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
            "startDate",
          );
        }

        // Передаем параметры строго через запятую: (Код, Текст, Поле)
        if (
          startDate &&
          proj.startDate &&
          new Date(startDate) < new Date(proj.startDate)
        ) {
          req.warn(
            400,
            `Внимание: Кандидат начинает работу раньше старта проекта (${proj.startDate}).`,
            "startDate",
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
            "endDate",
          );
        }
      }

      if (proj) {
        // 1. Проверка бюджета
        if (
          proj.budget &&
          Number(cost) > proj.budget - (proj.usedBudget || 0)
        ) {
          req.warn(
            "Внимание: Стоимость этого кандидата превышает остаток бюджета проекта!",
          );
        }

        // 2. ПРОВЕРКА ЛОКАЦИИ (Новый блок)
        const emp = await SELECT.one.from(Employees).where({ ID: employee_ID });
        if (
          emp &&
          proj.location &&
          proj.location !== "any" &&
          proj.location !== emp.location
        ) {
          req.warn(
            `Внимание: Локация сотрудника (${emp.location}) не совпадает с локацией проекта (${proj.location})`,
          );
        }
      }
    }

    // Мгновенно сохраняем кандидата в базу
    await INSERT.into(Candidates).entries({
      ID: cds.utils.uuid(), // Генерируем уникальный ID
      position_ID: positionId,
      employee_ID: employee_ID,
      cost: cost,
      status: "Proposed",
      startDate: startDate,
      endDate: endDate,
    });

    req.info("Кандидат успешно добавлен в позицию!");
  });

  // --- ПРОВЕРКА ПРАВ: ФИНАНСОВАЯ ТАБЛИЦА (PositionMonthlyFinance) ---
  srv.before(["CREATE", "UPDATE", "DELETE"], "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager")) {
      return req.error(403, "Only Project Manager can edit the finance table.");
    }
  });

  // --- ПРОВЕРКА ПРАВ: ДОБАВЛЕНИЕ ПОЗИЦИИ ---
  srv.before("addPosition", "Projects", async (req) => {
    if (!req.user.is("ProjectManager")) {
      return req.error(403, "Only Project Manager can add new positions.");
    }
  });

  // --- ПРОВЕРКА ПРАВ: КНОПКА QUICK EDIT ---
  srv.before("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    if (!req.user.is("ProjectManager")) {
      return req.error(403, "Only Project Manager can use quick finance edit.");
    }
  });

  srv.on("addPosition", async (req) => {
    const proj = await SELECT.one.from(req.subject);
    if (!proj) return req.error(404, "Project not found");

    const { title, description, responsible, stack, grade } = req.data;

    if (!title || !responsible) {
      return req.error(
        400,
        "Please provide a Title and assign a Responsible RM.",
      );
    }

    if (proj.createdBy !== req.user.id) {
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

    // 2. Глубокая вставка (Deep Insert).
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
      monthlyFinance: monthlyEntries,
    });

    req.info("Позиция успешно добавлена с финансовой картой периодов!");
  });

  // --- БЫСТРОЕ РЕДАКТИРОВАНИЕ ФИНАНСОВ ИЗ РЕЖИМА ПРОСМОТРА ---
  srv.on("quickEditFinance", "PositionMonthlyFinance", async (req) => {
    const rowId = req.params[req.params.length - 1].ID; // Достаем ID конкретного месяца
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
