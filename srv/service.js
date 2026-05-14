const cds = require("@sap/cds");
const { syncEmployees } = require("./hrm-sync");

module.exports = (srv) => {
  const { Candidates, Projects, Positions, Employees } = srv.entities;

  syncEmployees();

  srv.before("UPDATE", "Projects", async (req) => {
    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager")) {
      const forbiddenFields = ["name", "description", "budget", "duration", "location", "ownerEmail"];
      const dbProject = await SELECT.one.from(Projects).where({ ID: req.data.ID });
      if (!dbProject) return;

      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbProject[field]) {
          return req.error(403, `Вы не можете изменять данные проекта (${field}). Это право есть только у Project Manager.`);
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
        return req.error(403, "Вы не можете редактировать эту позицию, так как вы не являетесь её ответственным менеджером.");
      }

      const forbiddenFields = ["title", "description", "responsible"];
      for (let field of forbiddenFields) {
        if (field in req.data && req.data[field] !== dbPos[field]) {
          return req.error(403, "У вас нет прав изменять название, описание или ответственного в позиции.");
        }
      }
    }
  });

  srv.before("SAVE", "Projects", async (req) => {
    const { positions, ID: projectId } = req.data;

    if (req.user.is("ResourceManager") && !req.user.is("ProjectManager")) {
      const dbPositions = await SELECT.from(Positions).where({ project_ID: projectId });
      if (positions && dbPositions.length > positions.length) {
        return req.error(403, "У вас нет прав удалять позиции из проекта. Обратитесь к Project Manager.");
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

    const uniqueIds = new Set(candidateEmployeeIds);
    if (uniqueIds.size < candidateEmployeeIds.length) {
      return req.error(400, "Один сотрудник не может занимать две позиции в рамках одного проекта.");
    }

    const existingCandidates = await SELECT.from(Candidates)
      .columns("employee_ID", "position_ID")
      .where({
        employee_ID: { in: Array.from(uniqueIds) },
        status: "Approved",
      });

    for (const existing of existingCandidates) {
      if (existing.position_ID) {
        const pos = await SELECT.one.from(Positions)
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
    for (const candidate of activeCandidates) {
      if (!candidate.cost || candidate.cost <= 0) {
        return req.error(
          400,
          "Пожалуйста, укажите стоимость (Cost) для выбранного кандидата."
        );
      }
    }
  });

  // --- РАСЧЕТ ИСПОЛЬЗОВАННОГО БЮДЖЕТА ---
  // --- РАСЧЕТ ИСПОЛЬЗОВАННОГО БЮДЖЕТА ---
  srv.after("READ", "Projects", async (data, req) => {
    const projects = Array.isArray(data) ? data : [data];

    for (const project of projects) {
      if (project.ID && project.duration) {
        const projectPositions = await SELECT.from(Positions)
            .where({ project_ID: project.ID })
            .columns("ID");
            
        const positionIds = projectPositions.map(p => p.ID);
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
        } else {
            project.usedBudget = 0;
        }
      } else {
        project.usedBudget = 0;
      }
    }
  });

  // --- ЭКШЕНЫ ---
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
    const candidate = await SELECT.one.from(Candidates).columns("position_ID", "position.project_ID as project_ID").where({ ID: candidateId });
    if (!candidate) return req.error(404, "Candidate not found");

    await UPDATE(Candidates).set({ status: "Approved" }).where({ ID: candidateId });
    await UPDATE(Positions).set({ status: "Filled" }).where({ ID: candidate.position_ID });

    const projectId = candidate.project_ID;
    if (projectId) {
      const allPositions = await SELECT.from(Positions).where({ project_ID: projectId });
      const allFilled = allPositions.every((pos) => pos.status === "Filled");
      if (allFilled) {
        await UPDATE(Projects).set({ status: "TeamFormed" }).where({ ID: projectId });
        req.info("Кандидат утвержден. Команда проекта полностью сформирована!");
      } else {
        req.info("Кандидат успешно утвержден в команду!");
      }
    }
  });

  srv.on("rejectCandidate", [Candidates, Candidates.drafts], async (req) => {
    const candidateId = req.params[req.params.length - 1].ID;
    const { reason } = req.data;
    if (!reason || reason.trim() === "") return req.error(400, "Необходимо указать причину отклонения.");
    await UPDATE(Candidates).set({ status: "Rejected", rejectReason: reason }).where({ ID: candidateId });
    req.info("Кандидат отклонен. Причина сохранена.");
  });

  // --- МГНОВЕННЫЕ ПРЕДУПРЕЖДЕНИЯ (DRAFT SAVE) ---
  srv.before("UPDATE", "Candidates.drafts", async (req) => {
    const { cost, employee_ID } = req.data;
    if (cost === undefined && employee_ID === undefined) return;
    
    console.log("=== [DEBUG] СРАБОТАЛ DRAFT SAVE (UPDATE) ===");
    console.log("Измененные данные:", req.data);

    const candId = req.data.ID || (req.params && req.params.length > 0 ? req.params[req.params.length - 1].ID : null);
    if (!candId) return;
    
    const cand = await SELECT.one.from(req.target).where({ ID: candId });
    if (!cand) return;
    
    const posId = cand.position_ID;
    if (!posId) return;

    let pos = await SELECT.one.from(Positions.drafts).where({ ID: posId });
    if (!pos) pos = await SELECT.one.from(Positions).where({ ID: posId });
    if (!pos) return;

    let proj = await SELECT.one.from(Projects.drafts).where({ ID: pos.project_ID });
    if (!proj) proj = await SELECT.one.from(Projects).where({ ID: pos.project_ID });
    if (!proj) return;

    // 1. Проверка коста
    const currentCost = cost !== undefined ? cost : cand.cost;
    if (currentCost > 0) {
        if (proj.budget && Number(currentCost) > proj.budget) {
            console.log("-> Отправляем предупреждение по бюджету!");
            req.warn({
              message: `Стоимость (${currentCost}) выше бюджета позиции (${proj.budget})`,
              target: 'cost' 
            }); 
        }
    }
    
    // 2. Проверка локации
    const currentEmpId = employee_ID !== undefined ? employee_ID : cand.employee_ID;
    if (currentEmpId) {
        const emp = await SELECT.one.from(Employees).where({ ID: currentEmpId });

        if (emp && proj.location && proj.location !== 'any' && proj.location !== emp.location) {
            console.log("-> Отправляем предупреждение по локации!");
            req.warn({
              message: `Локация сотрудника (${emp.location}) не совпадает с локацией проекта (${proj.location})`,
              target: 'employee_ID'
            });
        }
    }
  });
};