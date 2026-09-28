/**
 * Resolves standard authorization flags and group scopes based on native req roles
 * @param {object} req - SAP CAP native request context matrix
 * @returns {object} Stripped roles and capability boolean matrix
 */
function resolveUserContext(req) {
  const isRM = req.user.is("ResourceManager");
  const isPM = req.user.is("ProjectManager");
  const isAdmin = req.user.is("Admin");
  const isDM = req.user.is("DeliveryManager");

  return {
    isRM: isRM && !isPM && !isAdmin,
    isPM: isPM && !isAdmin,
    isAdmin: isAdmin,
    isDM: isDM,
    canCreate: isPM || isAdmin,
  };
}

/**
 * Resolves comprehensive user context profile along with validated hrm photo link
 * @param {object} req - SAP CAP native request context matrix
 * @param {function} photoPath - Utility function to compile direct file storage path
 * @returns {Promise<object>} Combined profile telemetry metadata framework
 */
async function processUserInfoResolution(req, photoPath) {
  const userContext = resolveUserContext(req);

  const emp = await SELECT.one
    .from('my.hrms.Employees')
    .columns('ID', 'photoFile')
    .where({ email: req.user.id, lifecycleStatus: 'ACTUAL' });

  return {
    ...userContext,
    photoUrl: emp?.photoFile && typeof photoPath === 'function' ? photoPath(emp.ID) : null
  };
}

module.exports = {
  resolveUserContext,
  processUserInfoResolution
};