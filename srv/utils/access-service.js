const cds = require("@sap/cds");

/**
 * Bulk-grants access to multiple positions for a specific employee.
 */
async function grantBulkPositionAccess(req) {
    const projectId = req.params[req.params.length - 1].ID;
    const { employee_ID, position_IDs } = req.data;
    const { PositionAccesses } = cds.entities('my.hrms');

    if (!employee_ID || !position_IDs || position_IDs.length === 0) {
        return req.error(400, "Please select an employee and at least one position.");
    }

    const tx = cds.tx(req);

    // Fetch ALL existing assignments for this employee in ONE query
    const existingAccesses = await tx.run(
        SELECT.from(PositionAccesses)
            .columns('position_ID')
            .where({
                position_ID: { in: position_IDs },
                employee_ID: employee_ID
            })
    );

    // Create a fast lookup Set of already assigned position IDs
    const existingPosIds = new Set(existingAccesses.map(a => a.position_ID));

    // Filter out entries that are already present in the database to prevent duplicates
    const newPositionsToAssign = position_IDs.filter(posId => !existingPosIds.has(posId));

    if (newPositionsToAssign.length === 0) {
        req.info("All selected positions already have access granted.");
        return;
    }

    // Prepare a bulk array of entity entries
    const bulkEntries = newPositionsToAssign.map(posId => ({
        ID: cds.utils.uuid(),
        project_ID: projectId,
        position_ID: posId,
        employee_ID: employee_ID
    }));

    //Perform ONE single bulk INSERT operation for all new assignments
    await tx.run(INSERT.into(PositionAccesses).entries(bulkEntries));

    req.info(`Successfully granted access to ${bulkEntries.length} positions!`);
}

/**
 * Revokes specific position access token.
 */
async function revokePositionAccess(req) {
    const { access_ID } = req.data;
    const { PositionAccesses } = cds.entities('my.hrms');

    await cds.tx(req).run(DELETE.from(PositionAccesses).where({ ID: access_ID }));
    req.info("Access revoked successfully.");
}

module.exports = {
    grantBulkPositionAccess,
    revokePositionAccess
};
