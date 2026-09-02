const cds = require('@sap/cds');
const { autoUpdateProjectStatus } = require('./project-calculators');

/**
 * Handles complex candidate proposal transaction logic including safety database locks,
 * date boundary validation, budget constraints checking, and Fiori cache busting.
 */
async function proposeNewCandidate(req) {
    const tx = cds.tx(req);
    const positionId = req.params[req.params.length - 1].ID;
    const { employee_ID, cost, startDate, endDate } = req.data;

    const { Positions, Projects, Candidates, Employees } = cds.entities('my.hrms');

    if (!employee_ID || !cost || cost <= 0) {
        return req.error(400, "Please select an Employee and specify a valid Cost.");
    }

    // Apply safety Pessimistic Lock (SELECT FOR UPDATE) to avoid concurrent staffing conflicts
    const pos = await tx.run(
        SELECT.one.from(Positions).where({ ID: positionId }).forUpdate()
    );

    if (!pos) return req.error(404, "Position not found.");

    // Check if the target position scope is already filled
    const approvedCands = await tx.run(
        SELECT.from(Candidates).where({ position_ID: positionId, status: "Approved" })
    );
    if (approvedCands.length > 0) {
        return req.error(422, "Position is already filled (has an approved candidate).");
    }

    // Check for duplicated assignments
    const exists = await tx.run(
        SELECT.one.from(Candidates).columns("ID").where({ position_ID: positionId, employee_ID: employee_ID })
    );
    if (exists) {
        return req.error(422, "This employee is already assigned as a candidate.");
    }

    if (pos.project_ID) {
        // Safe lock on parent project structure to re-evaluate remaining budget constraints
        const proj = await tx.run(
            SELECT.one.from(Projects).where({ ID: pos.project_ID }).forUpdate()
        );

        if (proj) {
            if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
                return req.error(400, "Candidate work start date cannot be later than its end date.", "startDate");
            }

            if (startDate && proj.startDate && new Date(startDate) < new Date(proj.startDate)) {
                req.warn(400, `Warning: Candidate starts before the project start date (${proj.startDate}).`, "startDate");
            }

            if (endDate && proj.endDate && new Date(endDate) > new Date(proj.endDate)) {
                req.warn(400, `Warning: Candidate will work past the project end date (${proj.endDate}).`, "endDate");
            }

            if (proj.budget && Number(cost) > proj.budget - (proj.usedBudget || 0)) {
                req.warn("Warning: This candidate's cost exceeds the remaining project budget!");
            }

            const emp = await tx.run(SELECT.one.from(Employees).where({ ID: employee_ID }));
            if (emp && pos.location && pos.location !== "any" && pos.location !== emp.location) {
                req.warn(`Warning: Employee location (${emp.location}) does not match project location (${pos.location})`);
            }
        }
    }

    // Insert newly proposed candidate item record
    await tx.run(
        INSERT.into(Candidates).entries({
            ID: cds.utils.uuid(),
            position_ID: positionId,
            employee_ID: employee_ID,
            cost: cost,
            status: "Proposed",
            startDate: startDate,
            endDate: endDate,
        })
    );

    // Flip position lifecycle status if currently Open
    if (pos.status === 'Open') {
        await tx.run(UPDATE(Positions).set({ status: 'In review' }).where({ ID: positionId }));
    }

    // Bust Fiori Elements dynamic cache bounds via project modification timestamp bump
    if (pos.project_ID) {
        await autoUpdateProjectStatus(pos.project_ID, req);
        await tx.run(
            UPDATE(Projects).set({ modifiedAt: new Date().toISOString() }).where({ ID: pos.project_ID })
        );
    }

    req.info("Candidate successfully added to the position!");

    if (global.io) {
        req.on('succeeded', () => {
            global.io.emit('data_updated');
        });
    }
}

module.exports = {
    proposeNewCandidate
};
