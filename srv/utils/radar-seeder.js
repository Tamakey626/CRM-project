const cds = require("@sap/cds");
const { RADAR_MOCK_EMPLOYEES, RADAR_MOCK_PROJECTS } = require("./constants");

/**
 * Seeds rich mock allocation history and capacity limits for the Resource Radar MVP.
 */
async function seedResourceRadarMockData() {
    if (process.env.NODE_ENV === 'test') return;

    const tx = cds.tx();
    try {
        const existingAlloc = await tx.run(SELECT.one.from('my.hrms.EmployeeAllocations'));
        if (existingAlloc) {
            await tx.commit();
            return;
        }

        console.log('--- Seeding Rich Mock Data for MVP ---');
        const today = new Date();
        const aMonths = [];
        for (let i = 0; i < 6; i++) {
            let d = new Date(today.getFullYear(), today.getMonth() + i, 1);
            aMonths.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
        }

        // 🚀 OPTIMIZATION: Insert clean array footprints from centrally isolated constants
        await tx.run(INSERT.into('my.hrms.Employees').entries(RADAR_MOCK_EMPLOYEES));

        // Generate dynamic UUID bounds for projects blueprint mapping sequence
        const projectBlueprints = RADAR_MOCK_PROJECTS.map(p => ({ ...p, ID: cds.utils.uuid() }));
        await tx.run(INSERT.into('my.hrms.Projects').entries(projectBlueprints));

        const p1 = projectBlueprints[0].ID, p2 = projectBlueprints[1].ID,
              p3 = projectBlueprints[2].ID, p4 = projectBlueprints[3].ID, p5 = projectBlueprints[4].ID;

        const aCalendar = aMonths.map(m => ({ yearMonth: m, normHours: 168.0 }));
        await tx.run(INSERT.into('my.hrms.ProductionCalendar').entries(aCalendar));

        const aAllocations = [];
        const warnings = [];

        const addAlloc = (empId, projId, mIdx, fte, eDate, noEnd, rawName) => {
            const allocId = cds.utils.uuid();
            aAllocations.push({
                ID: allocId, employee_ID: empId, project_ID: projId,
                yearMonth: aMonths[mIdx], bookedHours: Math.round(fte * 168), fte: fte,
                startDate: "2026-01-01", endDate: eDate, hasNoEndDate: noEnd, parserRawName: rawName
            });
            return allocId;
        };

        const addAllocRange = (empId, projId, startMIdx, endMIdx, fte, eDate, noEnd, rawName) => {
            let firstAllocId = null;
            for (let m = startMIdx; m <= endMIdx && m < aMonths.length; m++) {
                const allocId = addAlloc(empId, projId, m, fte, eDate, noEnd, rawName);
                if (firstAllocId === null) firstAllocId = allocId;
            }
            return firstAllocId;
        };

        const datePast7Aug = new Date(today.getFullYear(), today.getMonth(), 7).toISOString().split('T')[0];
        const dateAug31    = new Date(today.getFullYear(), today.getMonth(), 31).toISOString().split('T')[0];
        const dateSep15    = new Date(today.getFullYear(), today.getMonth() + 1, 15).toISOString().split('T')[0];
        const dateOct10    = new Date(today.getFullYear(), today.getMonth() + 2, 10).toISOString().split('T')[0];
        const dateJan31    = new Date(today.getFullYear() + 1, 0, 31).toISOString().split('T')[0];

        const s1 = addAllocRange(9901, p1, 0, 5, 0.8, dateJan31, false, "Kleshchyk Siarhei");
        addAllocRange(9901, p2, 0, 5, 0.4, dateJan31, false, "Kleshchyk Siarhei");
        addAllocRange(9902, p1, 0, 5, 0.8, datePast7Aug, false, "Voranava Hanna");
        addAllocRange(9903, p4, 0, 5, 0.8, dateSep15, true, "Semianchuk Aliaksei");
        addAllocRange(9904, p3, 0, 5, 0.7, dateAug31, false, "Shastakova Anna");
        addAllocRange(9905, p2, 0, 5, 0.9, dateAug31, false, "Trubkina Katsiaryna");
        addAllocRange(9906, p1, 0, 5, 0.5, dateAug31, false, "Lashkevich Yuliya");
        addAllocRange(9907, p3, 0, 5, 0.5, dateOct10, false, "Mariia Gorinova");
        addAllocRange(9908, p2, 0, 5, 0.6, dateJan31, false, "Nikishkina Volha");
        addAllocRange(9909, p5, 0, 5, 1.0, dateJan31, false, "Mark Zucarello");
        const s10 = addAllocRange(9910, p5, 0, 5, 1.1, dateOct10, true, "Andrushkevich M.");

        await tx.run(INSERT.into('my.hrms.EmployeeAllocations').entries(aAllocations));

        warnings.push({ ID: cds.utils.uuid(), allocation_ID: s1, message: "FTE exceeds 1.0 in current month." });
        warnings.push({ ID: cds.utils.uuid(), allocation_ID: s10, message: "No end date set. Hours booked." });
        await tx.run(INSERT.into('my.hrms.AllocationWarnings').entries(warnings));

        await tx.commit();
        console.log('--- MVP Mock Data Seeded Successfully ---');
    } catch (e) {
        await tx.rollback();
        console.error('Error seeding mock data:', e);
    }
}

module.exports = { seedResourceRadarMockData };
