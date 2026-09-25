sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Fragment",
    "sap/m/Popover",
    "sap/m/List",
    "sap/m/StandardListItem",
    "sap/m/PlacementType",
    "sap/m/MessageToast",
    "my/hrms/resourceradar/model/formatter",
    "my/hrms/resourceradar/utils/SvgGenerator"
], function (Controller, JSONModel, Fragment, Popover, List, StandardListItem, PlacementType, MessageToast, formatter, SvgGenerator) {
    "use strict";

    return Controller.extend("my.hrms.resourceradar.controller.ResourceMonitoring", {
        formatter: formatter,

        onInit: function () {
            window._initTimelineDrag = this._initTimelineDrag.bind(this);

            const aDynamicMonths = this._generateSixMonths(new Date());

            const oRadarModel = new JSONModel({
                peopleMatrix: [],
                allPeopleMatrix: [],
                comingFreeList: [],
                datesToFixList: [],
                whatMovedList: [],
                immaterialChangesCount: 0,
                whatMovedTabTitle: "What moved",
                monthHeaders: aDynamicMonths.map((m) => m.label),
                _monthKeys: aDynamicMonths.map((m) => m.key),
                myPeopleTabTitle: "My people",
                comingFreeTabTitle: "Coming free",
                datesToFixTabTitle: "Dates to fix",
                selectedEmployee: null,
                timelineSvgHtml: "",
                selectedTimelineDate: "",
                selectedTimelinePeople: []
            });
            this.getView().setModel(oRadarModel, "radarModel");

            this._loadAllocationsAndBuildData();
        },

        onKpiPress: function (oEvent) {
            const sTargetTab = oEvent.getSource().data("targetTab");
            const oTabBar = this.byId("radarTabBar");
            if (oTabBar && sTargetTab) {
                oTabBar.setSelectedKey(sTargetTab);
            }
        },

        getGroupHeader: function (oGroup) {
            return new sap.m.GroupHeaderListItem({
                title: oGroup.key,
                upperCase: true
            });
        },

        _generateSixMonths: function (oStartDate) {
            const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
            let aMonths = [];
            let d = new Date(oStartDate.getFullYear(), oStartDate.getMonth(), 1);
            for (let i = 0; i < 6; i++) {
                let sYear = d.getFullYear().toString().slice(-2);
                let sMonthStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
                aMonths.push({ label: `${monthNames[d.getMonth()]} ${sYear}`, key: sMonthStr });
                d.setMonth(d.getMonth() + 1);
            }
            return aMonths;
        },

        onFilterChange: function () {
            if (this._filterTimeout) {
                clearTimeout(this._filterTimeout);
            }

            this._filterTimeout = setTimeout(() => {
                const sSearchQuery = this.byId("searchField").getValue().toLowerCase();
                const oDeptCombo = this.byId("deptFilter");
                const sSelectedDept = oDeptCombo ? oDeptCombo.getSelectedKey() : "ALL";
                
                const oRadarModel = this.getView().getModel("radarModel");
                const aAllPeople = oRadarModel.getProperty("/allPeopleMatrix") || [];

                let aFilteredPeople = aAllPeople.filter(emp => {
                    const matchesSearch = !sSearchQuery || 
                                          emp.person.toLowerCase().includes(sSearchQuery) || 
                                          (emp.alsoWrittenAs && emp.alsoWrittenAs.toLowerCase().includes(sSearchQuery));
                    
                    const matchesDept = !sSelectedDept || sSelectedDept === "ALL" || emp.department === sSelectedDept;

                    return matchesSearch && matchesDept;
                });

                if (sSelectedDept && sSelectedDept !== "ALL") {
                    aFilteredPeople.sort((a, b) => a.person.localeCompare(b.person));
                }

                oRadarModel.setProperty("/peopleMatrix", aFilteredPeople);
                oRadarModel.setProperty("/myPeopleTabTitle", `My people ${aFilteredPeople.length}`);
                this.byId("kpiPeopleCount").setValue(aFilteredPeople.length);
            }, 400);
        },

        _loadAllocationsAndBuildData: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oRadarModel = this.getView().getModel("radarModel");

            const oPeopleBinding = oModel.bindList("/RadarPeople", null, null, null, { $expand: "months" });
            oPeopleBinding.requestContexts(0, 5000).then((aContexts) => {
                if (!aContexts || aContexts.length === 0) return;
                const aPeople = aContexts.map((c) => c.getObject());
                this._formatPeopleForTable(aPeople);
            }).catch(err => console.error("Error loading RadarPeople:", err));

            const oFindingsBinding = oModel.bindList("/RadarFindings");
            oFindingsBinding.requestContexts(0, 1000).then((aContexts) => {
                const iWarns = aContexts.length;
                this.byId("kpiDatesToFixCount").setValue(iWarns);
                oRadarModel.setProperty("/datesToFixTabTitle", `Dates to fix ${iWarns}`);
                oRadarModel.setProperty("/datesToFixList", aContexts.map(c => c.getObject()));
            });

            const oComingFreeBinding = oModel.bindList("/RadarAssignments");
            oComingFreeBinding.requestContexts(0, 1000).then((aContexts) => {
                const aAssignments = aContexts.map(c => c.getObject());
                const aComingFree = aAssignments.filter(a => a.untilSource === 'declared' || a.untilSource === 'estimated-from-load');
                
                this.byId("kpiComingFreeCount").setValue(aComingFree.length);
                oRadarModel.setProperty("/comingFreeTabTitle", `Coming free ${aComingFree.length}`);
                oRadarModel.setProperty("/comingFreeList", aComingFree);

                const sTimelineSvg = SvgGenerator.generateTimelineSvg(aComingFree);
                oRadarModel.setProperty("/timelineSvgHtml", sTimelineSvg);
            });

            // Загрузка данных для вкладки WHAT MOVED
            const oChangesBinding = oModel.bindList("/RadarChanges");
            oChangesBinding.requestContexts(0, 1000).then((aContexts) => {
                const aChanges = aContexts.map(c => c.getObject());
                this._processChangesData(aChanges);
            }).catch(err => console.error("Error loading RadarChanges:", err));
        },

        _processChangesData: function (aChanges) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aAllPeople = oRadarModel.getProperty("/allPeopleMatrix") || [];

            let iImmaterialCount = 0;
            const aWhatMoved = [];
            const monthNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

            aChanges.forEach(item => {
                const isMaterial = item.material === true || String(item.material).toLowerCase() === 'true';
                if (!isMaterial) {
                    iImmaterialCount++;
                    return;
                }

                let sDateGroup = "";
                let rawTime = 0;
                if (item.changedAt) {
                    const d = new Date(item.changedAt);
                    if (!isNaN(d.getTime())) {
                        rawTime = d.getTime();
                        sDateGroup = `${d.getDate()} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
                    }
                }

                let sText = "";
                let sDeltaBadge = "";
                let sDeltaClass = "";

                const cType = item.type;
                const metric = item.metric || "";
                const month = item.month || "";
                const delta = Number(item.delta);

                if (cType === "hours_changed") {
                    const mType = (metric.includes("Billable") || metric.toLowerCase().includes("paid")) ? "paid" : "worked";
                    const sign = delta > 0 ? "+" : "";
                    sText = `${month} ${mType} ${sign}${Math.round(delta)}h`;

                    if (!isNaN(delta) && delta !== 0) {
                        sDeltaBadge = (delta > 0 ? "▲" : "▼") + Math.abs(Math.round(delta));
                        sDeltaClass = delta > 0 ? "deltaPositive" : "deltaNegative";
                    }
                } else if (cType === "end_date_changed") {
                    const formatIsoDate = (val) => {
                        if (!val) return "";
                        const d = new Date(val);
                        if (isNaN(d.getTime())) return String(val).slice(0, 10);
                        return d.toISOString().split('T')[0];
                    };
                    sText = `end date ${formatIsoDate(item.prevVal)} to ${formatIsoDate(item.nextVal)}`;
                } else if (cType === "assignment_removed") {
                    sText = "came off";
                } else if (cType === "assignment_added") {
                    sText = "came on";
                } else {
                    sText = cType || "";
                }

                // Поиск роли и грейда человека в общем реестре
                const oPerson = aAllPeople.find(p => p.person && p.person.toLowerCase() === String(item.person || '').toLowerCase());
                const sRoleLevel = oPerson ? oPerson.roleLevelText : "";

                aWhatMoved.push({
                    person: item.person,
                    roleLevelText: sRoleLevel,
                    project: item.project,
                    whatMovedText: sText,
                    deltaBadge: sDeltaBadge,
                    deltaClass: sDeltaClass,
                    dateGroup: sDateGroup,
                    rawDate: rawTime
                });
            });

            aWhatMoved.sort((a, b) => b.rawDate - a.rawDate);

            oRadarModel.setProperty("/whatMovedList", aWhatMoved);
            oRadarModel.setProperty("/immaterialChangesCount", iImmaterialCount);
            oRadarModel.setProperty("/whatMovedTabTitle", `What moved ${aWhatMoved.length}`);

            const oTable = this.byId("whatMovedTable");
            if (oTable && !oTable.getGroupHeaderFactory()) {
                oTable.setGroupHeaderFactory(this.getGroupHeader.bind(this));
            }
        },

        _formatPeopleForTable: function (aPeople) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
            
            const formatMonthName = (iso) => {
                if(!iso) return "";
                const d = new Date(iso + "-01");
                const mNames = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
                return `${mNames[d.getMonth()]} ${d.getFullYear().toString().slice(-2)}`;
            };
            
            const aAllDepts = new Set();

            const aMatrix = aPeople.map(emp => {
                let overMonthsList = [];

                if (emp.department) {
                    aAllDepts.add(emp.department);
                }

                aMonthKeys.forEach((key, idx) => {
                    const mKey = `m_${idx}`;
                    const monthData = (emp.months || []).find(m => m.monthLabel === key) || { fte: 0, workedPlanH: 0, paidPlanH: 0 };
                    
                    const isOver = monthData.fte > 1.0;
                    if (isOver) overMonthsList.push(formatMonthName(key));

                    emp[mKey] = {
                        fte: monthData.fte > 0 ? parseFloat(monthData.fte).toFixed(1) : "0",
                        workedPlanH: monthData.workedPlanH,
                        paidPlanH: monthData.paidPlanH,
                        hoursText: monthData.workedPlanH > 0 ? `${Math.round(monthData.workedPlanH)}/${Math.round(monthData.paidPlanH)}h` : "0h",
                        isOver: isOver
                    };
                });

                emp.hasOver = overMonthsList.length > 0;
                
                if (overMonthsList.length > 1) {
                    emp.overMonthsText = `${overMonthsList[0]} - ${overMonthsList[overMonthsList.length - 1]}`;
                } else if (overMonthsList.length === 1) {
                    emp.overMonthsText = overMonthsList[0];
                } else {
                    emp.overMonthsText = "";
                }

                emp.hasAliases = !!emp.alsoWrittenAs;
                emp.aliasesText = emp.hasAliases ? `also written ${emp.alsoWrittenAs}` : "";

                const sRole = emp.role || "";
                const sLevel = emp.level || "";
                emp.roleLevelText = (sRole + " " + sLevel).trim();
                
                emp.planUpdatedFormatted = emp.planUpdated ? formatter.formatDate(emp.planUpdated) : "";
                emp.soonestEndFormatted = formatter.formatDate(emp.earliestEndOnRecord);
                
                return emp;
            });

            const oDeptCombo = this.byId("deptFilter");
            if (oDeptCombo) {
                const aSortedDepts = Array.from(aAllDepts).sort();
                oDeptCombo.removeAllItems();
                oDeptCombo.addItem(new sap.ui.core.Item({ key: "ALL", text: "All Departments" }));
                aSortedDepts.forEach(dept => {
                    oDeptCombo.addItem(new sap.ui.core.Item({ key: dept, text: dept }));
                });
            }

            oRadarModel.setProperty("/allPeopleMatrix", aMatrix);
            oRadarModel.setProperty("/peopleMatrix", aMatrix);
            oRadarModel.setProperty("/myPeopleTabTitle", `My people ${aMatrix.length}`);
            this.byId("kpiPeopleCount").setValue(aMatrix.length);
            this.byId("kpiOverFteCount").setValue(aMatrix.filter((p) => p.hasOver).length);

            // Обогащаем должности в списке What Moved при асинхронной загрузке
            const aWhatMoved = oRadarModel.getProperty("/whatMovedList") || [];
            if (aWhatMoved.length > 0) {
                aWhatMoved.forEach(item => {
                    const oPerson = aMatrix.find(p => p.person && p.person.toLowerCase() === String(item.person || '').toLowerCase());
                    if (oPerson) {
                        item.roleLevelText = oPerson.roleLevelText;
                    }
                });
                oRadarModel.setProperty("/whatMovedList", aWhatMoved);
            }
        },

        // Единый универсальный обработчик клика по сотруднику для ВСЕХ вкладок
        onEmployeeSelect: function (oEvent) {
            let oItem = oEvent.getParameter("listItem");
            if (!oItem && oEvent.getSource) {
                oItem = oEvent.getSource();
            }

            if (!oItem || !oItem.getBindingContext) return;

            let oContext = oItem.getBindingContext("radarModel") || oItem.getBindingContext();
            if (!oContext) return;

            const oData = oContext.getObject();
            const sPersonName = oData.person || oData.subject || oData.employee;

            if (!sPersonName) return;

            const oRadarModel = this.getView().getModel("radarModel");
            const aAllPeople = oRadarModel.getProperty("/allPeopleMatrix") || [];
            
            const oPerson = aAllPeople.find(p => p.person && p.person.toLowerCase() === sPersonName.toLowerCase());
            const oEmpData = oPerson ? Object.assign({}, oPerson) : { person: sPersonName };

            this._openEmployeeSideSheet(oEmpData);
        },

        _openEmployeeSideSheet: function (oEmpData) {
            if (!oEmpData || !oEmpData.person) return;

            const oModel = this.getOwnerComponent().getModel();
            const oRadarModel = this.getView().getModel("radarModel");
            const sPersonSafe = oEmpData.person.replace(/'/g, "''");

            const oAssignmentsBinding = oModel.bindList("/RadarAssignments", null, null, null, { 
                $filter: `person eq '${sPersonSafe}'`,
                $expand: "months"
            });

            oAssignmentsBinding.requestContexts(0, 100).then((aContexts) => {
                const aAssignments = aContexts.map(c => c.getObject());
                oEmpData.assignments = aAssignments;
                oEmpData.activeAssignmentsCount = aAssignments.length;
                
                const aMonthHeaders = oRadarModel.getProperty("/monthHeaders");
                const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
                
                const aPalette = [
                    "#6366F1", // Modern Indigo
                    "#10B981", // Emerald
                    "#F59E0B", // Amber
                    "#0EA5E9", // Sky Blue
                    "#EC4899", // Rose
                    "#8B5CF6", // Violet
                    "#14B8A6"  // Teal
                ];
                const mProjectColors = {};
                aAssignments.forEach((a, i) => mProjectColors[a.project] = aPalette[i % aPalette.length]);
                
                oEmpData.uniqueProjects = Object.keys(mProjectColors).map(name => ({ name, color: mProjectColors[name] }));
                
                if (typeof SvgGenerator !== "undefined" && SvgGenerator.generateEmployeeChartSvg) {
                    oEmpData.chartSvgHtml = SvgGenerator.generateEmployeeChartSvg(aAssignments, aMonthHeaders, aMonthKeys, mProjectColors);
                }
                
                oRadarModel.setProperty("/selectedEmployee", oEmpData);

                if (!this._pSideSheet) {
                    this._pSideSheet = Fragment.load({
                        id: this.getView().getId(),
                        name: "my.hrms.resourceradar.view.fragments.EmployeeSideSheet",
                        controller: this
                    }).then(oDialog => {
                        this.getView().addDependent(oDialog);
                        return oDialog;
                    });
                }
                this._pSideSheet.then(oDialog => {
                    if (oDialog && oDialog.open) {
                        oDialog.open();
                    }
                });
            }).catch(err => {
                console.error("Ошибка при загрузке данных для сайдшита:", err);
                MessageToast.show("Error loading assignments for " + oEmpData.person);
            });
        },

        onPlanLinkPress: function (oEvent) {
            const oContext = oEvent.getSource().getBindingContext("radarModel");
            if (!oContext) return;
            const oData = oContext.getObject();
            const sFileId = oData.fileId;

            if (sFileId) {
                if (sFileId.startsWith("http://") || sFileId.startsWith("https://")) {
                    sap.m.URLHelper.redirect(sFileId, true);
                } else {
                    sap.m.URLHelper.redirect(`https://docs.google.com/spreadsheets/d/${sFileId}`, true);
                }
            } else {
                MessageToast.show("No spreadsheet link available for " + (oData.planName || oData.project));
            }
        },

        onDraftEmailPress: function (oEvent) {
            const oContext = oEvent.getSource().getBindingContext("radarModel");
            const oData = oContext.getObject();
            const emailBody = `Hi ${oData.pmName},\n\nThe resource plan "${oData.planName}" has a conflict:\n\n${oData.detail}\n\nPlease update the End Date or remove the planned hours to reflect reality.\n\nThanks,\nPMO`;
            sap.m.URLHelper.triggerEmail(oData.pmEmail || "", `Fix required: ${oData.planName}`, emailBody);
        },

        onSyncRadarPress: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oAction = oModel.bindContext("/syncRadar(...)");
            
            oAction.execute().then(() => {
                MessageToast.show("Radar data successfully synchronized!");
                this._loadAllocationsAndBuildData();
            }).catch(err => {
                MessageToast.show("Sync failed: " + err.message);
            });
        },

        onCloseSideSheet: function () {
            if (this._pSideSheet) {
                this._pSideSheet.then(oDialog => oDialog.close());
            }
        },

        _initTimelineDrag: function (e) {
            if (e.button !== 0) return;
            const ele = e.currentTarget;
            let startX = e.clientX;
            let scrollLeft = ele.scrollLeft;
            this._isDraggingTimeline = false;
            ele.style.cursor = "grabbing";

            try { ele.setPointerCapture(e.pointerId); } catch (err) {}

            const onPointerMove = (evt) => {
                const deltaX = evt.clientX - startX;
                if (Math.abs(deltaX) > 4) this._isDraggingTimeline = true;
                ele.scrollLeft = scrollLeft - deltaX;
            };

            const onPointerUp = (evt) => {
                ele.style.cursor = "grab";
                ele.removeEventListener("pointermove", onPointerMove);
                ele.removeEventListener("pointerup", onPointerUp);
                ele.removeEventListener("pointercancel", onPointerUp);
                try { ele.releasePointerCapture(evt.pointerId); } catch (err) {}

                if (!this._isDraggingTimeline) {
                    const actualTarget = document.elementFromPoint(evt.clientX, evt.clientY);
                    if (actualTarget) {
                        const nodeTarget = actualTarget.closest(".timeline-node");
                        if (nodeTarget) {
                            const sDateStr = nodeTarget.getAttribute("data-date");
                            if (sDateStr) this._openTimelinePopover(sDateStr, nodeTarget);
                        }
                    }
                }
            };
            ele.addEventListener("pointermove", onPointerMove);
            ele.addEventListener("pointerup", onPointerUp);
            ele.addEventListener("pointercancel", onPointerUp);
        },

        _openTimelinePopover: function (sDateStr, oDomTarget) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aComingFreeList = oRadarModel.getProperty("/comingFreeList") || [];
            const aPeopleAtDate = aComingFreeList.filter(item => 
                formatter.formatDate(item.endDate) === sDateStr || item.lastBookedMonth === sDateStr
            );
            if (!aPeopleAtDate || aPeopleAtDate.length === 0) return;

            oRadarModel.setProperty("/selectedTimelineDate", sDateStr);
            oRadarModel.setProperty("/selectedTimelinePeople", aPeopleAtDate);

            if (!this._oTimelinePopover) {
                this._oTimelinePopover = new Popover({
                    title: "Ending on {radarModel>/selectedTimelineDate}",
                    placement: PlacementType.Top,
                    contentWidth: "320px",
                    content: [
                        new List({
                            items: {
                                path: "radarModel>/selectedTimelinePeople",
                                template: new StandardListItem({
                                    title: "{radarModel>person}",
                                    description: "Project: {radarModel>project}",
                                    info: "{radarModel>role}",
                                    infoState: "None"
                                })
                            }
                        })
                    ]
                });
                this.getView().addDependent(this._oTimelinePopover);
            }
            this._oTimelinePopover.openBy(oDomTarget);
        }
    });
});