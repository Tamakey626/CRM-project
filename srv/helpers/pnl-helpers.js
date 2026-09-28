const cds = require("@sap/cds");
/**
 * Handles the business logic for previewing PnL spreadsheet data
 * @param {object} req - CAP request context object
 * @param {object} Projects - CAP Projects entity definition
 * @param {function} fetchGoogleSheetData - Core fetch function from sheets utility
 * @returns {Promise<Array<object>>} Lightweight mapped positions array for UI injection
 */
async function handleProjectPnLPreview(req, Projects, fetchGoogleSheetData) {
  const projectId = req.params[req.params.length - 1].ID;
  const project = await SELECT.one.from(Projects).where({ ID: projectId });

  if (!project || !project.googleSheetLink) {
    return req.error(400, "Please add a Google Sheet link to the project and save it first.");
  }

  try {
    const parsedData = await fetchGoogleSheetData(project, cds.tx(req), { fresh: true });
    if (!parsedData || !parsedData.positions) return [];

    return parsedData.positions.map(p => ({
      title: p.position,
      grade: p.grade,
      department: p.department
    }));
  } catch (e) {
    return req.error(500, "Error parsing spreadsheet: " + e.message);
  }
}

module.exports = {
    handleProjectPnLPreview
}