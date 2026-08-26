sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Fragment",
    "my/hrms/resourceradar/model/formatter"
], function (Controller, Filter, FilterOperator, JSONModel, Fragment, formatter) {
    "use strict";

    return Controller.extend("my.hrms.resourceradar.controller.ResourceMonitoring", {
        formatter: formatter,

        onInit: function () {
            // Динамическая генерация 6 месяцев
            const aDynamicMonths = this._generateSixMonths(new Date());
            
            const oRadarModel = new JSONModel({
                peopleMatrix: [],
                allPeopleMatrix: [],
                comingFreeList: [],
                allComingFreeList: [],
                timelinePoints: [],
                monthHeaders: aDynamicMonths.map(m => m.label), // Заголовки для View
                _monthKeys: aDynamicMonths.map(m => m.key),     // Внутренние ключи 'YYYY-MM'
                myPeopleTabTitle: "My people",
                comingFreeTabTitle: "Coming free",
                datesToFixTabTitle: "Dates to fix",
                selectedEmployee: null
            });
            this.getView().setModel(oRadarModel, "radarModel");

            this._loadAvailableDepartments();
            this._loadAllocationsAndBuildData();
        },

        _generateSixMonths: function (oStartDate) {
            const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
            let aMonths = [];
            let d = new Date(oStartDate.getFullYear(), oStartDate.getMonth(), 1);

            for (let i = 0; i < 6; i++) {
                let sYear = d.getFullYear().toString().slice(-2);
                let sMonthStr = String(d.getMonth() + 1).padStart(2, '0');
                aMonths.push({
                    label: `${monthNames[d.getMonth()]} ${sYear}`,
                    key: `${d.getFullYear()}-${sMonthStr}`
                });
                d.setMonth(d.getMonth() + 1);
            }
            return aMonths;
        },

        _loadAvailableDepartments: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oDeptCombo = this.byId("deptFilter");

            const oOperation = oModel.bindContext("/getAvailableDepartments(...)");
            oOperation.execute().then(() => {
                const aDepts = oOperation.getBoundContext().getValue();
                if (Array.isArray(aDepts)) {
                    aDepts.forEach(dept => {
                        oDeptCombo.addItem(new sap.ui.core.Item({ key: dept, text: dept }));
                    });
                }
            }).catch(err => console.error("Error loading departments:", err));
        },

        _loadAllocationsAndBuildData: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oRadarModel = this.getView().getModel("radarModel");
            const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
            
            // Фильтруем данные только для наших 6 месяцев
            const sMinMonth = aMonthKeys[0];
            const sMaxMonth = aMonthKeys[5];

            const oListBinding = oModel.bindList("/EmployeeAllocations", null, null, [
                new Filter("yearMonth", FilterOperator.BT, sMinMonth, sMaxMonth)
            ], {
                $expand: "employee,project"
            });

            oListBinding.requestContexts(0, 5000).then(aContexts => {
                if (!aContexts || aContexts.length === 0) return;
                Promise.all(aContexts.map(c => c.requestObject())).then(aRawAllocations => {
                    this._buildMatrixData(aRawAllocations);
                    this._buildComingFreeData(aRawAllocations);
                });
            });

            const oWarnBinding = oModel.bindList("/AllocationWarnings");
            oWarnBinding.requestContexts().then(aWarnContexts => {
                const iWarns = aWarnContexts.length;
                this.byId("kpiDatesToFixCount").setValue(iWarns);
                oRadarModel.setProperty("/datesToFixTabTitle", `Dates to fix ${iWarns}`);
            }).catch(() => {});
        },

        _buildMatrixData: function (aAllocations) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
            const aMonthLabels = oRadarModel.getProperty("/monthHeaders");
            
            const mEmployees = {};

            aAllocations.forEach(alloc => {
                const emp = alloc.employee || {};
                const empId = emp.ID || "unknown";

                if (!mEmployees[empId]) {
                    const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
                    mEmployees[empId] = {
                        employeeId: empId,
                        name: fullName || ("Employee #" + empId),
                        role: `${emp.grade || 'Specialist'} - ${emp.location || 'Any'}`,
                        aliases: new Set([fullName]),
                        projectsSet: new Set(),
                        assignments: [],
                        monthsData: {},
                        soonestEnd: null
                    };
                    // Инициализация пустых месяцев (m_0 до m_5)
                    aMonthKeys.forEach((key, idx) => {
                        mEmployees[empId].monthsData[`m_${idx}`] = { fte: 0, hours: 0, projects: [] };
                    });
                }

                const empRec = mEmployees[empId];
                if (alloc.parserRawName) empRec.aliases.add(alloc.parserRawName);
                
                if (alloc.project) {
                    empRec.projectsSet.add(alloc.project.ID);
                    empRec.assignments.push(alloc); // Сохраняем для сайд-бара
                }

                const monthIdx = aMonthKeys.indexOf(alloc.yearMonth);
                if (monthIdx !== -1) {
                    const mKey = `m_${monthIdx}`;
                    empRec.monthsData[mKey].fte += Number(alloc.fte) || 0;
                    empRec.monthsData[mKey].hours += Number(alloc.bookedHours) || 0;
                }

                if (alloc.endDate) {
                    if (!empRec.soonestEnd || new Date(alloc.endDate) < new Date(empRec.soonestEnd)) {
                        empRec.soonestEnd = alloc.endDate;
                    }
                }
            });

            const aMatrix = Object.values(mEmployees).map(emp => {
                const overMonthsList = [];
                
                aMonthKeys.forEach((key, idx) => {
                    const mKey = `m_${idx}`;
                    const rawFte = emp.monthsData[mKey].fte;
                    const rawHrs = emp.monthsData[mKey].hours;
                    
                    const isOver = rawFte > 1.0;
                    if (isOver) overMonthsList.push(aMonthLabels[idx]);

                    emp[mKey] = {
                        fte: rawFte > 0 ? parseFloat(rawFte.toFixed(1)) : "0",
                        hoursText: rawHrs > 0 ? `${Math.round(rawHrs)}h` : "0h",
                        isOver: isOver
                    };
                });

                emp.projCount = emp.projectsSet.size;
                emp.overMonthsText = overMonthsList.join(", ");
                emp.hasOver = overMonthsList.length > 0;
                emp.soonestEndFormatted = this._formatDate(emp.soonestEnd);
                emp.aliasesText = Array.from(emp.aliases).join(" · ");
                
                return emp;
            });

            oRadarModel.setProperty("/peopleMatrix", aMatrix);
            oRadarModel.setProperty("/allPeopleMatrix", aMatrix);
            oRadarModel.setProperty("/myPeopleTabTitle", `My people ${aMatrix.length}`);
            
            this.byId("kpiPeopleCount").setValue(aMatrix.length);
            this.byId("kpiOverFteCount").setValue(aMatrix.filter(p => p.hasOver).length);
        },

        _buildComingFreeData: function (aAllocations) {
            const today = new Date();
            const aComingFree = [];
            const mKeyMap = {}; // Дедупликация

            aAllocations.forEach(alloc => {
                if (!alloc.endDate) return;
                const emp = alloc.employee || {};
                const proj = alloc.project || {};
                const key = `${emp.ID}_${proj.ID}`;

                // Берем самую свежую запись аллокации для проекта
                if (!mKeyMap[key] || (alloc.yearMonth > mKeyMap[key].yearMonth)) {
                    mKeyMap[key] = alloc;
                }
            });

            Object.values(mKeyMap).forEach(alloc => {
                const endDate = new Date(alloc.endDate);
                
                // Логика HOW WE KNOW
                let howWeKnow = "ESTIMATED FROM HOURS";
                let howWeKnowState = "Warning";

                if (alloc.hasNoEndDate === false) {
                    if (endDate < today) {
                        howWeKnow = "PM DATE IS STALE";
                        howWeKnowState = "Error";
                    } else {
                        howWeKnow = "PM SET IT";
                        howWeKnowState = "Success";
                    }
                } else if (alloc.hasNoEndDate === true) {
                    howWeKnow = "NO END DATE COLUMN";
                    howWeKnowState = "Warning";
                }

                aComingFree.push({
                    personName: `${alloc.employee.firstName} ${alloc.employee.lastName}`,
                    personRole: alloc.employee.grade || "Specialist",
                    projectName: alloc.project.name,
                    pmName: alloc.project.ownerEmail,
                    untilDate: endDate,
                    untilFormatted: this._formatDate(alloc.endDate),
                    howWeKnow: howWeKnow,
                    howWeKnowState: howWeKnowState,
                    lastMonth: alloc.yearMonth
                });
            });

            aComingFree.sort((a, b) => a.untilDate - b.untilDate);

            // Построение Таймлайна
            const oRadarModel = this.getView().getModel("radarModel");
            oRadarModel.setProperty("/comingFreeList", aComingFree);
            oRadarModel.setProperty("/allComingFreeList", aComingFree);
            oRadarModel.setProperty("/comingFreeTabTitle", `Coming free ${aComingFree.length}`);
            this.byId("kpiComingFreeCount").setValue(aComingFree.length);
        },

        onCloseSideSheet: function () {
            if (this._pSideSheet) {
                this._pSideSheet.then(function (oDialog) {
                    oDialog.close();
                });
            }
        },

        _formatDate: function (sDate) {
            if (!sDate) return "";
            const d = new Date(sDate);
            const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${d.getDate()} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
        },

        onEmployeeSelect: function (oEvent) {
            const oItem = oEvent.getParameter("listItem");
            const oContext = oItem.getBindingContext("radarModel");
            
            // Клонируем данные сотрудника для редактирования в модели
            const oEmpData = Object.assign({}, oContext.getObject());

            // 1. Агрегация помесячных аллокаций в ЕДИНУЮ карточку на один проект
            const mGroupedProjects = {};
            (oEmpData.assignments || []).forEach(alloc => {
                const projId = (alloc.project && alloc.project.ID) ? alloc.project.ID : "unknown";

                if (!mGroupedProjects[projId]) {
                    mGroupedProjects[projId] = {
                        project: alloc.project,
                        endDate: alloc.endDate || null,
                        hasNoEndDate: !!alloc.hasNoEndDate,
                        lastMonth: alloc.yearMonth,
                        bookedHours: 0
                    };
                }

                // Суммируем часы по проекту за весь период
                mGroupedProjects[projId].bookedHours += Number(alloc.bookedHours || 0);

                // Находим самый поздний месяц с запланированными часами
                if (alloc.yearMonth && alloc.yearMonth > mGroupedProjects[projId].lastMonth) {
                    mGroupedProjects[projId].lastMonth = alloc.yearMonth;
                }

                // Берем дату окончания проекта из плана, если она есть
                if (alloc.endDate && (!mGroupedProjects[projId].endDate || alloc.endDate > mGroupedProjects[projId].endDate)) {
                    mGroupedProjects[projId].endDate = alloc.endDate;
                }
            });

            const aUniqueAssignments = Object.values(mGroupedProjects);

            // 2. Обновляем списки в объекте сотрудника
            oEmpData.assignments = aUniqueAssignments;
            oEmpData.activeAssignmentsCount = aUniqueAssignments.filter(a => a.bookedHours > 0).length;
            oEmpData.uniqueProjects = aUniqueAssignments.map(a => ({ name: a.project ? a.project.name : "Project" }));

            // 3. Записываем подготовленные данные в модель
            this.getView().getModel("radarModel").setProperty("/selectedEmployee", oEmpData);

            if (!this._pSideSheet) {
                this._pSideSheet = Fragment.load({
                    id: this.getView().getId(),
                    name: "my.hrms.resourceradar.view.fragments.EmployeeSideSheet",
                    controller: this
                }).then(function (oDialog) {
                    this.getView().addDependent(oDialog);
                    return oDialog;
                }.bind(this));
            }

            this._pSideSheet.then(function (oDialog) {
                oDialog.open();
            });
        }
    });
});