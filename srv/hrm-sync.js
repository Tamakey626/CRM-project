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

async function syncEmployees() {
  console.log("Syncronization start...");
  try {
    const token = await getAccessToken();
    const searchUrl = `${HRM_HOST}/api/employee-management/api/v1/employees/v2/search?page=0&size=50&sort=id,asc`;

    const response = await fetch(searchUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Исправлено: Authrization -> Authorization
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
    await saveToDataBase(employeesFromHrm);

    console.log("HRM Sync has finished");
  } catch (error) {
    console.error("Syncronization error: ", error);
  }
}

async function saveToDataBase(hrmEmployees) {
  const db = await cds.connect.to("db");
  const { Employees } = db.entities("my.hrms");

  const entries = hrmEmployees
    .filter((emp) => emp.lifecycleStatus === "ACTUAL")
    .map((emp) => ({
      ID: emp.id,
      firstName: emp.firstNameRu || emp.firstNameEn || "Unknown",
      lastName: emp.lastNameRu || emp.lastNameEn || "Unknown",
      email: emp.email || "",
      lifecycleStatus: emp.lifecycleStatus,
      officeId: emp.employeeAdditionalInfo?.officeId || null,
      cost: 0,
      isManager: false,
    }));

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
}

module.exports = {
  syncEmployees,
};