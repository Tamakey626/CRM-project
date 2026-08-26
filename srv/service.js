const cds = require("@sap/cds");
const { google } = require('googleapis');
const { syncEmployees } = require("./hrm-sync");
const { stack } = require("@sap/cds/lib/utils/cds-utils");
const { parsePnLData, parseAllocationsData } = require('./pnl-parser');
const { sendGroupedEmailNotification, sendProjectChatNotification } = require('./notifications');
const NodeCache = require("node-cache");
const sheetCache = new NodeCache({ stdTTL: 180 }); // Кэш Google-таблиц на 3 минуты

const hrServiceHandler = (srv) => {
  const { Candidates, Projects, Positions, Employees, PositionMonthlyFinance, SystemAdmins } =
    srv.entities;

  const checkIsRMOnly = (req) => {
    if (!req || !req.user) return false;
    return req.user.is("ResourceManager") && !req.user.is("ProjectManager") && !req.user.is("Admin");
  };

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
    // MOCK DATA SEEDER FOR RESOURCE RADAR
    // ==========================================
    try {
        const tx = cds.tx();
        const existingAlloc = await tx.run(SELECT.one.from('my.hrms.EmployeeAllocations'));
        
        if (!existingAlloc) {
            console.log('--- Seeding Rich Mock Data for MVP ---');
            
            const today = new Date();
            const aMonths = [];
            for (let i = 0; i < 6; i++) {
                let d = new Date(today.getFullYear(), today.getMonth() + i, 1);
                aMonths.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
            }

            // 1. Точный список сотрудников со скриншота
            const aEmployees = [
                { ID: 9901, firstName: "Siarhei", lastName: "Kleshchyk", email: "skles@test.com", grade: "Project Manager Middle", location: "Minsk", lifecycleStatus: "ACTUAL" },
                { ID: 9902, firstName: "Hanna", lastName: "Voranava", email: "hvor@test.com", grade: "Project Manager Junior", location: "Warsaw", lifecycleStatus: "ACTUAL" },
                { ID: 9903, firstName: "Aliaksei", lastName: "Semianchuk", email: "asem@test.com", grade: "PM Junior", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9904, firstName: "Anna", lastName: "Shastakova", email: "asha@test.com", grade: "PM Junior +", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9905, firstName: "Katsiaryna", lastName: "Trubkina", email: "ktru@test.com", grade: "Project Manager Junior+", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9906, firstName: "Yuliya", lastName: "Lashkevich", email: "ylash@test.com", grade: "PM Middle", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9907, firstName: "Mariia", lastName: "Gorinova", email: "mgor@test.com", grade: "Project Manager Middle", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9908, firstName: "Volha", lastName: "Nikishkina", email: "vnik@test.com", grade: "Project Manager Junior", location: "Any", lifecycleStatus: "ACTUAL" },
                { ID: 9909, firstName: "Mark", lastName: "Z.", email: "markz@test.com", grade: "Frontend Middle", location: "Warsaw", lifecycleStatus: "ACTUAL" },
                { ID: 9910, firstName: "Andrushkevich", lastName: "M.", email: "am@test.com", grade: "Backend Senior", location: "Minsk", lifecycleStatus: "ACTUAL" }
            ];
            await tx.run(INSERT.into('my.hrms.Employees').entries(aEmployees));

            // 2. Список проектов для распределения
            const p1 = cds.utils.uuid(), p2 = cds.utils.uuid(), p3 = cds.utils.uuid(), p4 = cds.utils.uuid(), p5 = cds.utils.uuid();
            await tx.run(INSERT.into('my.hrms.Projects').entries([
                { ID: p1, name: "UHCloud 2.0", ownerEmail: "pm.uhcloud@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
                { ID: p2, name: "fastIEP", ownerEmail: "pm.fastiep@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
                { ID: p3, name: "GirlTREK", ownerEmail: "anna.s@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
                { ID: p4, name: "Proleven Project", ownerEmail: "julia.l@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
                { ID: p5, name: "Mottour", ownerEmail: "anna.s@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true }
            ]));

            const aCalendar = aMonths.map(m => ({ yearMonth: m, normHours: 168.0 }));
            await tx.run(INSERT.into('my.hrms.ProductionCalendar').entries(aCalendar));

            const aAllocations = [];
            const warnings = [];
            
            // Вспомогательная функция для быстрой генерации записей
            const addAlloc = (empId, projId, mIdx, fte, eDate, noEnd, rawName) => {
                const allocId = cds.utils.uuid();
                aAllocations.push({
                    ID: allocId, employee_ID: empId, project_ID: projId,
                    yearMonth: aMonths[mIdx], bookedHours: Math.round(fte * 168), fte: fte,
                    startDate: "2026-01-01", endDate: eDate, hasNoEndDate: noEnd, parserRawName: rawName
                });
                return allocId;
            };

            const endAug = new Date(today.getFullYear(), today.getMonth(), 31).toISOString().split('T')[0];
            const endSep = new Date(today.getFullYear(), today.getMonth() + 1, 30).toISOString().split('T')[0];
            const endNov = new Date(today.getFullYear(), today.getMonth() + 3, 30).toISOString().split('T')[0];
            const endJan = new Date(today.getFullYear(), today.getMonth() + 5, 31).toISOString().split('T')[0];

            // 1. Siarhei Kleshchyk: Перегруз (1.2 -> 0.9 -> 0.9 -> 1.2 -> 0.9 -> 0.2)
            const s1 = addAlloc(9901, p1, 0, 1.2, endJan, false, "Kleshchyk Siarhei");
            addAlloc(9901, p1, 1, 0.9, endJan, false, "Kleshchyk Siarhei");
            addAlloc(9901, p1, 2, 0.9, endJan, false, "Kleshchyk Siarhei");
            const s4 = addAlloc(9901, p1, 3, 1.2, endJan, false, "Kleshchyk Siarhei");
            addAlloc(9901, p1, 4, 0.9, endJan, false, "Kleshchyk Siarhei");
            addAlloc(9901, p1, 5, 0.2, endJan, false, "Kleshchyk Siarhei");

            // 2. Hanna Voranava: Постепенное освобождение (0.8 -> 0.8 -> 0.5 -> 0.5)
            addAlloc(9902, p2, 0, 0.8, endNov, false, "Voranava Hanna");
            addAlloc(9902, p2, 1, 0.8, endNov, false, "Voranava Hanna");
            addAlloc(9902, p2, 2, 0.5, endNov, false, "Voranava Hanna");
            addAlloc(9902, p2, 3, 0.5, endNov, false, "Voranava Hanna");

            // 3. Aliaksei Semianchuk: Освобождается сразу после первого месяца + NO END DATE
            addAlloc(9903, p4, 0, 0.8, endAug, true, "Semianchuk Aliaksei");

            // 4. Anna Shastakova: Заканчивает в сентябре (0.7 -> 0.6)
            addAlloc(9904, p3, 0, 0.7, endSep, false, "Shastakova Anna");
            addAlloc(9904, p3, 1, 0.6, endSep, false, "Shastakova Anna");

            // 5. Katsiaryna Trubkina: Почти не загружена (0.1)
            addAlloc(9905, p2, 0, 0.1, endAug, false, "Trubkina Katsiaryna");

            // 6. Yuliya Lashkevich: Заканчивает в августе (0.1)
            addAlloc(9906, p1, 0, 0.1, endAug, false, "Lashkevich Yuliya");

            // 7. Mariia Gorinova: Плавный выход из проекта (0.5 -> 0.3 -> 0.3)
            addAlloc(9907, p3, 0, 0.5, endAug, false, "Mariia Gorinova");
            addAlloc(9907, p3, 1, 0.3, endAug, false, "Mariia Gorinova");
            addAlloc(9907, p3, 2, 0.3, endAug, false, "Mariia Gorinova");

            // 8. Volha Nikishkina: Резкий обрыв (0.6 -> 0.1)
            addAlloc(9908, p2, 0, 0.6, endSep, false, "Nikishkina Volha");
            addAlloc(9908, p2, 1, 0.1, endSep, false, "Nikishkina Volha");

            // 9. Mark Z.: Полностью забукан на 4 месяца (1.0)
            addAlloc(9909, p5, 0, 1.0, endNov, false, "Mark Z.");
            addAlloc(9909, p5, 1, 1.0, endNov, false, "Mark Z.");
            addAlloc(9909, p5, 2, 1.0, endNov, false, "Mark Z.");
            addAlloc(9909, p5, 3, 1.0, endNov, false, "Mark Z.");

            // 10. Andrushkevich M.: Перегруз с ошибкой дат
            const s10 = addAlloc(9910, p5, 0, 1.1, endAug, true, "Andrushkevich M.");
            addAlloc(9910, p5, 1, 1.1, endAug, true, "Andrushkevich M.");

            await tx.run(INSERT.into('my.hrms.EmployeeAllocations').entries(aAllocations));

            // Триггеры для вкладки "Dates to Fix"
            warnings.push({ ID: cds.utils.uuid(), allocation_ID: s1, message: "FTE exceeds 1.0 in current month." });
            warnings.push({ ID: cds.utils.uuid(), allocation_ID: s4, message: "FTE exceeds 1.0 in future month." });
            warnings.push({ ID: cds.utils.uuid(), allocation_ID: s10, message: "No end date set. Hours booked." });

            await tx.run(INSERT.into('my.hrms.AllocationWarnings').entries(warnings));

            console.log('--- MVP Mock Data Seeded Successfully ---');
        }
        await tx.commit();
    } catch (e) {
        console.error('Error seeding mock data:', e);
    }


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


  // Generic function to neutralize any cross-tab filter
  function neutralizeFilter(where, fieldName) {
    if (!Array.isArray(where)) return;
    
    for (let i = 0; i < where.length; i++) {
      let token = where[i];
      
      if (token && token.xpr) {
        neutralizeFilter(token.xpr, fieldName);
      } 
      else if (token && token.ref && token.ref[0] === fieldName) {
        where[i] = { val: 1 };                   
        if (where[i+1]) where[i+1] = '=';        
        if (where[i+2]) where[i+2] = { val: 1 }; 
        
        i += 2; 
      }
    }
  }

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

  // === ПОЛУЧЕНИЕ ДОСТУПНЫХ ОТДЕЛОВ ДЛЯ СЕЛЕКТОРА ===
  srv.on("getAvailableDepartments", async (req) => {
    const user = req.user;
    const userEmail = user.id;

    // 1. Для Admin возвращаем все уникальные отделы из таблицы Employees
    if (user.is("Admin")) {
      const allDepts = await cds.db.run(
        SELECT.distinct.from("my.hrms.Employees").columns("department")
      );
      return allDepts.map(d => d.department).filter(Boolean);
    }

    // 2. Для RM ищем его отделы в DepartmentStakeholders по rmEmail
    if (user.is("ResourceManager")) {
      const rmDepts = await cds.db.run(
        SELECT.from("my.hrms.DepartmentStakeholders")
          .columns("department")
          .where({ rmEmail: userEmail })
      );

      return rmDepts.map(d => d.department).filter(Boolean);
    }

    // 3. Для PM или остальных ролей возвращаем пустой список
    return [];
  });

  // ==========================================
  // РАСЧЕТЫ ДЛЯ ПРОЕКТОВ (Только чтение, OData-строки)
  // ==========================================
  srv.after("READ", ["Projects", "Projects.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const projects = Array.isArray(data) ? data : [data];

    for (const project of projects) {
      project.isRM = isRMOnly;
      project.editControl = isRMOnly ? 1 : 3;
      project.usedBudget = 0;
      project.totalPaid = 0;
      project.totalWorked = 0;
      project.totalNetProfit = 0;
      project.profitCoefficient = 0.00;

      if (isRMOnly) {
        project.isSyncEnabled = false;
        project.isStartProjectEnabled = false;
      }
    }

    const projectIds = projects.map(p => p.ID).filter(Boolean);
    if (projectIds.length === 0) return;

    // 1. Пополнение длительности (при отсутствии дат)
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

    // 2. Параллельная SQL-агрегация через GROUP BY (без выкачивания всех строк в Node.js)
    const [financeRows, candidateRows] = await Promise.all([
      SELECT.from(PositionMonthlyFinance)
        .columns(
          'position.project_ID as project_ID',
          'sum(paid) as totalPaid',
          'sum(worked) as totalWorked',
          'sum(netProfit) as totalNetProfit'
        )
        .where({ 'position.project_ID': { in: projectIds } })
        .groupBy('position.project_ID'),

      SELECT.from(Candidates)
        .columns(
          'position.project_ID as project_ID',
          'sum(cost) as totalCost'
        )
        .where({ 'position.project_ID': { in: projectIds }, status: 'Approved' })
        .groupBy('position.project_ID')
    ]);

    const finMap = new Map(financeRows.map(f => [f.project_ID, f]));
    const candMap = new Map(candidateRows.map(c => [c.project_ID, c]));

    // 3. Заполнение объектов проекта за один быстрый проход O(N)
    for (const project of projects) {
      if (!project.ID) continue;

      const fin = finMap.get(project.ID);
      if (fin) {
        project.totalPaid = parseFloat((Number(fin.totalPaid) || 0).toFixed(2));
        project.totalWorked = parseFloat((Number(fin.totalWorked) || 0).toFixed(2));
        project.totalNetProfit = parseFloat((Number(fin.totalNetProfit) || 0).toFixed(2));
      }

      let currentDuration = project.duration || (project.startDate && project.endDate ? calculateDurationInMonths(project.startDate, project.endDate) : 0);
      const cand = candMap.get(project.ID);
      if (cand && currentDuration > 0) {
        project.usedBudget = parseFloat(((Number(cand.totalCost) || 0) * currentDuration).toFixed(2));
      }

      if (project.totalWorked > 0) {
        project.profitCoefficient = parseFloat((project.totalNetProfit / project.totalWorked).toFixed(2));
      }
    }
  });

  srv.after("READ", ["Candidates", "Candidates.drafts"], async (data, req) => {
    const isRMOnly = checkIsRMOnly(req);
    const cands = Array.isArray(data) ? data : [data];

    for (const c of cands) {
      c.isRM = isRMOnly; // Заполняем флаг
    }
  });

  async function autoUpdateProjectStatus(projectId, req) {
    const { Projects, Positions, Candidates } = cds.entities('my.hrms');
    const tx = cds.tx(req);

    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    if (!project) return;

    const allPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));
    const relevantPositions = allPositions.filter(p => p.status !== 'Cancelled');

    // Проверка на тотальный Draft (или пустоту)
    const allDrafts = relevantPositions.length > 0 && relevantPositions.every(p => p.status === 'Draft');
    if (relevantPositions.length === 0 || allDrafts) {
      if (project.status !== 'Draft') {
        await tx.run(UPDATE(Projects).set({ status: 'Draft' }).where({ ID: projectId }));
      }
      return;
    }

    // Собираем кандидатов для активных позиций
    const activePositions = relevantPositions.filter(p => p.status !== 'Draft');
    const posIds = activePositions.map(p => p.ID);
    
    let approvedPosIds = new Set();
    if (posIds.length > 0) {
        const approvedCandidates = await tx.run(
          SELECT.from(Candidates)
            .columns('position_ID')
            .where({ position_ID: { in: posIds }, status: 'Approved' })
        );
        approvedPosIds = new Set(approvedCandidates.map(c => c.position_ID));
    }

    let hasOpen = false;
    let hasFilled = false;

    // Считаем флаги ТОЛЬКО по не-Draft позициям
    for (const pos of activePositions) {
      let effectiveStatus = pos.status;
      if (approvedPosIds.has(pos.ID)) {
        effectiveStatus = 'Filled';
      }

      if (effectiveStatus === 'Open' || effectiveStatus === 'In review') {
        hasOpen = true;
      } else if (effectiveStatus === 'Filled') {
        hasFilled = true;
      }
    }

    let newStatus = project.status;

    // Логика приоритетов (Draft уже отсеяли выше)
    if (hasOpen) {
      newStatus = 'OpenStaffing';
    } else if (hasFilled) {
      // Если все открытые закрыты, смотрим: стартовал ли проект ранее?
      newStatus = project.isStarted ? 'Active' : 'ClosedStaffing';
    }

    // Если статус изменился и это не Finished (Finished меняется только кнопкой или временем)
    if (project.status !== newStatus && project.status !== 'Finished') {
      await tx.run(UPDATE(Projects).set({ status: newStatus }).where({ ID: projectId }));
    }
  }

  async function checkAndRevertPositionStatus(positionId, tx) {
    const { Candidates, Positions } = cds.entities('my.hrms');
    const cands = await tx.run(
      SELECT.from(Candidates).where({ position_ID: positionId })
    );
    
    const hasApproved = cands.some(c => c.status === "Approved");
    const hasProposed = cands.some(c => c.status === "Proposed");

    let targetStatus = "Open";
    if (hasApproved) targetStatus = "Filled";
    else if (hasProposed) targetStatus = "In review";

    const pos = await tx.run(SELECT.one.from(Positions).columns('status').where({ ID: positionId }));
    
    // Меняем статус, только если позиция не Draft
    if (pos && pos.status !== 'Draft' && pos.status !== targetStatus) {
      await tx.run(UPDATE(Positions).set({ status: targetStatus }).where({ ID: positionId }));
    }
  }

  // Auto-updates project status to OpenStaffing/Draft when a position is hard-deleted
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

        if (!req.context._emailQueue.has(key)) {
          // Если для этого RM еще нет корзины, создаем её
          req.context._emailQueue.set(key, {
            rmEmail: pos.responsible,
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

      // ==========================================
        // RESOURCE RADAR: СОХРАНЕНИЕ АЛЛОКАЦИЙ И АНОМАЛИЙ
        // ==========================================
        // Читаем календарь (нормы часов)
        const dbNorms = await tx.run(SELECT.from('my.hrms.ProductionCalendar'));
        const dbNormsMap = {};
        dbNorms.forEach(n => { dbNormsMap[n.yearMonth] = n.normHours; });

        // Вызываем наш парсер аллокаций
        const { allocations, warnings } = parseAllocationsData(positionsToImport, currentYear, dbNormsMap);

        // 1. Очищаем старые аллокации для выбранных ячеек
        const importedCells = positionsToImport.map(p => p.parserCell);
        const projectPos = await tx.run(SELECT.from(Positions).columns('ID').where({ project_ID: projectId, parserCell: { in: importedCells } }));
        const posIds = projectPos.map(p => p.ID);

        if (posIds.length > 0) {
          const oldAllocations = await tx.run(SELECT.from('my.hrms.EmployeeAllocations').columns('ID').where({ position_ID: { in: posIds } }));
          const oldAllocIds = oldAllocations.map(a => a.ID);

          if (oldAllocIds.length > 0) {
            await tx.run(DELETE.from('my.hrms.AllocationWarnings').where({ allocation_ID: { in: oldAllocIds } }));
            await tx.run(DELETE.from('my.hrms.EmployeeAllocations').where({ ID: { in: oldAllocIds } }));
          }
        }

        // 2. Добавляем новые аллокации
        const allEmployees = await tx.run(SELECT.from('my.hrms.Employees'));
        const freshPositions = await tx.run(SELECT.from(Positions).where({ project_ID: projectId }));

        for (const alloc of allocations) {
          // Ищем сотрудника в БД по имени из Google Таблицы
          const matchedEmp = allEmployees.find(e => 
            `${e.firstName} ${e.lastName}`.toLowerCase().includes((alloc.employeeRawName || '').toLowerCase()) ||
            (e.email && alloc.employeeRawName && alloc.employeeRawName.toLowerCase().includes(e.email.split('@')[0]))
          );

          if (matchedEmp) {
            const matchedPos = freshPositions.find(p => p.parserCell === alloc.parserCell);

            await tx.run(INSERT.into('my.hrms.EmployeeAllocations').entries({
              ID: alloc.ID,
              employee_ID: matchedEmp.ID,
              project_ID: projectId,
              position_ID: matchedPos ? matchedPos.ID : null,
              yearMonth: alloc.yearMonth,
              bookedHours: alloc.bookedHours,
              fte: alloc.fte,
              startDate: alloc.startDate,
              endDate: alloc.endDate,
              hasNoEndDate: alloc.hasNoEndDate,
              parserRawName: alloc.employeeRawName
            }));

            // Сохраняем аномалии (перегруз или отсутствие даты)
            const allocWarnings = warnings.filter(w => w.allocation_ID === alloc.ID);
            for (const warn of allocWarnings) {
              await tx.run(INSERT.into('my.hrms.AllocationWarnings').entries(warn));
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
    const tx = cds.tx(req); // Создаем единый контекст транзакции

    const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID").where({ ID: candidateId }));
    if (!candidate) return req.error(404, "Candidate not found");

    // Ищем ID проекта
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

    // Обновляем статус кандидата строго через tx.run
    await tx.run(UPDATE(req.target).set({ status: "Approved" }).where({ ID: candidateId }));

    await UPDATE(Positions)
      .set({ status: "Filled" })
      .where({ ID: candidate.position_ID });

    if (projectId) {
      await autoUpdateProjectStatus(projectId, req); 
      
      // --- ДОБАВЛЯЕМ ЯДЕРНЫЙ СБРОС КЭША ---
      await tx.run(UPDATE(Projects)
          .set({ modifiedAt: new Date().toISOString() })
          .where({ ID: projectId }));
      // ------------------------------------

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

    const tx = cds.tx(req); // Создаем единый контекст транзакции

    // Ищем кандидата с учетом черновиков (drafts)
    const candidate = await tx.run(SELECT.one.from(req.target).columns("position_ID").where({ ID: candidateId }));
    let projectId = null;

    if (candidate && candidate.position_ID) {
      const PosEntity = req.target.name.includes('drafts') ? Positions.drafts : Positions;
      const pos = await tx.run(SELECT.one.from(PosEntity).columns("project_ID").where({ ID: candidate.position_ID }));
      if (pos) projectId = pos.project_ID;
    }

    // Обновляем статус кандидата строго через tx.run
    await tx.run(UPDATE(req.target)
      .set({ status: "Rejected", rejectReason: reason })
      .where({ ID: candidateId })
    );

    // Проверяем и откатываем статус позиции (из ветки main)
    if (candidate && candidate.position_ID) {
      await checkAndRevertPositionStatus(candidate.position_ID, tx);
    }

    // Запускаем пересчет проекта (из ветки feature)
    if (projectId) {
      await autoUpdateProjectStatus(projectId, req);

      // --- ДОБАВЛЯЕМ ЯДЕРНЫЙ СБРОС КЭША ---
      await tx.run(UPDATE(Projects)
          .set({ modifiedAt: new Date().toISOString() })
          .where({ ID: projectId }));
      // ------------------------------------

      return await tx.run(SELECT.one.from(req.target).where({ ID: candidateId }));
    }

    req.info("Candidate rejected. Reason saved.");
  });

// ==========================================
  // AUTO-WITHDRAW CANDIDATE FROM OTHER PROJECTS
  // ==========================================
  
  // Helper function to process candidate withdrawal across other projects
  async function checkAndWithdrawCandidateFromOtherProjects(candId, req) {
    const tx = cds.tx(req);
    const { Candidates, Positions } = cds.entities('my.hrms');

    // 1. Fetch the candidate
    const approvedCand = await tx.run(SELECT.one.from(Candidates).where({ ID: candId }));
    if (!approvedCand || !approvedCand.employee_ID || !approvedCand.position_ID) return;

    // 2. Fetch position to get current project_ID
    const approvedPos = await tx.run(SELECT.one.from(Positions).where({ ID: approvedCand.position_ID }));
    if (!approvedPos || !approvedPos.project_ID) return;

    // 3. Find all 'Proposed' records for the same employee
    const otherProposedCands = await tx.run(
      SELECT.from(Candidates).where({ 
        employee_ID: approvedCand.employee_ID, 
        status: 'Proposed' 
      })
    );

    // 4. Update status to Withdrawn if it belongs to a DIFFERENT project
    for (const cand of otherProposedCands) {
      if (cand.ID === candId) continue;

      const pos = await tx.run(SELECT.one.from(Positions).where({ ID: cand.position_ID }));
      if (pos && pos.project_ID !== approvedPos.project_ID) {
        await tx.run(
          UPDATE(Candidates)
            .set({ 
              status: 'Withdrawn', 
              rejectReason: 'Hired on another project' 
            })
            .where({ ID: cand.ID })
        );
      }
    }
  }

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
    if (pos.project_ID) {
        // Пересчитываем статусы проекта (на всякий случай)
        await autoUpdateProjectStatus(pos.project_ID, req); 
        
        // ИСКУССТВЕННО меняем таймстемп проекта. 
        // Это ломает ETag во Fiori и заставляет его перезапросить данные при нажатии "Назад"
        await tx.run(
          UPDATE(Projects)
            .set({ modifiedAt: new Date().toISOString() })
            .where({ ID: pos.project_ID })
        );
    }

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
      await checkAndRevertPositionStatus(posId, cds.tx(req));

      const pos = await SELECT.one.from(Positions).where({ ID: posId });
      if (pos && pos.project_ID) {
        await autoUpdateProjectStatus(pos.project_ID, req);
      }
    }

    req.info("Candidate removed from the position.");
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

    const safePaid = parseFloat(paid) || 0;
    const safeWorked = parseFloat(worked) || 0;
    const safeNetProfit = parseFloat(netProfit) || 0;

    // 1. Сохраняем введенные данные
    await UPDATE(PositionMonthlyFinance)
      .set({
        paid: safePaid,
        worked: safeWorked,
        netProfit: safeNetProfit
      })
      .where({ ID: rowId });

    const updatedRow = await SELECT.one.from(PositionMonthlyFinance).where({ ID: rowId });

    // Убрано условие > 0, чтобы пересчет запускался всегда (включая обнуление)
    if (updatedRow && updatedRow.position_ID) {
      const pos = await SELECT.one.from(Positions).where({ ID: updatedRow.position_ID });
      
      if (pos) {
        // 2. Вытягиваем все финансовые записи для текущей позиции
        const allFinances = await SELECT.from(PositionMonthlyFinance).where({ position_ID: pos.ID });
        
        let minMonthStr = null;
        let maxMonthStr = null;

        // 3. Ищем реальные границы (минимум и максимум) среди ненулевых месяцев
        for (const fin of allFinances) {
          if (parseFloat(fin.paid) > 0 || parseFloat(fin.worked) > 0 || parseFloat(fin.netProfit) > 0) {
            if (!minMonthStr || fin.month < minMonthStr) minMonthStr = fin.month;
            if (!maxMonthStr || fin.month > maxMonthStr) maxMonthStr = fin.month;
          }
        }

        let newPosStart = null;
        let newPosEnd = null;

        // Формируем новые даты позиции, если есть хотя бы один заполненный месяц
        if (minMonthStr && maxMonthStr) {
          newPosStart = `${minMonthStr}-01`;
          const [maxYear, maxMonth] = maxMonthStr.split('-');
          const lastDayNum = new Date(maxYear, maxMonth, 0).getDate();
          newPosEnd = `${maxMonthStr}-${String(lastDayNum).padStart(2, '0')}`;
        }

        // Обновляем даты позиции (даже если они стали null при полном стирании)
        await UPDATE(Positions).set({ startDate: newPosStart, endDate: newPosEnd }).where({ ID: pos.ID });
        
        // 4. Глобальный пересчет дат проекта
        if (pos.project_ID) {
          const proj = await SELECT.one.from(Projects).where({ ID: pos.project_ID });
          
          if (proj) {
            // Вытягиваем ВСЕ позиции этого проекта
            const allProjectPositions = await SELECT.from(Positions).where({ project_ID: pos.project_ID });
            
            let newProjStart = null;
            let newProjEnd = null;

            // Находим новые экстремумы на уровне всего проекта
            for (const p of allProjectPositions) {
              if (p.startDate) {
                if (!newProjStart || new Date(p.startDate) < new Date(newProjStart)) newProjStart = p.startDate;
              }
              if (p.endDate) {
                if (!newProjEnd || new Date(p.endDate) > new Date(newProjEnd)) newProjEnd = p.endDate;
              }
            }

            // Обновляем проект, пересчитывая его длительность
            if (newProjStart && newProjEnd) {
              const newDuration = calculateDurationInMonths(newProjStart, newProjEnd);
              await UPDATE(Projects).set({ 
                startDate: newProjStart, 
                endDate: newProjEnd, 
                duration: newDuration 
              }).where({ ID: proj.ID });
            }
          }
        }
      }
    }

    req.info("Finance record updated successfully!");
    return updatedRow;
  });
}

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

// ==========================================
// ОСНОВНАЯ ФУНКЦИЯ СИНХРОНИЗАЦИИ P&L (PULL-МОДЕЛЬ)
// ==========================================
async function executeGoogleSync(projectId, req = null) {
  const { Projects, Positions, PositionMonthlyFinance } = cds.entities('my.hrms');

  // ИЗМЕНЕНИЕ 1: Умное управление транзакциями.
  // Если есть req (вызов из Fiori), берем его транзакцию. Иначе - создаем новую (Webhook).
  const tx = req ? cds.tx(req) : cds.db.tx();

  try {
    const project = await tx.run(SELECT.one.from(Projects).where({ ID: projectId }));
    if (!project || !project.googleSheetLink) {
      if (!req) await tx.rollback();
      return;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(project.googleSheetLink);
    } catch (e) {
      throw new Error("Invalid URL format. Please check the Google Sheet URL field.");
    }

    const match = parsedUrl.pathname.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (!match) {
      if (!req) await tx.rollback();
      throw new Error("Could not find spreadsheet ID in the URL.");
    }
    const spreadsheetId = match[1];

    let targetGid = null;
    const searchGid = parsedUrl.searchParams.get('gid');
    const hashMatch = parsedUrl.hash.match(/gid=([0-9]+)/);

    if (hashMatch) {
      targetGid = parseInt(hashMatch[1], 10);
    } else if (searchGid) {
      targetGid = parseInt(searchGid, 10);
    }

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
      throw new Error("Failed to parse GOOGLE_CREDENTIALS. Ensure the variable contains valid JSON (single-line).");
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
        console.warn(`[Sync] Could not fetch sheet metadata for gid ${targetGid}, using default '${sheetTitle}'`);
      }
    }

    const rangeParam = `'${sheetTitle}'!A1:AZ`;
    let valuesResp, formulasResp;
    try {
      valuesResp = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: rangeParam,
        valueRenderOption: 'UNFORMATTED_VALUE'
      });
      formulasResp = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range: rangeParam,
        valueRenderOption: 'FORMULA'
      });
    } catch (apiError) {
      if (apiError.code === 403) throw new Error(`No access to the spreadsheet. Ensure you granted read (Viewer) access to the service account.`);
      if (apiError.code === 404) throw new Error(`Spreadsheet or sheet '${sheetTitle}' not found.`);
      throw new Error(`Google Sheets API error: ${apiError.message}`);
    }

    const rawValues = valuesResp.data.values || [];
    const rawFormulas = formulasResp.data.values || [];

    if (rawValues.length === 0) {
      if (!req) await tx.commit();
      return;
    }

    const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();

    const { positions: positionsData, projectDates } = parsePnLData(rawValues, rawFormulas, currentYear);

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
      // Ищем существующую позицию по ячейке или по названию
      let dbPos = dbPositions.find(p => p.parserCell === parsed.parserCell);
      if (!dbPos) {
        dbPos = dbPositions.find(p => (p.title || '').toLowerCase() === parsed.position.toLowerCase());
      }

      let posId;
      if (dbPos) {
        posId = dbPos.ID;
        await tx.run(UPDATE(Positions).set({
          title: parsed.position || dbPos.title,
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
          responsible: parsed.responsibleRM || "",
          parserCell: parsed.parserCell,
          plannedCost: parsed.salaryGross || 0,
          startDate: parsed.startDate,
          endDate: parsed.endDate,
          status: 'Draft',
          IsActiveEntity: true
        }));
      }

      // Обновляем финансы по месяцам
      for (const [monthNum, metrics] of Object.entries(parsed.monthly)) {
        const monthStr = `${currentYear}-${String(monthNum).padStart(2, '0')}`;
        const existingFin = await tx.run(SELECT.one.from(PositionMonthlyFinance).where({ position_ID: posId, month: monthStr }));

        if (existingFin) {
          await tx.run(UPDATE(PositionMonthlyFinance).set({
            paid: metrics.paid,
            worked: metrics.worked,
            netProfit: metrics.netProfit
          }).where({ ID: existingFin.ID }));
        } else {
          await tx.run(INSERT.into(PositionMonthlyFinance).entries({
            ID: cds.utils.uuid(),
            position_ID: posId,
            month: monthStr,
            paid: metrics.paid,
            worked: metrics.worked,
            netProfit: metrics.netProfit,
            IsActiveEntity: true
          }));
        }
      }
    }

    // ИЗМЕНЕНИЕ 2: Коммитим только "свою" транзакцию (от Webhook). 
    // Транзакция от Fiori закоммитится сама в конце запроса.
    if (!req) {
      await tx.commit();
      if (global.io) {
        global.io.emit('data_updated');
      }
    } else {
      req.on('succeeded', () => {
        if (global.io) global.io.emit('data_updated');
      });
    }

  } catch (err) {
    if (!req) {
      await tx.rollback();
    }
    throw err;
  }
}

// ==========================================
// ВСПОМОГАТЕЛЬНАЯ ФУНКЦИЯ ДЛЯ ЧТЕНИЯ И ПАРСИНГА GOOGLE SHEETS
// ==========================================
async function fetchGoogleSheetData(project, tx) {
  if (!project || !project.googleSheetLink) return null;

  // 1. Проверяем кэш по ссылке на таблицу
  const cacheKey = `pnl_${project.googleSheetLink}`;
  const cachedSheet = sheetCache.get(cacheKey);
  if (cachedSheet) {
    console.log(`[Google Cache Hit] Returning cached P&L for project ${project.ID}`);
    return cachedSheet;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(project.googleSheetLink);
  } catch (e) {
    throw new Error("Invalid URL format. Please check the Google Sheet URL field.");
  }

  const match = parsedUrl.pathname.match(/\/d\/([a-zA-Z0-9-_]+)/);
  if (!match) throw new Error("Could not find spreadsheet ID in the URL.");
  const spreadsheetId = match[1];

  let targetGid = null;
  const searchGid = parsedUrl.searchParams.get('gid');
  const hashMatch = parsedUrl.hash.match(/gid=([0-9]+)/);
  if (hashMatch) {
    targetGid = parseInt(hashMatch[1], 10);
  } else if (searchGid) {
    targetGid = parseInt(searchGid, 10);
  }

  if (!process.env.GOOGLE_CREDENTIALS) {
    throw new Error("Environment variable GOOGLE_CREDENTIALS is not set.");
  }

  const credentials = JSON.parse(process.env.GOOGLE_CREDENTIALS);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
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
      console.warn(`[Sync] Could not fetch sheet metadata for gid ${targetGid}, using default '${sheetTitle}'`);
    }
  }

  const rangeParam = `'${sheetTitle}'!A1:AZ`;
  const valuesResp = await sheets.spreadsheets.values.get({
    spreadsheetId, range: rangeParam, valueRenderOption: 'UNFORMATTED_VALUE'
  });
  const formulasResp = await sheets.spreadsheets.values.get({
    spreadsheetId, range: rangeParam, valueRenderOption: 'FORMULA'
  });

  const rawValues = valuesResp.data.values || [];
  const rawFormulas = formulasResp.data.values || [];

  if (rawValues.length === 0) return null;

  const currentYear = project.startDate ? new Date(project.startDate).getFullYear() : new Date().getFullYear();
  const parsedData = parsePnLData(rawValues, rawFormulas, currentYear);

  // 2. Сохраняем разобранные данные в кэш
  sheetCache.set(cacheKey, parsedData);

  return parsedData;
}

hrServiceHandler.executeGoogleSync = executeGoogleSync;
module.exports = hrServiceHandler;
