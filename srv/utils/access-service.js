const cds = require("@sap/cds");
const { getLogger } = require('./logger-service');
const LOG = getLogger('access');

/**
 * Bulk-grants access to multiple positions (for RM) or to the whole project (for DM).
 */
async function grantBulkPositionAccess(req) {
    const projectId = req.params[req.params.length - 1].ID;
    const { employee_ID, position_IDs, role } = req.data;
    const { PositionAccesses } = cds.entities('my.hrms');

    if (!employee_ID) {
        return req.error(400, "Please select an employee.");
    }

    const tx = cds.tx(req);
    const targetRole = role || 'RM';

    // =====================================
    // ЛОГИКА ДЛЯ DELIVERY MANAGER (DM)
    // =====================================
    if (targetRole === 'DM') {
        const existingDM = await tx.run(
            SELECT.one.from(PositionAccesses).where({
                project_ID: projectId,
                employee_ID: employee_ID,
                role: 'DM'
            })
        );

        LOG.info('Access granted', {
            entity: 'PositionAccesses',
            userId: req.user?.id,
            payload: { projectId, employeeId: employee_ID, role: targetRole }
        });

        if (existingDM) {
            return req.info("This employee is already a Delivery Manager for this project.");
        }

        await tx.run(INSERT.into(PositionAccesses).entries({
            ID: cds.utils.uuid(),
            project_ID: projectId,
            position_ID: null, // Привязываем доступ ко всему проекту, а не к позиции
            employee_ID: employee_ID,
            role: 'DM'
        }));

        req.info("Delivery Manager access granted successfully!");
        return;
    }

    // =====================================
    // ЛОГИКА ДЛЯ PROJECT MANAGER (PM)
    // =====================================
    if (targetRole === 'PM') {
        const existingPM = await tx.run(
            SELECT.one.from(PositionAccesses).where({
                project_ID: projectId,
                employee_ID: employee_ID,
                role: 'PM'
            })
        );

        if (existingPM) {
            return req.info("This employee is already a Project Manager for this project.");
        }

        await tx.run(INSERT.into(PositionAccesses).entries({
            ID: cds.utils.uuid(),
            project_ID: projectId,
            position_ID: null,
            employee_ID: employee_ID,
            role: 'PM'
        }));

        req.info("Project Manager access granted successfully!");
        return;
    }

    // =====================================
    // ЛОГИКА ДЛЯ RESOURCE MANAGER (RM)
    // =====================================
    if (!position_IDs || position_IDs.length === 0) {
        return req.error(400, "Please select at least one position for Resource Manager.");
    }

    const existingAccesses = await tx.run(
        SELECT.from(PositionAccesses)
            .columns('position_ID', 'role')
            .where({
                position_ID: { in: position_IDs },
                employee_ID: employee_ID
            })
    );

    const existingPosIds = new Set(
        existingAccesses
            .filter(a => a.role === 'RM')
            .map(a => a.position_ID)
    );

    const newPositionsToAssign = position_IDs.filter(posId => !existingPosIds.has(posId));

    if (newPositionsToAssign.length === 0) {
        return req.info("All selected positions already have access granted for this role.");
    }

    const bulkEntries = newPositionsToAssign.map(posId => ({
        ID: cds.utils.uuid(),
        project_ID: projectId,
        position_ID: posId,
        employee_ID: employee_ID,
        role: 'RM'
    }));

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
    LOG.info('Access revoked', {
        entity: 'PositionAccesses',
        userId: req.user?.id,
        payload: { accessId: access_ID }
    });
    req.info("Access revoked successfully.");
}

module.exports = {
    grantBulkPositionAccess,
    revokePositionAccess
};