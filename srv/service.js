const cds = require("@sap/cds");
const { google } = require('googleapis');
const { syncEmployees } = require("./hrm-sync");
const { stack } = require("@sap/cds/lib/utils/cds-utils");

module.exports = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance } =
    srv.entities;

  // Запуск фоновой синхронизации со справочниками HRM
  syncEmployees();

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
    for (const pos of positions) {
      if (!pos.ID) continue;
      const finance = await SELECT.from(PositionMonthlyFinance).where({ position_ID: pos.ID });

      const calcPaid = finance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
      const calcWorked = finance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
      const calcNetProfit = finance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);

      // ПРЕВРАЩАЕМ В СТРОКИ
      pos.totalPaid = calcPaid.toFixed(2);
      pos.totalWorked = calcWorked.toFixed(2);
      pos.totalNetProfit = calcNetProfit.toFixed(2);
    }
  });

  // ==========================================
  // РАСЧЕТЫ ДЛЯ ПРОЕКТОВ (Только чтение, OData-строки)
  // ==========================================
  // ДОБАВЛЕН МАССИВ С .drafts:
  srv.after("READ", ["Projects", "Projects.drafts"], async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];

    for (const project of projects) {
      if (!project || !project.ID) continue;

      let calcUsedBudget = 0;
      let calcTotalPaid = 0;
      let calcTotalWorked = 0;
      let calcTotalNetProfit = 0;

      // Получаем все ID позиций проекта
      const projectPositions = await SELECT.from(Positions)
        .where({ project_ID: project.ID })
        .columns("ID");
      const positionIds = projectPositions.map((p) => p.ID);

      if (positionIds.length > 0) {
        // === 1. РАСЧЕТ ФИНАНСОВ (НЕ зависит от длительности проекта) ===
        const allFinance = await SELECT.from(PositionMonthlyFinance)
          .where({ position_ID: { in: positionIds } });

        calcTotalPaid = allFinance.reduce((s, r) => s + (Number(r.paid) || 0), 0);
        calcTotalWorked = allFinance.reduce((s, r) => s + (Number(r.worked) || 0), 0);
        calcTotalNetProfit = allFinance.reduce((s, r) => s + (Number(r.netProfit) || 0), 0);

        // === 2. РАСЧЕТ БЮДЖЕТА (ЗАВИСИТ от длительности проекта) ===
        let currentDuration = project.duration;

        // Если Fiori сделал частичный запрос ($select) и не прислал даты, достаем их из БД сами
        if (currentDuration === undefined) {
          const dbProj = await SELECT.one.from(Projects).where({ ID: project.ID }).columns('startDate', 'endDate', 'duration');
          if (dbProj) {
            currentDuration = dbProj.duration || calculateDurationInMonths(dbProj.startDate, dbProj.endDate);
          }
        } else if (project.startDate && project.endDate) {
          currentDuration = calculateDurationInMonths(project.startDate, project.endDate);
        }

        if (currentDuration > 0) {
          const approvedCandidates = await SELECT.from(Candidates)
            .where({ position_ID: { in: positionIds }, status: "Approved" })
            .columns("cost");

          calcUsedBudget = approvedCandidates.reduce((sum, cand) => {
            const candidateCost = cand.cost ? cand.cost : 0;
            return sum + (Number(candidateCost) * currentDuration);
          }, 0);
        }
      }

      // ПРЕВРАЩАЕМ В СТРОКИ И ОТДАЕМ FIORI
      project.usedBudget = calcUsedBudget.toFixed(2);
      project.totalPaid = calcTotalPaid.toFixed(2);
      project.totalWorked = calcTotalWorked.toFixed(2);
      project.totalNetProfit = calcTotalNetProfit.toFixed(2);
    }
  });

  // ==========================================
  // ЭКШЕНЫ (ACTIONS)
  // ==========================================

  srv.on("sendRequest", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "RequestSent" });
    req.info("Запрос на специалистов успешно отправлен руководителям отделов!");
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "Active" });
    req.info("Проект запущен! Удачи команде.");
  });

  srv.on("syncFinanceFromGoogle", [Projects, Projects.drafts], async (req) => {
    const projectId = req.params[req.params.length - 1].ID;

    const isDraft = req.target.name.includes("drafts");
    
    const ProjectsTable = isDraft ? Projects.drafts : Projects;
    const PositionsTable = isDraft ? Positions.drafts : Positions;

    const project = await SELECT.one.from(ProjectsTable).where({ ID: projectId });
    if (!project || !project.googleSheetLink) {
      return req.error(400, "Ссылка на таблицу не указана. Вставьте ссылку, сохраните проект и повторите попытку.");
    }

    const match = project.googleSheetLink.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) {
      return req.error(400, "Некорректный формат ссылки на Google Таблицу.");
    }
    const spreadsheetId = match[1];

    try {
      const auth = new google.auth.GoogleAuth({
        keyFile: './secrets/google-credentials.json',
        scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
      });
      const sheets = google.sheets({ version: 'v4', auth });

      const response = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: 'Sheet1!C2:P',
      });

      const rows = response.data.values;
      if (!rows || rows.length === 0) return req.info("Таблица пуста, нет данных для обновления.");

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
          const valIndex = m + 1;
          const val = parseFloat(row[valIndex]) || 0;
          currentBlock.months[m][metricName] = val;
        }
      }

      const currentYear = new Date().getFullYear();

      const dbPositions = await SELECT.from(PositionsTable)
        .where({ project_ID: projectId })
        .orderBy("ID");

      if (project.isAutoParser != false) {
        const positionsByTitle = {};
        for (const p of dbPositions) {
          const key = (p.title || '').trim();
          if (!positionsByTitle[key]) positionsByTitle[key] = [];
          positionsByTitle[key].push(p);
        }

        const usedIndex = {};

        await cds.tx(req).run(async () => {
          for (const block of parsedData) {
            const title = block.title;
            const queue = positionsByTitle[title];

            if (!queue || queue.length === 0) continue;

            const idx = usedIndex[title] || 0;
            if (idx >= queue.length) {
              continue;
            }
            const dbPosition = queue[idx];
            usedIndex[title] = idx + 1;

            for (const [monthNum, metrics] of Object.entries(block.months)) {
              const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;

              await UPDATE(PositionMonthlyFinance)
                .set({
                  paid: metrics.paid,
                  worked: metrics.worked,
                  netProfit: metrics.netProfit
                })
                .where({
                  position_ID: dbPosition.ID,
                  month: monthStr
                });
            }
          }
        });
      } else {
        await cds.tx(req).run(async () => {
          for (const dbPosition of dbPositions) {
            const targetCell = normalizeCell(dbPosition.parserCell);
            if (!targetCell) continue;

            const block = parsedData.find(b => {
              const blockCell = 'C' + b.startRow;
              return normalizeCell(blockCell) === targetCell || normalizeCell(b.startRow.toString()) === targetCell;
            });

            if (!block) continue;

            for (const [monthNum, metrics] of Object.entries(block.months)) {
              const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;

              await UPDATE(PositionMonthlyFinance)
                .set({
                  paid: metrics.paid,
                  worked: metrics.worked,
                  netProfit: metrics.netProfit
                })
                .where({
                  position_ID: dbPosition.ID,
                  month: monthStr
                });
            }
          }
        });
      }

      if (global.io) {
        global.io.emit('data_updated');
      }

      req.info("Финансы успешно синхронизированы с Google Таблицей!");

    } catch (error) {
      console.error('Ошибка синхронизации Google Sheets:', error);
      return req.error(500, `Ошибка доступа к таблице: ${error.message}`);
    }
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
