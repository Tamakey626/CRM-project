sap.ui.define(
  [
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/Fragment",
    "sap/m/Popover",
    "sap/m/List",
    "sap/m/StandardListItem",
    "sap/m/PlacementType",
    "my/hrms/resourceradar/model/formatter",
    "my/hrms/resourceradar/utils/SvgGenerator",
  ],
  function (
    Controller,
    Filter,
    FilterOperator,
    JSONModel,
    Fragment,
    Popover,
    List,
    StandardListItem,
    PlacementType,
    formatter,
    SvgGenerator
  ) {
    "use strict";

    return Controller.extend(
      "my.hrms.resourceradar.controller.ResourceMonitoring",
      {
        formatter: formatter,

        // Initializes controller state, sets up the local JSONModel, and starts initial data fetch.
        onInit: function () {
          window._initTimelineDrag = this._initTimelineDrag.bind(this);

          const aDynamicMonths = this._generateSixMonths(new Date());

          const oRadarModel = new JSONModel({
            peopleMatrix: [],
            allPeopleMatrix: [],
            comingFreeList: [],
            allComingFreeList: [],
            timelinePoints: [],
            monthHeaders: aDynamicMonths.map((m) => m.label),
            _monthKeys: aDynamicMonths.map((m) => m.key),
            myPeopleTabTitle: "My people",
            comingFreeTabTitle: "Coming free",
            datesToFixTabTitle: "Dates to fix",
            selectedEmployee: null,
            timelineSvgHtml: "",
            selectedTimelineDate: "",
            selectedTimelinePeople: [],
          });
          this.getView().setModel(oRadarModel, "radarModel");

          this._loadAvailableDepartments();
          this._loadAllocationsAndBuildData();
        },

        // Generates an array of six consecutive month objects starting from the provided date.
        _generateSixMonths: function (oStartDate) {
          const monthNames = [
            "JAN",
            "FEB",
            "MAR",
            "APR",
            "MAY",
            "JUN",
            "JUL",
            "AUG",
            "SEP",
            "OCT",
            "NOV",
            "DEC",
          ];
          let aMonths = [];
          let d = new Date(oStartDate.getFullYear(), oStartDate.getMonth(), 1);

          for (let i = 0; i < 6; i++) {
            let sYear = d.getFullYear().toString().slice(-2);
            let sMonthStr = String(d.getMonth() + 1).padStart(2, "0");
            aMonths.push({
              label: `${monthNames[d.getMonth()]} ${sYear}`,
              key: `${d.getFullYear()}-${sMonthStr}`,
            });
            d.setMonth(d.getMonth() + 1);
          }
          return aMonths;
        },

        // Fetches available departments from the OData service and populates the department filter ComboBox.
        _loadAvailableDepartments: function () {
          const oModel = this.getOwnerComponent().getModel();
          const oDeptCombo = this.byId("deptFilter");

          if (!oDeptCombo) return;

          const oOperation = oModel.bindContext(
            "/getAvailableDepartments(...)"
          );
          oOperation
            .execute()
            .then(() => {
              const aDepts = oOperation.getBoundContext().getValue();
              if (Array.isArray(aDepts)) {
                aDepts.forEach((dept) => {
                  oDeptCombo.addItem(
                    new sap.ui.core.Item({ key: dept, text: dept })
                  );
                });
              }
            })
            .catch((err) => console.error("Error loading departments:", err));
        },

        // Loads raw employee allocations and warnings for the 6-month window from the backend.
        _loadAllocationsAndBuildData: function () {
          const oModel = this.getOwnerComponent().getModel();
          const oRadarModel = this.getView().getModel("radarModel");
          const aMonthKeys = oRadarModel.getProperty("/_monthKeys");

          const sMinMonth = aMonthKeys[0];
          const sMaxMonth = aMonthKeys[5];

          const oListBinding = oModel.bindList(
            "/EmployeeAllocations",
            null,
            null,
            [new Filter("yearMonth", FilterOperator.BT, sMinMonth, sMaxMonth)],
            {
              $expand: "employee,project",
            }
          );

          oListBinding.requestContexts(0, 5000).then((aContexts) => {
            if (!aContexts || aContexts.length === 0) return;
            Promise.all(aContexts.map((c) => c.requestObject())).then(
              (aRawAllocations) => {

                // 👇👇👇 НАЧАЛО КОСТЫЛЯ ДЛЯ ДЕМО 👇👇👇
                aRawAllocations.forEach(alloc => {
                    if (!alloc.employee && alloc.parserRawName) {
                        const nameParts = alloc.parserRawName.split(" ");
                        alloc.employee = {
                            ID: alloc.employee_ID || alloc.parserRawName,
                            firstName: nameParts.length > 1 ? nameParts.slice(1).join(" ") : "",
                            lastName: nameParts[0] || "Unknown",
                            grade: "Specialist",
                            location: "Mocked"
                        };
                    }
                });
                // 👆👆👆 КОНЕЦ КОСТЫЛЯ 👆👆👆

                this._buildMatrixData(aRawAllocations);
                this._buildComingFreeData(aRawAllocations);
              }
            );
          });

          const oWarnBinding = oModel.bindList("/AllocationWarnings");
          oWarnBinding
            .requestContexts()
            .then((aWarnContexts) => {
              const iWarns = aWarnContexts.length;
              this.byId("kpiDatesToFixCount").setValue(iWarns);
              oRadarModel.setProperty(
                "/datesToFixTabTitle",
                `Dates to fix ${iWarns}`
              );
            })
            .catch(() => {});
        },

        // Aggregates raw allocation entries into an employee-centric monthly matrix and updates KPI metrics.
        _buildMatrixData: function (aAllocations) {
          const oRadarModel = this.getView().getModel("radarModel");
          const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
          const aMonthLabels = oRadarModel.getProperty("/monthHeaders");

          const mEmployees = {};

          aAllocations.forEach((alloc) => {
            const emp = alloc.employee || {};
            const empId = emp.ID || "unknown";

            if (!mEmployees[empId]) {
              const fullName =
                `${emp.firstName || ""} ${emp.lastName || ""}`.trim();
              mEmployees[empId] = {
                employeeId: empId,
                name: fullName || "Employee #" + empId,
                role: `${emp.grade || "Specialist"} - ${emp.location || "Any"}`,
                aliases: new Set([fullName]),
                projectsSet: new Set(),
                rawAllocations: [],
                assignments: [],
                monthsData: {},
                soonestEnd: null,
              };
              aMonthKeys.forEach((key, idx) => {
                mEmployees[empId].monthsData[`m_${idx}`] = {
                  fte: 0,
                  hours: 0,
                  projects: [],
                };
              });
            }

            const empRec = mEmployees[empId];
            empRec.rawAllocations.push(alloc);

            if (alloc.parserRawName) empRec.aliases.add(alloc.parserRawName);

            if (alloc.project) {
              empRec.projectsSet.add(alloc.project.ID);
              empRec.assignments.push(alloc);
            }

            const sNormalizedMonth = (alloc.yearMonth || "").slice(0, 7);
            const monthIdx = aMonthKeys.indexOf(sNormalizedMonth);

            if (monthIdx !== -1) {
              const mKey = `m_${monthIdx}`;
              empRec.monthsData[mKey].fte += Number(alloc.fte) || 0;
              empRec.monthsData[mKey].hours += Number(alloc.bookedHours) || 0;
            }

            if (alloc.endDate) {
              if (
                !empRec.soonestEnd ||
                new Date(alloc.endDate) < new Date(empRec.soonestEnd)
              ) {
                empRec.soonestEnd = alloc.endDate;
              }
            }
          });

          const aMatrix = Object.values(mEmployees).map((emp) => {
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
                isOver: isOver,
              };
            });

            emp.projCount = emp.projectsSet.size;

            if (overMonthsList.length === aMonthKeys.length) {
              emp.overMonthsText = "ALL MONTHS";
            } else if (overMonthsList.length > 1) {
              emp.overMonthsText = `${overMonthsList[0]} – ${overMonthsList[overMonthsList.length - 1]}`;
            } else if (overMonthsList.length === 1) {
              emp.overMonthsText = overMonthsList[0];
            } else {
              emp.overMonthsText = "";
            }

            emp.hasOver = overMonthsList.length > 0;
            emp.soonestEndFormatted = this._formatDate(emp.soonestEnd);
            emp.aliasesText = Array.from(emp.aliases).join(" · ");

            return emp;
          });

          oRadarModel.setProperty("/peopleMatrix", aMatrix);
          oRadarModel.setProperty("/allPeopleMatrix", aMatrix);
          oRadarModel.setProperty(
            "/myPeopleTabTitle",
            `My people ${aMatrix.length}`
          );

          this.byId("kpiPeopleCount").setValue(aMatrix.length);
          this.byId("kpiOverFteCount").setValue(
            aMatrix.filter((p) => p.hasOver).length
          );
        },

        // Processes upcoming project end dates, assigns status indicators, and updates the timeline view.
        _buildComingFreeData: function (aAllocations) {
          const today = new Date();
          const aComingFree = [];
          const mKeyMap = {};

          aAllocations.forEach((alloc) => {
            if (!alloc.endDate) return;
            const emp = alloc.employee || {};
            const proj = alloc.project || {};
            const key = `${emp.ID}_${proj.ID}`;

            if (!mKeyMap[key] || alloc.yearMonth > mKeyMap[key].yearMonth) {
              mKeyMap[key] = alloc;
            }
          });

          Object.values(mKeyMap).forEach((alloc) => {
            const endDate = new Date(alloc.endDate);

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
              personName:
                `${alloc.employee.firstName || ""} ${alloc.employee.lastName || ""}`.trim(),
              personRole: alloc.employee.grade || "Specialist",
              projectName: alloc.project ? alloc.project.name : "",
              pmName: alloc.project ? alloc.project.ownerEmail : "",
              untilDate: endDate,
              untilFormatted: this._formatDate(alloc.endDate),
              howWeKnow: howWeKnow,
              howWeKnowState: howWeKnowState,
              lastMonth: alloc.yearMonth,
            });
          });

          aComingFree.sort((a, b) => a.untilDate - b.untilDate);

          const oRadarModel = this.getView().getModel("radarModel");
          const sTimelineSvg = SvgGenerator.generateTimelineSvg(aComingFree);

          oRadarModel.setProperty("/comingFreeList", aComingFree);
          oRadarModel.setProperty("/allComingFreeList", aComingFree);
          oRadarModel.setProperty("/timelineSvgHtml", sTimelineSvg);
          oRadarModel.setProperty(
            "/comingFreeTabTitle",
            `Coming free ${aComingFree.length}`
          );
          this.byId("kpiComingFreeCount").setValue(aComingFree.length);
        },

        // Manages pointer events for horizontal dragging and node selection on the timeline component.
        _initTimelineDrag: function (e) {
          if (e.button !== 0) return;

          const ele = e.currentTarget;
          let startX = e.clientX;
          let scrollLeft = ele.scrollLeft;
          this._isDraggingTimeline = false;

          ele.style.cursor = "grabbing";

          try {
            ele.setPointerCapture(e.pointerId);
          } catch (err) { console.warn("Pointer capture failed:", err); };

          const onPointerMove = (evt) => {
            const deltaX = evt.clientX - startX;
            if (Math.abs(deltaX) > 4) {
              this._isDraggingTimeline = true;
            }
            ele.scrollLeft = scrollLeft - deltaX;
          };

          const onPointerUp = (evt) => {
            ele.style.cursor = "grab";
            ele.removeEventListener("pointermove", onPointerMove);
            ele.removeEventListener("pointerup", onPointerUp);
            ele.removeEventListener("pointercancel", onPointerUp);
            try {
              ele.releasePointerCapture(evt.pointerId);
            } catch (err) { console.warn("Pointer capture failed:", err); }

            if (!this._isDraggingTimeline) {
              const actualTarget = document.elementFromPoint(
                evt.clientX,
                evt.clientY
              );
              if (actualTarget) {
                const nodeTarget = actualTarget.closest(".timeline-node");
                if (nodeTarget) {
                  const sDateStr = nodeTarget.getAttribute("data-date");
                  if (sDateStr) {
                    this._openTimelinePopover(sDateStr, nodeTarget);
                  }
                }
              }
            }
          };

          ele.addEventListener("pointermove", onPointerMove);
          ele.addEventListener("pointerup", onPointerUp);
          ele.addEventListener("pointercancel", onPointerUp);
        },

        // Opens a popover detailing employees whose assignments end on the selected timeline date.
        _openTimelinePopover: function (sDateStr, oDomTarget) {
          const oRadarModel = this.getView().getModel("radarModel");
          const aComingFreeList =
            oRadarModel.getProperty("/comingFreeList") || [];

          const aPeopleAtDate = aComingFreeList.filter(
            (item) =>
              item.untilFormatted === sDateStr || item.lastMonth === sDateStr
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
                      title: "{radarModel>personName}",
                      description: "Project: {radarModel>projectName}",
                      info: "{radarModel>personRole}",
                      infoState: "None",
                    }),
                  },
                }),
              ],
            });
            this.getView().addDependent(this._oTimelinePopover);
          }

          this._oTimelinePopover.openBy(oDomTarget);
        },

        // Closes the active employee details side sheet dialog.
        onCloseSideSheet: function () {
          if (this._pSideSheet) {
            this._pSideSheet.then(function (oDialog) {
              oDialog.close();
            });
          }
        },

        // Formats a raw date value into a formatted string (e.g., "10 Oct 2026").
        _formatDate: function (sDate) {
          if (!sDate) return "";
          const d = new Date(sDate);
          const monthNames = [
            "Jan",
            "Feb",
            "Mar",
            "Apr",
            "May",
            "Jun",
            "Jul",
            "Aug",
            "Sep",
            "Oct",
            "Nov",
            "Dec",
          ];
          return `${d.getDate()} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
        },

        // Handles table row selection, aggregates unique project assignments, and opens the detail side sheet.
        onEmployeeSelect: function (oEvent) {
          const oItem = oEvent.getParameter("listItem");
          const oContext = oItem.getBindingContext("radarModel");

          const oEmpData = Object.assign({}, oContext.getObject());
          const oRadarModel = this.getView().getModel("radarModel");
          const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
          const aMonthHeaders = oRadarModel.getProperty("/monthHeaders");

          const aPalette = [
            "#5c8a8a",
            "#7ea4a4",
            "#b08535",
            "#4a7c59",
            "#8d5b4c",
          ];
          const mProjectColors = {};
          let iColorIdx = 0;

          const mGroupedProjects = {};
          (oEmpData.rawAllocations || oEmpData.assignments || []).forEach(
            (alloc) => {
              const projId =
                alloc.project && alloc.project.ID
                  ? alloc.project.ID
                  : "unknown";
              const projName =
                alloc.project && alloc.project.name
                  ? alloc.project.name
                  : "Project";

              if (!mProjectColors[projName]) {
                mProjectColors[projName] =
                  aPalette[iColorIdx % aPalette.length];
                iColorIdx++;
              }

              if (!mGroupedProjects[projId]) {
                mGroupedProjects[projId] = {
                  project: alloc.project,
                  endDate: alloc.endDate || null,
                  hasNoEndDate: !!alloc.hasNoEndDate,
                  lastMonth: alloc.yearMonth,
                  bookedHours: 0,
                };
              }

              mGroupedProjects[projId].bookedHours += Number(
                alloc.bookedHours || 0
              );

              if (
                alloc.yearMonth &&
                alloc.yearMonth > mGroupedProjects[projId].lastMonth
              ) {
                mGroupedProjects[projId].lastMonth = alloc.yearMonth;
              }

              if (
                alloc.endDate &&
                (!mGroupedProjects[projId].endDate ||
                  alloc.endDate > mGroupedProjects[projId].endDate)
              ) {
                mGroupedProjects[projId].endDate = alloc.endDate;
              }
            }
          );

          const aUniqueAssignments = Object.values(mGroupedProjects);

          oEmpData.assignments = aUniqueAssignments;
          oEmpData.activeAssignmentsCount = aUniqueAssignments.filter(
            (a) => a.bookedHours > 0
          ).length;
          oEmpData.uniqueProjects = aUniqueAssignments.map((a) => ({
            name: a.project ? a.project.name : "Project",
            color:
              mProjectColors[a.project ? a.project.name : "Project"] ||
              "#5c8a8a",
          }));

          oEmpData.chartSvgHtml = SvgGenerator.generateEmployeeChartSvg(
            oEmpData,
            aMonthHeaders,
            aMonthKeys,
            mProjectColors
          );

          this.getView()
            .getModel("radarModel")
            .setProperty("/selectedEmployee", oEmpData);

          if (!this._pSideSheet) {
            this._pSideSheet = Fragment.load({
              id: this.getView().getId(),
              name: "my.hrms.resourceradar.view.fragments.EmployeeSideSheet",
              controller: this,
            }).then(
              function (oDialog) {
                this.getView().addDependent(oDialog);
                return oDialog;
              }.bind(this)
            );
          }

          this._pSideSheet.then(function (oDialog) {
            oDialog.open();
          });
        },
      }
    );
  }
);