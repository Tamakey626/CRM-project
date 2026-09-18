const cds = require("@sap/cds");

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
    req.info("Access revoked successfully.");
}

/**
 * Synchronizes the project's Delivery Manager access with the selected email.
 */
async function syncProjectDeliveryManager(req, projectId) {
    if (!Object.prototype.hasOwnProperty.call(req.data, 'deliveryManagerEmail')) return;

    const { Employees, PositionAccesses } = cds.entities('my.hrms');
    const tx = cds.tx(req);
    const email = req.data.deliveryManagerEmail || null;

    let employeeId = null;
    if (email) {
        const employee = await tx.run(
            SELECT.one.from(Employees).columns('ID').where({
                email,
                lifecycleStatus: 'ACTUAL'
            })
        );
        if (!employee) {
            return req.error(400, "Selected Delivery Manager is not an active employee.");
        }
        employeeId = employee.ID;
    }

    await tx.run(
        DELETE.from(PositionAccesses).where({
            project_ID: projectId,
            role: 'DM'
        })
    );

    if (employeeId) {
        await tx.run(INSERT.into(PositionAccesses).entries({
            ID: cds.utils.uuid(),
            project_ID: projectId,
            employee_ID: employeeId,
            role: 'DM'
        }));
    }
}

module.exports = {
    grantBulkPositionAccess,
    revokePositionAccess,
    syncProjectDeliveryManager
};