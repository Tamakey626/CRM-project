const { entities } = require("@sap/cds");
const cds = require("@sap/cds");

const HRM_HOST = "https://hrm-stage.inno.ws";
const CLIENT_ID = "innowise-group";
const USERNAME = "hrm_sandbox_user1";
const PASSWORD = "agentCat47@";
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function getAccessToken() {
  console.log("Asking for token from KeyCloak");
  const tokenUrl = `${HRM_HOST}/auth/realms/innowise-group/protocol/openid-connect/token`;

  const params = new URLSearchParams();
  params.append("grant_type", "password");
  params.append("client_id", CLIENT_ID);
  params.append("username", USERNAME);
  params.append("password", PASSWORD);

  const response = await fetch(tokenUrl, {
    method: "POST",
    // Исправлено: from -> form
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  // Исправлено: response.ok и statusText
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

async function syncEmployees() {
  console.log("[HRM Sync] Synchronization start...");
  try {
    const token = await getAccessToken();
    const officeMap = await getOfficesMap(token);
    await saveLocations(officeMap);
    const jobTitlesMap = await getJobTitlesMap(token);
    let page = 0;
    let totalPages = 1;
    const size = 50; 
    let totalSaved = 0;
    while (page < totalPages) {
      console.log(`[HRM Sync] Fetching page ${page + 1} of ${totalPages}...`);
      
      const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=${page}&size=${size}&sort=id,desc`;
      try{
      const response = await fetch(searchUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });

      if (!response.ok) {
        const errorDetails = await response.text();
        throw new Error(`API HRM ERROR (Status: ${response.status}): ${errorDetails}`);
      }

      const data = await response.json();
      const employeesFromHrm = data.content;
      totalPages = data.totalPages;
      await saveToDataBase(employeesFromHrm, officeMap, jobTitlesMap);
      totalSaved += employeesFromHrm.length;
    }catch(pageError){
      console.error(`[HRM Sync] Failed to fetch page ${page + 1}:`, pageError.message);
    }
      page++;
      if (page < totalPages) {
        await delay(1000);
      }
    }

    console.log(`[HRM Sync] Finished! Total employees processed: ${totalSaved}`);
  } catch (error) {
    console.error("[HRM Sync] Synchronization error: ", error);
  }
}

async function saveToDataBase(hrmEmployees, officeMap, jobTitlesMap) {
  const db = await cds.connect.to("db");
  const { Employees } = db.entities("my.hrms");

  const entries = hrmEmployees.map((emp) => {


      const rawOfficeId = emp.employeeAdditionalInfo?.officeId;
      const locationName = officeMap[rawOfficeId] || "Unknown";
      const jobTitleId = emp.employeeAdditionalInfo?.jobTitleId;
      const jobTitleName = jobTitlesMap[jobTitleId] || "";
      const isManagerRole = jobTitleName.toLowerCase().includes("manager");

      return {
        ID: emp.id,
        firstName: emp.firstNameRu || emp.firstNameEn || "Unknown",
        lastName: emp.lastNameRu || emp.lastNameEn || "Unknown",
        email: emp.email || "",
        lifecycleStatus: emp.lifecycleStatus,
        location: locationName,
        cost: 0,
        isManager: isManagerRole,
      };
    });

    // Исправлено: entities.length -> entries.length
    if(entries.length === 0) return;

    const tx = db.tx();
    try{
        await tx.run(UPSERT.into(Employees).entries(entries));
        await tx.commit();
        console.log(`[HRM Sync] ${entries.length} entries saved/updated in db.`);
    }catch(error){
        await tx.rollback();
        console.error('HRM Sync with db ERROR: ', error)
    }
};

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

async function getJobTitlesMap(token) {
  console.log("Downloading ALL dictionaries to find jobTitle...");
  
  // Добавили префикс /api/, как это сделано в функции с офисами!
  // Если ошибка останется, можешь убрать первое /api, но скорее всего дело именно в нем.
  const url = `${HRM_HOST}/api/dictionaries/api/v2/dictionaries`;

  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json" // ЯВНО просим сервер вернуть JSON, а не веб-страницу
    },
  });

  // Читаем ответ как простой текст, чтобы скрипт не падал при парсинге HTML
  const textData = await response.text();

  if (!response.ok) {
    console.error(`[ERROR] Status: ${response.status}. Response:`, textData.substring(0, 300));
    throw new Error(`Failed to fetch dictionaries: ${response.statusText}`);
  }

  let allDictionaries;
  try {
    allDictionaries = JSON.parse(textData);
  } catch (e) {
    console.error("🚨 СЕРВЕР ВЕРНУЛ HTML ВМЕСТО JSON! Вот начало ответа сервера:");
    console.error(textData.substring(0, 400));
    console.error("👉 Проверь правильность ссылки:", url);
    throw new Error("Invalid JSON response"); // Останавливаем выполнение
  }

  const map = {};
  const jobTitleDict = allDictionaries.find(dict => dict.name === "jobTitle");

  if (jobTitleDict && jobTitleDict.values) {
    for (let item of jobTitleDict.values) {
      map[item.id] = item.value; 
    }
  } else {
    console.warn("Словарь jobTitle не найден в общем списке!");
  }

  return map;
}

module.exports = {
  syncEmployees,
};