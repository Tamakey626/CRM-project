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

        // Initialize component, setup default models and attach events
        onInit: function () {
            window._initTimelineDrag = this._initTimelineDrag.bind(this);
            const aDynamicMonths = this._generateSixMonths(new Date());

            const oRadarModel = new JSONModel({
                peopleMatrix: [],
                allPeopleMatrix: [],
                comingFreeList: [],
                datesToFixList: [],
                whatMovedList: [],
                finishedList: [],
                allPlansList: [],
                allPlansTabTitle: "All plans",
                pmChaseCount: 0,
                noAddressCount: 0,
                notPmCount: 0,
                draftDeadline: "",
                finishedTabTitle: "Finished or stale",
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
            
            this._syncAndLoadData();
        },

        // Handle navigation to different tabs via KPI cards
        onKpiPress: function (oEvent) {
            const sTargetTab = oEvent.getSource().data("targetTab");
            const oTabBar = this.byId("radarTabBar");
            if (oTabBar && sTargetTab) {
                oTabBar.setSelectedKey(sTargetTab);
            }
        },

        // Default factory for standard table group headers
        getGroupHeader: function (oGroup) {
            return new sap.m.GroupHeaderListItem({
                title: oGroup.key,
                upperCase: true
            });
        },

        // Custom factory for 'Dates to Fix' tab group headers
        getDatesToFixGroupHeader: function (oGroup) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aList = oRadarModel.getProperty("/datesToFixList") || [];
            const oItem = aList.find(i => i.group === oGroup.key);
            const sDesc = oItem ? oItem.groupDesc : "";

            const oHBox = new sap.m.HBox({
                alignItems: "Baseline",
                items: [
                    new sap.m.Label({ text: oGroup.key, design: "Bold" }).addStyleClass("sapUiTinyMarginEnd groupHeaderTitle"),
                    new sap.m.Text({ text: sDesc }).addStyleClass("groupHeaderDesc")
                ]
            }).addStyleClass("sapUiSmallMargin");

            return new sap.m.CustomListItem({ content: [oHBox] }).addStyleClass("datesToFixGroupHeader");
        },

        // Custom factory for 'All Plans' tab group headers with embedded action buttons
        getAllPlansGroupHeader: function (oGroup) {
            const sKey = oGroup.key ? String(oGroup.key) : "";
            const aList = this.getView().getModel("radarModel").getProperty("/allPlansList") || [];
            const aGroupItems = aList.filter(i => i.groupKey === sKey);
            const iFindings = aGroupItems.length;
            const iPlans = new Set(aGroupItems.map(i => i.planName)).size;

            const parts = sKey.split('|');
            const type = parts[0] || ""; 
            const canonical = parts[1] || "";
            const raw = parts[2] || "";

            let oToolbar;
            
            if (type === '1_VALID') {
                oToolbar = new sap.m.Toolbar({
                    design: "Transparent", // Убираем фон тулбара, чтобы использовать фон строки
                    content: [
                        new sap.m.Text({ text: canonical.toUpperCase() }).addStyleClass("groupHeaderTitle sapUiTinyMarginEnd"),
                        new sap.m.Text({ text: `${iFindings} finding(s) across ${iPlans} plan(s) · written as ${raw}`, wrapping: false }).addStyleClass("sapThemeHintText"),
                        new sap.m.ToolbarSpacer(),
                        new sap.m.Button({
                            text: "Draft a message",
                            press: this.onDraftAllPlansEmailPress.bind(this)
                        }).data("groupKey", sKey)
                    ]
                });
            } else if (type === '2_NOADDR') {
                oToolbar = new sap.m.Toolbar({
                    design: "Transparent",
                    content: [
                        new sap.m.Text({ text: "UNREACHABLE PM: " + canonical.toUpperCase() }).addStyleClass("groupHeaderTitle sapUiTinyMarginEnd"),
                        new sap.m.Text({ text: `${iFindings} finding(s) across ${iPlans} plan(s)`, wrapping: false }).addStyleClass("sapThemeHintText"),
                        new sap.m.ToolbarSpacer(),
                        new sap.m.Text({ text: "no address in PmRegistry", wrapping: false }).addStyleClass("sapThemeHintText")
                    ]
                });
            } else {
                oToolbar = new sap.m.Toolbar({
                    design: "Transparent",
                    content: [
                        new sap.m.Text({ text: "NOT A PM'S TO FIX" }).addStyleClass("groupHeaderTitle sapUiTinyMarginEnd"),
                        new sap.m.Text({ text: `${iFindings} row(s) - a registry edit, a template migration, or reported deliberately.`, wrapping: false }).addStyleClass("sapThemeHintText")
                    ]
                });
            }

            return new sap.m.CustomListItem({
                content: [oToolbar]
            }).addStyleClass("datesToFixGroupHeader");
        },

        // Generate dynamic column headers for the upcoming six months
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

        // Filter the main people matrix based on search query and department dropdown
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

        // Автоматическая синхронизация с Google Sheets при старте с фолбэком на локальную БД
        _syncAndLoadData: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oAction = oModel.bindContext("/syncRadar(...)");

            oAction.execute().then(() => {
                this._loadAllocationsAndBuildData();
            }).catch(err => {
                console.warn("Auto-sync failed on init, loading cached data from DB:", err);
                // Фолбэк: если доступ к Google Sheets временно недоступен, читаем существующие данные из БД
                this._loadAllocationsAndBuildData();
            });
        },

        // Orchestrate batch OData requests to construct the dashboard data models
        _loadAllocationsAndBuildData: function () {
            const oModel = this.getOwnerComponent().getModel();
            const oRadarModel = this.getView().getModel("radarModel");

            const oPeopleBinding = oModel.bindList("/RadarPeople", null, null, null, { $expand: "months" });
            oPeopleBinding.requestContexts(0, 5000).then((aContexts) => {
                if (!aContexts || aContexts.length === 0) return;
                const aPeople = aContexts.map((c) => c.getObject());
                this._formatPeopleForTable(aPeople);
            }).catch(err => console.error("Error loading RadarPeople:", err));

            const oAssignmentsBinding = oModel.bindList("/RadarAssignments", null, null, null, { $expand: "months" });
            oAssignmentsBinding.requestContexts(0, 1000).then((aContexts) => {
                const aAssignments = aContexts.map(c => c.getObject());
                const aAllPeople = oRadarModel.getProperty("/allPeopleMatrix") || [];

                try {
                    const dNow = new Date(); 
                    const dStart30 = new Date(dNow.getTime() - 30 * 24 * 60 * 60 * 1000); 
                    const dEnd60 = new Date(dNow.getTime() + 60 * 24 * 60 * 60 * 1000);   

                    const aComingFreeRaw = aAssignments.filter(a => {
                        if (!a || !a.endDate) return false;
                        const dEnd = new Date(a.endDate);
                        if (isNaN(dEnd.getTime())) return false;
                        const isRightSource = (a.untilSource === 'declared' || a.untilSource === 'declared-stale' || a.untilSource === 'estimated-from-load');
                        const isWithin60Days = dEnd >= dStart30 && dEnd <= dEnd60;
                        return isRightSource && isWithin60Days;
                    });

                    const aComingFreeFormatted = aComingFreeRaw.map(item => {
                        const sPersonName = item.person || "";
                        const oPerson = aAllPeople.find(p => p.person && p.person.toLowerCase() === sPersonName.toLowerCase());
                        const sRole = item.role || (oPerson ? oPerson.role : "");
                        const sLevel = item.level || (oPerson ? oPerson.level : "");
                        
                        let iHoursLeft = item.plannedHoursAhead;
                        if (iHoursLeft === undefined || iHoursLeft === null) {
                            iHoursLeft = item.hoursLeft || 0;
                            if (iHoursLeft === 0 && Array.isArray(item.months)) {
                                iHoursLeft = item.months.reduce((sum, m) => sum + (Number(m.workedPlanH) || 0), 0);
                            }
                        }

                        return {
                            person: item.person,
                            roleLevelText: (sRole + " " + sLevel).trim(),
                            project: item.project,
                            pm: item.pm,
                            endDate: item.endDate,
                            endDateFormatted: formatter.formatDate(item.endDate),
                            untilSourceText: item.untilSource === 'declared-stale' ? "PM DATE IS STALE" : (item.untilSource === 'estimated-from-load' ? "ESTIMATED FROM LOAD" : "PM SET IT"),
                            untilSourceState: item.untilSource === 'declared' ? "Success" : "Warning",
                            lastBookedMonthFormatted: formatter.formatLastBookedMonth(item.lastBookedMonth),
                            plannedHoursText: `${Math.round(iHoursLeft)}h`,
                            isStale: (item.untilSource === 'declared-stale') || (item.state === 'END_DATE_PAST'),
                            rowClass: ((item.untilSource === 'declared-stale') || (item.state === 'END_DATE_PAST')) ? "comingFreeRowStale" : "",
                            fileId: item.fileId,
                            planName: item.planName
                        };
                    });

                    aComingFreeFormatted.sort((a, b) => {
                        if (!a.endDate) return 1;
                        if (!b.endDate) return -1;
                        return new Date(a.endDate) - new Date(b.endDate);
                    });

                    this.byId("kpiComingFreeCount").setValue(aComingFreeFormatted.length);
                    oRadarModel.setProperty("/comingFreeTabTitle", `Coming free ${aComingFreeFormatted.length}`);
                    oRadarModel.setProperty("/comingFreeList", aComingFreeFormatted);

                    if (typeof SvgGenerator !== "undefined") {
                        oRadarModel.setProperty("/timelineSvgHtml", SvgGenerator.generateTimelineSvg(aComingFreeFormatted));
                    }
                } catch (e) {
                    console.error("Error in Coming Free:", e);
                }

                try {
                    const aDatesToFixRaw = aAssignments.filter(a => 
                        a && (a.state === 'LOAD_AFTER_END' || a.state === 'END_DATE_PAST' || a.state === 'LOAD_STOPS_EARLY')
                    );

                    const aDatesToFixFormatted = aDatesToFixRaw.map(item => {
                        const sPersonName = item.person || "";
                        const oPerson = aAllPeople.find(p => p.person && p.person.toLowerCase() === sPersonName.toLowerCase());
                        const sRole = item.role || (oPerson ? oPerson.role : "");
                        const sLevel = item.level || (oPerson ? oPerson.level : "");

                        let sGroup = item.state === 'LOAD_STOPS_EARLY' ? "BOOKED HOURS STOP BEFORE THE PLANNED END" : "THE DATE IS CONTRADICTED BY THE HOURS";
                        let sGroupDesc = item.state === 'LOAD_STOPS_EARLY' ? "The date may well be right - those months may just not be planned yet." : "Hours are booked past the date on the plan, so Until follows the hours instead.";
                        
                        return {
                            person: item.person,
                            roleLevelText: (sRole + " " + sLevel).trim(),
                            project: item.project,
                            pm: item.pm,
                            dateOnPlanFormatted: formatter.formatDate(item.pmEndDate || item.endDate),
                            bookedThroughFormatted: formatter.formatLastBookedMonth(item.lastBookedMonth),
                            whatItSays: item.says,
                            planName: item.planName || ("Project " + item.project + " - Resource Plan"),
                            fileId: item.fileId,
                            pmEmail: item.rmEmail,
                            group: sGroup,
                            groupDesc: sGroupDesc,
                            groupOrder: item.state === 'LOAD_STOPS_EARLY' ? 2 : 1,
                            rowClass: "datesToFixRow"
                        };
                    });

                    aDatesToFixFormatted.sort((a, b) => {
                        if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
                        return (a.person || "").localeCompare(b.person || "");
                    });

                    this.byId("kpiDatesToFixCount").setValue(aDatesToFixFormatted.length);
                    oRadarModel.setProperty("/datesToFixTabTitle", `Dates to fix ${aDatesToFixFormatted.length}`);
                    oRadarModel.setProperty("/datesToFixList", aDatesToFixFormatted);

                    const oDatesTable = this.byId("datesToFixTable");
                    if (oDatesTable && !oDatesTable.getGroupHeaderFactory()) {
                        oDatesTable.setGroupHeaderFactory(this.getDatesToFixGroupHeader.bind(this));
                    }
                } catch (e) {
                    console.error("Error in Dates to Fix:", e);
                }

                try {
                    const dCurrent = new Date();
                    const sCurrentMonthStr = `${dCurrent.getFullYear()}-${String(dCurrent.getMonth() + 1).padStart(2, "0")}`;

                    const aFinishedRaw = aAssignments.filter(a => {
                        if (!a || !a.lastBookedMonth) return false;
                        const sLastMonth = String(a.lastBookedMonth).substring(0, 7); 
                        return sLastMonth < sCurrentMonthStr;
                    });

                    const aFinishedFormatted = aFinishedRaw.map(item => {
                        const sPersonName = item.person || "";
                        const oPerson = aAllPeople.find(p => p.person && p.person.toLowerCase() === sPersonName.toLowerCase());
                        const sRole = item.role || (oPerson ? oPerson.role : "");
                        const sLevel = item.level || (oPerson ? oPerson.level : "");
                        
                        return {
                            person: item.person,
                            roleLevelText: (sRole + " " + sLevel).trim(),
                            project: item.project,
                            pm: item.pm,
                            dateOnPlanFormatted: formatter.formatDate(item.endDate || item.pmEndDate),
                            bookedThroughFormatted: formatter.formatLastBookedMonth(item.lastBookedMonth),
                            rawLastBooked: item.lastBookedMonth, 
                            planName: item.planName || ("Project " + item.project + " - Resource Plan"),
                            fileId: item.fileId
                        };
                    });

                    aFinishedFormatted.sort((a, b) => {
                        const dateA = a.rawLastBooked || "1900-01";
                        const dateB = b.rawLastBooked || "1900-01";
                        return dateB.localeCompare(dateA);
                    });

                    oRadarModel.setProperty("/finishedTabTitle", `Finished or stale ${aFinishedFormatted.length}`);
                    oRadarModel.setProperty("/finishedList", aFinishedFormatted);
                } catch (e) {
                    console.error("Error in Finished or Stale:", e);
                }

            }).catch(err => {
                console.error("Critical error loading RadarAssignments:", err);
            });

            const oChangesBinding = oModel.bindList("/RadarChanges");
            oChangesBinding.requestContexts(0, 1000).then((aContexts) => {
                const aChanges = aContexts.map(c => c.getObject());
                this._processChangesData(aChanges);
            }).catch(err => console.error("Error loading RadarChanges:", err));

            const oFindingsBinding = oModel.bindList("/RadarFindings");
            oFindingsBinding.requestContexts(0, 1000).then((aContexts) => {
                const aFindings = aContexts.map(c => c.getObject());
                
                let pmChaseCount = 0;
                let noAddressCount = 0;
                let notPmCount = 0;
                const uniqueValidPMs = new Set();
                const uniqueInvalidPMs = new Set();

                const aAllPlansFormatted = aFindings.map(f => {
                    const typeFormatted = (f.type || "").replace(/_/g, ' ').toLowerCase();
                    let groupKey = "";
                    
                    if (f.fixOwner === "PM") {
                        if (f.pmEmail) {
                            groupKey = `1_VALID|${f.pmCanonical || f.pm || 'Unknown'}|${f.pm || 'Unknown'}|${f.pmEmail}`;
                            uniqueValidPMs.add(f.pmCanonical || f.pm);
                        } else {
                            groupKey = `2_NOADDR|${f.pmCanonical || f.pm || 'Unknown'}|${f.pm || 'Unknown'}|`;
                            uniqueInvalidPMs.add(f.pmCanonical || f.pm);
                        }
                    } else {
                        groupKey = `3_NOTPM|NOT A PM'S TO FIX||`;
                        notPmCount++;
                    }

                    return {
                        ...f,
                        typeFormatted: typeFormatted,
                        groupKey: groupKey,
                        pmCanonical: f.pmCanonical || f.pm,
                        pmEmail: f.pmEmail
                    };
                });

                pmChaseCount = uniqueValidPMs.size;
                noAddressCount = uniqueInvalidPMs.size;

                aAllPlansFormatted.sort((a, b) => a.groupKey.localeCompare(b.groupKey));

                oRadarModel.setProperty("/pmChaseCount", pmChaseCount);
                oRadarModel.setProperty("/noAddressCount", noAddressCount);
                oRadarModel.setProperty("/notPmCount", notPmCount);
                oRadarModel.setProperty("/draftDeadline", this._getWorkingDaysOut(3));
                oRadarModel.setProperty("/allPlansTabTitle", `All plans ${aAllPlansFormatted.length}`);
                oRadarModel.setProperty("/allPlansList", aAllPlansFormatted);
            }).catch(err => console.error("Error loading RadarFindings:", err));
        },

        // Process and categorize historical timeline changes 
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

        // Combine people matrix data, calculate FTE limits, and enrich cross-tab objects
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
                
                emp.roleLevelText = ((emp.role || "") + " " + (emp.level || "")).trim();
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

            const enrichListWithRoles = (listPath) => {
                const aList = oRadarModel.getProperty(listPath) || [];
                if (aList.length > 0) {
                    aList.forEach(item => {
                        const oPerson = aMatrix.find(p => p.person && p.person.toLowerCase() === String(item.person || '').toLowerCase());
                        if (oPerson && (!item.roleLevelText || item.roleLevelText.trim() === "")) {
                            item.roleLevelText = oPerson.roleLevelText;
                        }
                    });
                    oRadarModel.setProperty(listPath, aList);
                }
            };

            enrichListWithRoles("/whatMovedList");
            enrichListWithRoles("/comingFreeList");
            enrichListWithRoles("/datesToFixList");
            enrichListWithRoles("/finishedList");
        },

        // Trigger user-detail popover creation based on matrix row selection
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

        // Build and display employee timeline fragment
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
                
                const aPalette = ["#6366F1", "#10B981", "#F59E0B", "#0EA5E9", "#EC4899", "#8B5CF6", "#14B8A6"];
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

        // Trigger external browser redirection to Google Sheets plan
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

        // Trigger native client email client for individual PM fixes
        onDraftEmailPress: function (oEvent) {
            const oContext = oEvent.getSource().getBindingContext("radarModel");
            const oData = oContext.getObject();
            const sEmail = oData.pmEmail || "";
            const sSubject = `Action required: ${oData.planName}`;
            const sBody = `Hi ${oData.pm},\n\nThe resource plan "${oData.planName}" has a conflict:\n\n${oData.whatItSays}\n\nPlease update the End Date or remove the planned hours to reflect reality.\n\nThanks,\nPMO`;
            sap.m.URLHelper.triggerEmail(sEmail, sSubject, sBody);
        },

        // Generate combined PMO email grouping multiple plan errors
        onDraftAllPlansEmailPress: function (oEvent) {
            const sGroupKey = oEvent.getSource().data("groupKey");
            const oRadarModel = this.getView().getModel("radarModel");
            const aList = oRadarModel.getProperty("/allPlansList") || [];
            const aItems = aList.filter(i => i.groupKey === sGroupKey);
            
            if (aItems.length === 0) return;

            const sPmName = aItems[0].pmCanonical;
            const sEmail = aItems[0].pmEmail;
            const sDeadline = oRadarModel.getProperty("/draftDeadline");

            let sBody = `Hi ${sPmName},\n\nWe need your help to fix some data issues in your resource plans by ${sDeadline}. This ensures our staffing availability calculations remain accurate.\n\n`;

            const mPlans = {};
            aItems.forEach(i => {
                if (!mPlans[i.planName]) mPlans[i.planName] = [];
                mPlans[i.planName].push(`- ${i.typeFormatted}: ${i.detail}`);
            });

            for (const [plan, issues] of Object.entries(mPlans)) {
                sBody += `Plan: ${plan}\n${issues.join("\n")}\n\n`;
            }

            sBody += `Thanks,\nPMO`;
            sap.m.URLHelper.triggerEmail(sEmail, `Action required: Resource Plan Data Fixes`, sBody);
        },

        // Calculate a safe deadline offset excluding weekends
        _getWorkingDaysOut: function(daysToAdd) {
            let d = new Date(); 
            let added = 0;
            while (added < daysToAdd) {
                d.setDate(d.getDate() + 1);
                if (d.getDay() !== 0 && d.getDay() !== 6) { 
                    added++;
                }
            }
            const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${d.getDate()} ${mNames[d.getMonth()]} ${d.getFullYear()}`;
        },

        // Request full manual PMO source sheet synchronization via action binding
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

        // Cleanup dialog reference bounds when hiding side sheet
        onCloseSideSheet: function () {
            if (this._pSideSheet) {
                this._pSideSheet.then(oDialog => oDialog.close());
            }
        },

        // Attach dragging listener capabilities to interactive timeline component
        _initTimelineDrag: function (e) {
            if (e.button !== 0) return;
            const ele = e.currentTarget;
            let startX = e.clientX;
            let scrollLeft = ele.scrollLeft;
            this._isDraggingTimeline = false;
            ele.style.cursor = "grabbing";

            try { ele.setPointerCapture(e.pointerId); } catch {}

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
                try { ele.releasePointerCapture(evt.pointerId); } catch {}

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

        // Display floating popover for date node selection
        _openTimelinePopover: function (sDateStr, oDomTarget) {
            const oRadarModel = this.getView().getModel("radarModel");
            const aComingFreeList = oRadarModel.getProperty("/comingFreeList") || [];
            
            const aPeopleAtDate = aComingFreeList.filter(item => {
                if (!item.endDate) return false;
                const d = new Date(item.endDate);
                const isoDate = !isNaN(d.getTime()) ? d.toISOString().split('T')[0] : "";
                return isoDate === sDateStr || formatter.formatDate(item.endDate) === sDateStr;
            });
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