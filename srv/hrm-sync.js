const { entities } = require("@sap/cds");
const cds = require("@sap/cds");

const HRM_HOST = "https://hrm-stage.inno.ws";
const CLIENT_ID = "innowise-group";
const USERNAME = "hrm_sandbox_user1";
const PASSWORD = "agentCat47@";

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
  console.log("Syncronization start...");
  try {
    const token = await getAccessToken();
    const officeMap = await getOfficesMap(token);
    const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=0&size=50&sort=id,asc`;

    await saveLocations(officeMap);

    const response = await fetch(searchUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`, 
      },
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      throw new Error(`API HRM ERROR: ${response.statusText}`);
    }

    const data = await response.json();
    // Исправлено: conent -> content
    const employeesFromHrm = data.content; 

    console.log(`HRM SYNC got employees: ${employeesFromHrm.length}`);
    await saveToDataBase(employeesFromHrm, officeMap);

    console.log("HRM Sync has finished");
  } catch (error) {
    console.error("Syncronization error: ", error);
  }
}

async function saveToDataBase(hrmEmployees, officeMap) {
  const db = await cds.connect.to("db");
  const { Employees } = db.entities("my.hrms");

  const entries = hrmEmployees
    .filter((emp) => emp.lifecycleStatus === "ACTUAL")
    .map((emp) => {
      const rawOfficeId = emp.employeeAdditionalInfo?.officeId;
      const locationName = officeMap[rawOfficeId] || "Unknown";

      return {
        ID: emp.id,
        firstName: emp.firstNameRu || emp.firstNameEn || "Unknown",
        lastName: emp.lastNameRu || emp.lastNameEn || "Unknown",
        email: emp.email || "",
        lifecycleStatus: emp.lifecycleStatus,
        location: locationName, // <-- Теперь здесь лежит нормальное название!
        cost: 0,
        isManager: false,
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

module.exports = {
  syncEmployees,
};