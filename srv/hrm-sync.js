const cds = require("@sap/cds");
const { getLogger } = require('./utils/logger-service');
const { extractPhotoFile } = require('./utils/hrm-photos');

const KEYCLOAK_HOST = "https://keycloak.innowise.com";
const HRM_HOST = "https://hrm.innowise.com";
const LOG = getLogger('hrm-sync')
const CLIENT_ID = "innowise-group";
const USERNAME = process.env.HRM_USERNAME;
const PASSWORD = process.env.HRM_PASSWORD;
const REQUEST_TIMEOUT_MS = 60 * 1000;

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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
  const filter = encodeURIComponent(JSON.stringify({ name: ['jobTitle', 'professionalLevel'] }));
  const url = `${HRM_HOST}/api/dictionaries/api/v2/dictionaries?filter=${filter}`;

  const response = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
      error: e.message,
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
  const startedAt = Date.now();
  
  try {
    // 1. Получаем токен внутри функции
    const token = await getAccessToken();
    LOG.info('Access token received successfully');
    
    // 2. Скачиваем справочники для маппинга
    const officeMap = await getOfficesMap(token);
    const { jobTitlesMap, gradesMap } = await getDictionariesMaps(token);

    const size = 100;
    const concurrency = Math.max(1, Number(process.env.HRM_SYNC_CONCURRENCY) || 4);
    const statuses = ['ACTUAL'];
    const byStatus = Object.fromEntries(statuses.map(st => [st, { employees: new Map(), fetched: 0, pages: 0, totalPages: null }]));

    async function fetchPage(status, page) {
      // Сортировка id,asc согласно инструкции
      const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=${page}&size=${size}&sort=id,asc`;

      const payload = {
        dismissalStatus: { equals: status }
      };

      const response = await fetch(searchUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
      const state = byStatus[status];
      for (const emp of employees) {
        state.employees.set(emp.id, emp);
      }
      state.fetched += employees.length;
      state.pages++;

      const pages = data.totalPages ? `${state.pages}/${data.totalPages}` : `${state.pages}`;
      const total = data.totalElements != null ? `/${data.totalElements}` : '';
      LOG.info(`${status}: page ${pages}, ${state.fetched}${total} employees`);
      return data;
    }

    async function runPool(tasks) {
      let next = 0;
      let failed = false;
      const worker = async () => {
        while (!failed && next < tasks.length) {
          const task = tasks[next++];
          try {
            await task();
          } catch (e) {
            failed = true;
            throw e;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
    }

    LOG.info(`Fetching employees (${statuses.join(', ')}; ${concurrency} parallel requests)`);

    const firstPages = await Promise.all(statuses.map(st => fetchPage(st, 0)));
    const remaining = [];
    firstPages.forEach((data, i) => {
      const status = statuses[i];
      byStatus[status].totalPages = data.totalPages || 1;
      for (let page = 1; page < byStatus[status].totalPages; page++) {
        remaining.push(() => fetchPage(status, page));
      }
    });
    await runPool(remaining);

    for (const status of statuses) {
      LOG.info(`${status}: ${byStatus[status].fetched} employees fetched in ${byStatus[status].pages} pages`);
    }

    const allEmployees = Array.from(byStatus.ACTUAL.employees.values());


    LOG.info(`Total unique employees downloaded: ${allEmployees.length}`);

    // 4. Передаем собранные данные в функции сохранения
    await saveLocations(officeMap);
    await saveGrades(gradesMap);
    await saveToDataBase(allEmployees, officeMap, jobTitlesMap, gradesMap);

    LOG.info(`HRM synchronization finished successfully in ${Math.round((Date.now() - startedAt) / 1000)}s`);
  } catch (error) {
    LOG.error('HRM synchronization failed', { reason: error.message, stack: error.stack });
  }
}

const REFERENCING_ENTITIES = ['Candidates', 'EmployeeAllocations', 'PositionAccesses', 'SystemAdmins'];

function chunk(ids, size = 500) {
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

async function findReferencedEmployees(tx, db, ids) {
  const referenced = new Set();
  if (ids.length === 0) return referenced;
  const entities = db.entities('my.hrms');
  for (const name of REFERENCING_ENTITIES) {
    if (!entities[name]) continue;
    for (const part of chunk(ids)) {
      const rows = await tx.run(SELECT.distinct.from(entities[name]).columns('employee_ID').where({ employee_ID: { in: part } }));
      rows.forEach(r => referenced.add(r.employee_ID));
    }
  }
  return referenced;
}

// --- ФУНКЦИЯ СОХРАНЕНИЯ СОТРУДНИКОВ ---
async function saveToDataBase(hrmEmployees, officeMap, jobTitlesMap, gradesMap) {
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
    const hrmProfileUrl = `${HRM_HOST}/employee/${emp.id}/company-role`;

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
      grade: gradeName,
      profileLink: hrmProfileUrl,
      photoFile: extractPhotoFile(emp.employeeAdditionalInfo?.linkProfilePictureMini || emp.employeeAdditionalInfo?.linkProfilePicture)
    };
  });

  if (entries.length === 0) return;

  const tx = db.tx();
  try {
    const actualEntries = entries.filter(e => e.lifecycleStatus === 'ACTUAL');
    const localEmployees = await tx.run(SELECT.from(Employees).columns('ID', 'lifecycleStatus'));

    // Вычисляем "мертвые души" (есть у нас, но уже нет в свежей выгрузке HRM)
    const incomingActualIds = new Set(actualEntries.map(e => e.ID));
    const ghosts = localEmployees.filter(e => !incomingActualIds.has(e.ID));

    const referencedIds = await findReferencedEmployees(tx, db, ghosts.map(e => e.ID));
    const toRemove = ghosts.filter(e => !referencedIds.has(e.ID)).map(e => e.ID);
    const toDeactivate = ghosts.filter(e => referencedIds.has(e.ID) && e.lifecycleStatus === 'ACTUAL').map(e => e.ID);

    for (const ids of chunk(toRemove)) {
      await tx.run(DELETE.from(Employees).where({ ID: { in: ids } }));
    }
    for (const ids of chunk(toDeactivate)) {
      await tx.run(UPDATE(Employees).set({ lifecycleStatus: 'DELETED' }).where({ ID: { in: ids } }));
    }

    if (actualEntries.length > 0) {
      await tx.run(UPSERT.into(Employees).entries(actualEntries));
    }

    await tx.commit();
    LOG.info(`Employees saved: ${actualEntries.length} ACTUAL, ${toRemove.length} no longer in HRM removed, ${toDeactivate.length} kept as DELETED (referenced by candidates, allocations or accesses)`, {
      payload: { removed: toRemove, deactivated: toDeactivate }
    });
  } catch (error) {
    await tx.rollback();
    LOG.error('HRM sync: failed to save employees to database', {
      entity: 'Employees',
      payload: { count: entries.length },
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
    LOG.info(`${entries.length} unique locations updated`);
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
    LOG.info(`${entries.length} unique grades updated`);
  } catch (error) {
    await tx.rollback();
    LOG.error('Failed to save grades to database', {
      entity: 'Grades',
      payload: entries,
      reason: error.message,
      stack: error.stack
    });
  }
}

module.exports = {
  syncEmployees,
  getAccessToken,
  HRM_HOST,
};