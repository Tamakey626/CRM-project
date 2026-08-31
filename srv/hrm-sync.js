const { entities } = require("@sap/cds");
const cds = require("@sap/cds");
const { getLogger } = require('./logger')

const KEYCLOAK_HOST = "https://keycloak.innowise.com";
const HRM_HOST = "https://hrm.innowise.com";
const LOG = getLogger('hrm-sync')
const CLIENT_ID = "innowise-group";
const USERNAME = process.env.HRM_USERNAME;
const PASSWORD = process.env.HRM_PASSWORD;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function getAccessToken() {
  LOG.info("Requesting token from KeyCloak");
  const tokenUrl = `${KEYCLOAK_HOST}/auth/realms/innowise-group/protocol/openid-connect/token`;

  const params = new URLSearchParams();
  params.append("grant_type", "password");
  params.append("client_id", CLIENT_ID);
  params.append("username", USERNAME);
  params.append("password", PASSWORD);

  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (!response.ok) {
    LOG.error("Failed to get token from KeyCloak", { reason: response.statusText });
    throw new Error(`Getting token error: ${response.statusText}`);
  }

  const data = await response.json();
  return data.access_token;
}

async function getOfficesMap(token) {
  LOG.info("Downloading offices dictionary");
  const officesUrl = `${HRM_HOST}/api/employee-management/api/v1/offices`;

  const response = await fetch(officesUrl, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`
    }
  });

  if (!response.ok) {
    LOG.error("Failed to fetch offices from HRM API", { reason: response.statusText });
    throw new Error(`API HRM Offices ERROR: ${response.statusText}`);
  }

  const officesArray = await response.json();

  const officesMap = {};
  officesArray.forEach(office => {
    officesMap[office.id] = office.countryCode;
  });

  return officesMap;
}

// --- НОВАЯ ФУНКЦИЯ ДЛЯ СЛОВАРЕЙ (Грейды и Должности) ---
async function getDictionariesMaps(token) {
  LOG.info("Downloading dictionaries (jobTitle, grades)");
  const url = `${HRM_HOST}/api/dictionaries/api/v2/dictionaries`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    },
  });

  const textData = await response.text();

  if (!response.ok) {
    LOG.error("Failed to fetch dictionaries", {
      payload: { status: response.status, body: textData.substring(0, 300) }
    });
    throw new Error(`Failed to fetch dictionaries: ${response.statusText}`);
  }

  let allDictionaries;
  try {
    allDictionaries = JSON.parse(textData);
  } catch (e) {
    LOG.error("Server returned non-JSON response instead of dictionaries", {
      payload: { body: textData.substring(0, 300) }
    });
    throw new Error("Invalid JSON response");
  }

  const jobTitlesMap = {};
  const gradesMap = {};

  const jobTitleDict = allDictionaries.find(dict => dict.name === "jobTitle");
  if (jobTitleDict && jobTitleDict.values) {
    for (let item of jobTitleDict.values) {
      jobTitlesMap[item.id] = item.value;
    }
  }

  const gradeDict = allDictionaries.find(dict => dict.name === "professionalLevel");
  if (gradeDict && gradeDict.values) {
    for (let item of gradeDict.values) {
      gradesMap[item.id] = item.value;
    }
  } else {
    LOG.warn("Dictionary 'professionalLevel' not found in HRM response");
  }

  return { jobTitlesMap, gradesMap };
}

// --- ГЛАВНАЯ ФУНКЦИЯ СИНХРОНИЗАЦИИ ---
async function syncEmployees() {
  LOG.info('Starting HRM synchronization');
  
  try {
    // 1. Получаем токен внутри функции
    const token = await getAccessToken();
    LOG.info('Access token received successfully');
    
    // 2. Скачиваем справочники для маппинга
    const officeMap = await getOfficesMap(token);
    const { jobTitlesMap, gradesMap } = await getDictionariesMaps(token);
    const departmentsSet = new Set();

    const allEmployeesMap = new Map(); 

    // Вспомогательная функция для выгрузки по конкретному статусу
    async function fetchByStatus(status) {
      let page = 0;
      const size = 100;
      let hasMore = true;

      LOG.info(`Fetching employees with status ${status}`);
      
      while (hasMore) {
        // Сортировка id,asc согласно инструкции
        const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=${page}&size=${size}&sort=id,asc`;

        const payload = {
          lifecycleStatuses: [status]
        };

        const response = await fetch(searchUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        });

        if (!response.ok) {
          const errText = await response.text();
          LOG.error(`Error fetching employees (page ${page})`, {
            payload: { status, page, httpStatus: response.status, body: errText }
          });
          throw new Error(`[HRM Sync] Error fetching ${status} (Page ${page}): ${response.status} - ${errText}`);
        }

        const data = await response.json();
        const employees = data.content || [];

        if (employees.length > 0) {
          for (const emp of employees) {
            allEmployeesMap.set(emp.id, emp);
          }
        }
        
        LOG.info(`Page ${page} processed`, { payload: { status, page, count: employees.length } });
       
        // Проверяем, есть ли следующая страница
        if (employees.length < size) {
          hasMore = false;
        } else {
          page++;
        }
      }
    }

    // 3. Выгружаем данные в 2 итерации, как того требуют правила ИТ-отдела
    await fetchByStatus('ACTUAL');
    // await fetchByStatus('DELETED');

    const allEmployees = Array.from(allEmployeesMap.values());

    LOG.info(`Total unique employees downloaded: ${allEmployees.length}`);

    // 4. Передаем собранные данные в твои функции сохранения
    await saveLocations(officeMap);
    await saveGrades(gradesMap);
    await saveToDataBase(allEmployees, officeMap, jobTitlesMap, gradesMap, departmentsSet);
    await saveDepartments(departmentsSet);
    await initDepartmentStakeholders(departmentsSet);

    LOG.info('HRM synchronization finished successfully');
  } catch (error) {
    LOG.error('HRM synchronization failed', { reason: error.message, stack: error.stack });
  }
}

// --- ФУНКЦИЯ СОХРАНЕНИЯ СОТРУДНИКОВ ---
async function saveToDataBase(hrmEmployees, officeMap, jobTitlesMap, gradesMap, departmentsSet) {
  const db = await cds.connect.to("db");
  const { Employees } = db.entities("my.hrms");

  const entries = hrmEmployees.map((emp) => {
    const rawOfficeId = emp.employeeAdditionalInfo?.officeId;
    const locationName = officeMap[rawOfficeId] || "Unknown";

    const jobTitleId = emp.employeeAdditionalInfo?.jobTitleId;
    const jobTitleName = jobTitlesMap[jobTitleId] || "";

    // Нормализуем название (например, "Project Manager" превратится в "PROJECT_MANAGER")
    const normalizedTitle = jobTitleName.toUpperCase().replace(/\s+/g, '_');

    // Списки ролей в точности как в твоем auth.js
    const pmRoles = ['PROJECT_MANAGER', 'DELIVERY_MANAGER', 'PROJECT_COORDINATOR', 'HEAD_OF_PMO'];
    const rmRoles = ['RESOURCE_MANAGER', 'ASSISTANT_RESOURCE_MANAGER', 'HEAD_OF_RMS', 'STAFFING_COORDINATOR'];

    const isPM = pmRoles.includes(normalizedTitle);
    const isRM = rmRoles.includes(normalizedTitle);

    // 1. Извлекаем Грейд
    const gradeId = emp.professionalLevelId;
    const gradeName = gradesMap[gradeId] || "Unknown";

    // 2. Извлекаем Отдел
    let departmentName = "Unknown";
    if (emp.employeeAdditionalInfo?.orgUnitList?.length > 0) {
      const orgUnits = emp.employeeAdditionalInfo.orgUnitList;
      departmentName = orgUnits[orgUnits.length - 1].orgUnitName; // Берем последний (самый конкретный)
    }
    departmentsSet.add(departmentName); // Кладем в копилку

    return {
      ID: emp.id,
      firstName: emp.firstNameRu || emp.firstNameEn || "Unknown",
      lastName: emp.lastNameRu || emp.lastNameEn || "Unknown",
      email: emp.email || "",
      lifecycleStatus: emp.lifecycleStatus,
      location: locationName,
      cost: 0,
      isProjectManager: isPM,
      isResourceManager: isRM,
      grade: gradeName, // Новое поле
      department: departmentName // Новое поле
    };
  });

  if (entries.length === 0) return;

  const tx = db.tx();
  try {
    // 1. Собираем ID всех актуальных сотрудников, пришедших из HRM
    const incomingActualIds = entries.map(e => e.ID);

    // 2. Получаем ID всех сотрудников, которые СЕЙЧАС числятся ACTUAL в нашей базе
    const localActuals = await tx.run(
      SELECT.from(Employees).columns('ID').where({ lifecycleStatus: 'ACTUAL' })
    );
    const localActualIds = localActuals.map(e => e.ID);

    // 3. Вычисляем "мертвые души" (есть у нас, но уже нет в свежей выгрузке HRM)
    const ghostIds = localActualIds.filter(id => !incomingActualIds.includes(id));

    // 4. Если нашли уволенных - меняем им статус в нашей базе
    if (ghostIds.length > 0) {
      await tx.run(
        UPDATE(Employees)
          .set({ lifecycleStatus: 'DELETED' })
          .where({ ID: { in: ghostIds } })
      );
      LOG.info(`Marked ${ghostIds.length} employees as DELETED (missing from HRM feed)`, {
        payload: { ghostIds }
      });
      console.log(`[HRM Sync] Обнаружено и скрыто уволенных сотрудников: ${ghostIds.length}`);
    }

    // 5. Стандартный UPSERT для всех работающих (ACTUAL) сотрудников
    await tx.run(UPSERT.into(Employees).entries(entries));

    await tx.commit();
    LOG.info(`${entries.length} ACTUAL employee records upserted successfully`);
    console.log(`[HRM Sync] ${entries.length} записей ACTUAL успешно обновлены в базе.`);
  } catch (error) {
    await tx.rollback();
    LOG.error('HRM sync: failed to save employees to database', {
      entity: 'Employees',
      payload: entries,       
      reason: error.message,
      stack: error.stack
    });
  }
};

// --- ФУНКЦИИ СОХРАНЕНИЯ СПРАВОЧНИКОВ ---
async function saveLocations(officeMap) {
  const db = await cds.connect.to("db");
  const { Locations } = db.entities("my.hrms");
  const uniqueCountries = [...new Set(Object.values(officeMap))];
  const entries = uniqueCountries.map(name => ({ name: name }));
  entries.push({ name: 'any' });
  entries.push({ name: 'other' });

  const tx = db.tx();
  try {
    await tx.run(UPSERT.into(Locations).entries(entries));
    await tx.commit();
    console.log(`[HRM Sync] ${entries.length} unique locations updated.`);
  } catch (error) {
    await tx.rollback();
    LOG.error('Failed to save locations to database', {
      entity: 'Locations',
      payload: entries,
      reason: error.message,
      stack: error.stack
    });
  }
}

async function saveDepartments(departmentsSet) {
  const db = await cds.connect.to("db");
  const { Departments } = db.entities("my.hrms");

  const uniqueDepts = [...departmentsSet].filter(Boolean);
  const entries = uniqueDepts.map(name => ({ name: name }));

  if (entries.length === 0) return;

  const tx = db.tx();
  try {
    await tx.run(UPSERT.into(Departments).entries(entries));
    await tx.commit();
    console.log(`[HRM Sync] ${entries.length} unique departments updated.`);
  } catch (error) {
    await tx.rollback();
    LOG.error('Failed to save locations to database', {
      entity: 'Locations',
      payload: entries,
      reason: error.message,
      stack: error.stack
    });
  }
}

async function saveGrades(gradesMap) {
  const db = await cds.connect.to("db");
  const { Grades } = db.entities("my.hrms");

  const uniqueGrades = [...new Set(Object.values(gradesMap))].filter(Boolean);
  const entries = uniqueGrades.map(name => ({ name: name }));

  if (entries.length === 0) return;

  const tx = db.tx();
  try {
    await tx.run(UPSERT.into(Grades).entries(entries));
    await tx.commit();
    console.log(`[HRM Sync] ${entries.length} unique grades updated.`);
  } catch (error) {
    await tx.rollback();
    LOG.error('Failed to save locations to database', {
      entity: 'Locations',
      payload: entries,
      reason: error.message,
      stack: error.stack
    });
  }
}

async function initDepartmentStakeholders(departmentsSet) {
  const db = await cds.connect.to("db");
  const { DepartmentStakeholders } = db.entities("my.hrms");

  const uniqueDepts = [...departmentsSet].filter(Boolean);
  if (uniqueDepts.length === 0) return;

  const tx = db.tx();
  try {
    const existingConfigs = await tx.run(SELECT.from(DepartmentStakeholders).columns('department'));
    const existingDeptNames = existingConfigs.map(c => c.department);
    const newDepts = uniqueDepts.filter(d => !existingDeptNames.includes(d));

    if (newDepts.length > 0) {
      const entries = newDepts.map(deptName => ({
        department: deptName,
        rmEmail: ""
      }));

      await tx.run(INSERT.into(DepartmentStakeholders).entries(entries));
      console.log(`[HRM Sync] ${entries.length} new department stakeholder configs initialized.`);
    }

    await tx.commit();
  } catch (error) {
    await tx.rollback();
    console.error('HRM Sync initDepartmentStakeholders ERROR: ', error);
  }
}

module.exports = {
  syncEmployees,
};