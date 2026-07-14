const { entities } = require("@sap/cds");
const cds = require("@sap/cds");

const KEYCLOAK_HOST = "https://keycloak.innowise.com";
const HRM_HOST = "https://hrm.innowise.com";
const CLIENT_ID = "innowise-group";
const USERNAME = process.env.HRM_USERNAME;
const PASSWORD = process.env.HRM_PASSWORD;
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function getAccessToken() {
  console.log("Asking for token from KeyCloak");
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
    throw new Error(`Getting token error: ${response.statusText}`);
  }

  const data = await response.json();
  return data.access_token;
}

async function getOfficesMap(token) {
  console.log("Downloading offices dictionary...");
  const officesUrl = `${HRM_HOST}/api/employee-management/api/v1/offices`;

  const response = await fetch(officesUrl, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`
    }
  });

  if (!response.ok) {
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
  console.log("Downloading ALL dictionaries to find jobTitle and grades...");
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
    console.error(`[ERROR] Status: ${response.status}. Response:`, textData.substring(0, 300));
    throw new Error(`Failed to fetch dictionaries: ${response.statusText}`);
  }

  let allDictionaries;
  try {
    allDictionaries = JSON.parse(textData);
  } catch (e) {
    console.error("🚨 СЕРВЕР ВЕРНУЛ HTML ВМЕСТО JSON!");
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
    console.warn("Словарь professionalLevel не найден в общем списке!");
  }

  return { jobTitlesMap, gradesMap };
}

// --- ГЛАВНАЯ ФУНКЦИЯ СИНХРОНИЗАЦИИ ---
<<<<<<< HEAD
// --- ГЛАВНАЯ ФУНКЦИЯ СИНХРОНИЗАЦИИ ---
async function syncEmployees() {
  console.log('[HRM Sync] Starting synchronization process...');

  try {
    // 1. Получаем токен внутри функции
    const token = await getAccessToken();
    console.log('[HRM Sync] Access token received successfully.');

    // 2. Скачиваем справочники для маппинга
    const officeMap = await getOfficesMap(token);
    const { jobTitlesMap, gradesMap } = await getDictionariesMaps(token);
    const departmentsSet = new Set();

    const allEmployees = []; // Сюда соберем всех пользователей перед сохранением

    // Вспомогательная функция для выгрузки по конкретному статусу
    async function fetchByStatus(status) {
      let page = 0;
      const size = 100;
      let hasMore = true;

      console.log(`[HRM Sync] Fetching ${status} employees...`);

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
          throw new Error(`[HRM Sync] Error fetching ${status} (Page ${page}): ${response.status} - ${errText}`);
        }

        const data = await response.json();
        const employees = data.content || [];

        if (employees.length > 0) {
          allEmployees.push(...employees); // Добавляем скачанных юзеров в общий массив
        }

        console.log(`[HRM Sync] ${status} - Page ${page} processed (${employees.length} users).`);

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
    await fetchByStatus('DELETED');

    console.log(`[HRM Sync] Total employees downloaded: ${allEmployees.length}. Saving to database...`);

    // 4. Передаем собранные данные в твои функции сохранения
    await saveLocations(officeMap);
    await saveGrades(gradesMap);
    await saveToDataBase(allEmployees, officeMap, jobTitlesMap, gradesMap, departmentsSet);
    await saveDepartments(departmentsSet);

    console.log(`[HRM Sync] Finished successfully!`);
=======
async function syncEmployees(tx, token) {
  console.log('[HRM Sync] Starting synchronization process...');

  // Вспомогательная функция для выгрузки по конкретному статусу
  async function fetchByStatus(status) {
    let page = 0;
    const size = 100;
    let hasMore = true;
    let processedCount = 0;

    console.log(`[HRM Sync] Fetching ${status} employees...`);

    while (hasMore) {
      // Строго сортируем по id asc согласно инструкции
      const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=${page}&size=${size}&sort=id,asc`;

      // Формируем тело запроса с фильтром по статусу (в зависимости от структуры API HRM, 
      // это может быть строка или массив, обычно это массив статусов)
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
        throw new Error(`[HRM Sync] Error fetching ${status} (Page ${page}): ${response.status} - ${errText}`);
      }

      const data = await response.json();
      const employees = data.content || [];

      if (employees.length === 0) {
        hasMore = false;
        break;
      }

      // Мапинг и сохранение данных в базу
      for (const emp of employees) {
        // Подготавливаем объект для нашей базы (замени поля на свои реальные из схемы)
        const employeeData = {
          id: emp.id,
          email: emp.email,
          firstName: emp.firstNameEn || emp.firstNameRu,
          lastName: emp.lastNameEn || emp.lastNameRu,
          jobTitle: emp.jobTitle?.name || null,
          lifecycleStatus: emp.lifecycleStatus, // Важно сохранить статус (ACTUAL/DELETED)
          // ... остальные поля
        };

        // Делаем UPSERT (обновляем если есть, создаем если нет)
        await tx.run(UPSERT.into('my.hrms.Employees').entries(employeeData));
      }

      processedCount += employees.length;
      console.log(`[HRM Sync] ${status} - Page ${page} processed (${employees.length} users).`);

      // Если пришло меньше юзеров, чем размер страницы — это последняя страница
      if (employees.length < size) {
        hasMore = false;
      } else {
        page++;
      }
    }

    return processedCount;
  }

  try {
    // Итерация 1: Добавляем/обновляем активных сотрудников
    const actualCount = await fetchByStatus('ACTUAL');

    // Итерация 2: Обновляем статусы уволенных
    const deletedCount = await fetchByStatus('DELETED');

    console.log(`[HRM Sync] Finished successfully! Processed: ${actualCount} ACTUAL, ${deletedCount} DELETED.`);
>>>>>>> d0f7c9c50c25a1afe96a765145298030ff397457
  } catch (error) {
    console.error('[HRM Sync] Synchronization failed:', error);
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
    await tx.run(UPSERT.into(Employees).entries(entries));
    await tx.commit();
    console.log(`[HRM Sync] ${entries.length} entries saved/updated in db.`);
  } catch (error) {
    await tx.rollback();
    console.error('HRM Sync with db ERROR: ', error)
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
    console.error('HRM Sync locations ERROR: ', error);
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
    console.error('HRM Sync departments ERROR: ', error);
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
    console.error('HRM Sync grades ERROR: ', error);
  }
}

module.exports = {
  syncEmployees,
};