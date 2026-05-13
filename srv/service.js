const cds = require("@sap/cds");
const { syncEmployees } = require("./hrm-sync");

module.exports = (srv) => {
  const { Candidates, Projects, Positions, Employees } = srv.entities;

  syncEmployees();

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

    let { budget, duration, location: projectLocation } = req.data;
    if (
      budget === undefined ||
      duration === undefined ||
      projectLocation === undefined
    ) {
      const dbProject = await SELECT.one
        .from(Projects)
        .columns("budget", "duration", "location")
        .where({ ID: projectId });
      if (dbProject) {
        budget = budget !== undefined ? budget : dbProject.budget;
        duration = duration !== undefined ? duration : dbProject.duration;
        projectLocation =
          projectLocation !== undefined ? projectLocation : dbProject.location;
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
            activeCandidates.push({
              data: candidate,
              posId: pos.ID,
              posBudget: pos.budget
            });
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

    // Проверка №2: Занятость в других проектах
    const existingCandidates = await SELECT.from(Candidates)
      .columns("employee_ID", "position.project_ID")
      .where({
        employee_ID: { in: Array.from(uniqueIds) },
        status: "Approved",
      });

    for (const existing of existingCandidates) {
      if (existing.position && existing.position.project_ID !== projectId) {
        return req.error(
          400,
          "Ошибка: Вы пытаетесь добавить сотрудника, который уже работает на другом проекте!",
        );
      }
    }

    // Проверка №3 и №4: Локация и Бюджет
    const employeesData = await SELECT.from(Employees)
      .columns("ID", "cost", "location")
      .where({ ID: { in: Array.from(uniqueIds) } });

    const empMap = new Map();
    employeesData.forEach((emp) => empMap.set(emp.ID, emp));

    let totalCost = 0;

    for (const item of activeCandidates) {
      const candidate = item.data
      const emp = empMap.get(candidate.employee_ID);
      if (!emp) continue;

      if (!candidate.cost || candidate.cost <= 0) {
        return req.error(
          400,
          "Пожалуйста, укажите стоимость (кост) для этого кандидата.",
        );
      }

      let positionBudget = item.posBudget;
      if (positionBudget === undefined && item.posId) {
        const dbPos = await SELECT.one
          .from("my.hrms.Positions")
          .where({ ID: item.posId });
        positionBudget = dbPos ? dbPos.budget : 0;
      }

      if (positionBudget && candidate.cost > positionBudget) {
        return req.error(
          400,
          `Превышение бюджета: Бюджет позиции ${positionBudget}, а стоимость кандидата ${candidate.cost}`,
        );
      }

      if (projectLocation && projectLocation !== "any") {
        if (projectLocation === "other") {
          req.warn(
            `Are you sure, that you want to save candidate with location: ${emp.location}?`,
          );
        } else if (emp.location !== projectLocation) {
          // Выдаем жесткую ошибку при несовпадении конкретных стран
          return req.error(
            400,
            `Location error: candidate location is ${emp.location}, nut project needs ${projectLocation}.`,
          );
        }
      }

      if (candidate.cost && duration) {
        totalCost += emp.cost * duration;
      }
    }

    if (budget && totalCost > budget) {
      return req.error(
        400,
        `Превышение бюджета! Общая стоимость команды за ${duration} мес. составит ${totalCost}, а бюджет проекта всего: ${budget}.`,
      );
    }
  });

  // --- РАСЧЕТ ИСПОЛЬЗОВАННОГО БЮДЖЕТА ---
  srv.after("READ", "Projects", async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];

    for (const project of projects) {
      if (project.ID && project.duration) {
        // Берем утвержденных кандидатов
        const approvedCandidates = await SELECT.from(Candidates)
          .where({
            "position.project_ID": project.ID,
            status: "Approved",
          })
          .columns("cost");
        project.usedBudget = approvedCandidates.reduce((sum, cand) => {
          
          const candidateCost = cand.cost ? cand.cost : 0; 
          return sum + Number(candidateCost) * project.duration;
        }, 0);
      } else {
        project.usedBudget = 0;
      }
    }
  });

  srv.on("sendRequest", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "RequestSent" });
    req.info("Запрос на специалистов успешно отправлен руководителям отделов!");
  });

  srv.on("startProject", [Projects, Projects.drafts], async (req) => {
    await UPDATE(req.subject).with({ status: "Active" });
    req.info("Проект запущен! Удачи команде.");
  });

  srv.on("approve", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;
    const candidate = await SELECT.one
      .from(Candidates)
      .columns("position_ID", "position.project_ID as project_ID")
      .where({ ID: candidateId });

    if (!candidate) return req.error(404, "Candidate not found");

    await UPDATE(Candidates)
      .set({ status: "Approved" })
      .where({ ID: candidateId });
    await UPDATE(Positions)
      .set({ status: "Filled" })
      .where({ ID: candidate.position_ID });

    const projectId = candidate.project_ID;
    if (projectId) {
      const allPositions = await SELECT.from(Positions).where({
        project_ID: projectId,
      });
      const allFilled = allPositions.every((pos) => pos.status === "Filled");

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
};
