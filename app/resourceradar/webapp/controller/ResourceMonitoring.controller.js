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
  ) {
    "use strict";

    return Controller.extend(
      "my.hrms.resourceradar.controller.ResourceMonitoring",
      {
        formatter: formatter,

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

        _loadAvailableDepartments: function () {
          const oModel = this.getOwnerComponent().getModel();
          const oDeptCombo = this.byId("deptFilter");

          if (!oDeptCombo) return;

          const oOperation = oModel.bindContext(
            "/getAvailableDepartments(...)",
          );
          oOperation
            .execute()
            .then(() => {
              const aDepts = oOperation.getBoundContext().getValue();
              if (Array.isArray(aDepts)) {
                aDepts.forEach((dept) => {
                  oDeptCombo.addItem(
                    new sap.ui.core.Item({ key: dept, text: dept }),
                  );
                });
              }
            })
            .catch((err) => console.error("Error loading departments:", err));
        },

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
            },
          );

          oListBinding.requestContexts(0, 5000).then((aContexts) => {
            if (!aContexts || aContexts.length === 0) return;
            Promise.all(aContexts.map((c) => c.requestObject())).then(
              (aRawAllocations) => {
                this._buildMatrixData(aRawAllocations);
                this._buildComingFreeData(aRawAllocations);
              },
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
                `Dates to fix ${iWarns}`,
              );
            })
            .catch(() => {});
        },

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

            // УМНОЕ И АККУРАТНОЕ ФОРМАТИРОВАНИЕ OVER 1.0 IN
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
            `My people ${aMatrix.length}`,
          );

          this.byId("kpiPeopleCount").setValue(aMatrix.length);
          this.byId("kpiOverFteCount").setValue(
            aMatrix.filter((p) => p.hasOver).length,
          );
        },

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
          const sTimelineSvg = this._generateTimelineSvg(aComingFree);

          oRadarModel.setProperty("/comingFreeList", aComingFree);
          oRadarModel.setProperty("/allComingFreeList", aComingFree);
          oRadarModel.setProperty("/timelineSvgHtml", sTimelineSvg);
          oRadarModel.setProperty(
            "/comingFreeTabTitle",
            `Coming free ${aComingFree.length}`,
          );
          this.byId("kpiComingFreeCount").setValue(aComingFree.length);
        },

        _generateEmployeeChartSvg: function (
          oEmpData,
          aMonthHeaders,
          aMonthKeys,
          mProjectColors,
        ) {
          const SVG_WIDTH = 480;
          const SVG_HEIGHT = 195;
          const BASE_Y = 125;
          const NORM_HEIGHT = 70; // 1.0 FTE = 70px
          const NORM_Y = BASE_Y - NORM_HEIGHT; // 55px (высота линии 1.0 FTE)

          const aRawAllocs = oEmpData.rawAllocations || [];

          // 1. Подготовка помесячных данных
          const aMonthsBreakdown = aMonthKeys.map((sKey, idx) => {
            const mProjFte = {};
            let totalFte = 0;
            let totalHours = 0;

            aRawAllocs.forEach((alloc) => {
              if (alloc.yearMonth === sKey) {
                const projName =
                  alloc.project && alloc.project.name
                    ? alloc.project.name
                    : "Project";
                const fte = Number(alloc.fte) || 0;
                const hrs = Number(alloc.bookedHours) || 0;
                mProjFte[projName] = (mProjFte[projName] || 0) + fte;
                totalFte += fte;
                totalHours += hrs;
              }
            });

            return {
              header: aMonthHeaders[idx],
              totalFte: totalFte,
              totalHours: totalHours,
              projFte: mProjFte,
            };
          });

          let barsContent = "";
          let labelsContent = "";

          const colWidth = 55;
          const spacing = (SVG_WIDTH - 10 - 6 * colWidth) / 5;

          // 2. Отрисовка столбцов гистограммы
          aMonthsBreakdown.forEach((m, i) => {
            const cx = 5 + i * (colWidth + spacing);
            const xCenter = cx + colWidth / 2;

            let currentY = BASE_Y;
            Object.keys(m.projFte).forEach((projName) => {
              const fte = m.projFte[projName];
              if (fte <= 0) return;
              const barH = fte * NORM_HEIGHT;
              currentY -= barH;
              const color = mProjectColors[projName] || "#5c8a8a";

              barsContent += `
                <rect x="${cx}" y="${currentY}" width="${colWidth}" height="${barH}" fill="${color}" rx="2" ry="2" />
            `;
            });

            // Текстовые метки под столбцами
            const fteVal =
              m.totalFte > 0 ? parseFloat(m.totalFte.toFixed(1)) : "0";
            const fteColor = m.totalFte > 1.0 ? "#d9381e" : "#555";
            const fteWeight = m.totalFte > 1.0 ? "bold" : "normal";
            const hrsText =
              m.totalHours > 0 ? `${Math.round(m.totalHours)}h` : "0h";

            labelsContent += `
            <text x="${xCenter}" y="${BASE_Y + 16}" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="bold" fill="#666">${m.header}</text>
            <text x="${xCenter}" y="${BASE_Y + 31}" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="${fteWeight}" fill="${fteColor}">${fteVal}</text>
            <text x="${xCenter}" y="${BASE_Y + 45}" text-anchor="middle" font-family="sans-serif" font-size="10px" fill="#888">${hrsText}</text>
        `;
          });

          // 3. Пунктирная линия нормы (рисуется ПОСЛЕ столбцов, чтобы находиться ПОВЕРХ них)
          const dashedLineContent = `
        <line x1="5" y1="${NORM_Y}" x2="${SVG_WIDTH - 5}" y2="${NORM_Y}" stroke="#ffffff" stroke-width="2" stroke-dasharray="4,3" style="filter: drop-shadow(0px 1px 1px rgba(0,0,0,0.3));" />
    `;

          const svgContent = barsContent + dashedLineContent + labelsContent;

          return `
        <div style="width:100%; overflow:hidden;">
            <svg viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" width="100%" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="background:transparent;">
                ${svgContent}
            </svg>
        </div>
    `;
        },

        _generateTimelineSvg: function (aComingFreeList) {
          const NOW = new Date();
          // Окно: от 30 дней назад до 60 дней вперед
          const START_DATE = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
          const END_DATE = new Date(NOW.getTime() + 60 * 24 * 60 * 60 * 1000);
          const TOTAL_MS = END_DATE.getTime() - START_DATE.getTime();

          const SVG_WIDTH = 1200;
          const SVG_HEIGHT = 170;
          const Y_AXIS = 95;

          const PADDING_LEFT = 100;
          const PADDING_RIGHT = 120;
          const USABLE_WIDTH = SVG_WIDTH - PADDING_LEFT - PADDING_RIGHT;

          const todayPct =
            ((NOW.getTime() - START_DATE.getTime()) / TOTAL_MS) * 100;
          const todayX = PADDING_LEFT + (todayPct * USABLE_WIDTH) / 100;

          const mGroups = {};
          (aComingFreeList || []).forEach((item) => {
            if (!item.untilDate) return;
            const dObj = new Date(item.untilDate);
            if (isNaN(dObj.getTime())) return;

            // Отфильтровываем записи вне временного окна (-30d ... +60d)
            if (dObj < START_DATE || dObj > END_DATE) return;

            const dStr = item.untilFormatted || item.lastMonth;
            if (!mGroups[dStr]) {
              mGroups[dStr] = {
                date: dObj,
                dateStr: dStr,
                items: [],
              };
            }
            mGroups[dStr].items.push(item);
          });

          let nodeElementsHtml = "";
          let isTop = true;

          Object.values(mGroups).forEach((group) => {
            const timeDiff = group.date.getTime() - START_DATE.getTime();
            const pct = Math.max(0, Math.min(100, (timeDiff / TOTAL_MS) * 100));
            const cx = PADDING_LEFT + (pct * USABLE_WIDTH) / 100;

            const isPast = group.date < NOW;
            const circleColor = isPast ? "#b08535" : "#5c8a8a";
            const count = group.items.length;

            const labelText =
              count === 1 ? group.items[0].personName : `${count} people`;

            const formattedDate = group.date.toLocaleDateString("en-GB", {
              day: "numeric",
              month: "short",
              year: "numeric",
            });

            const textY = isTop ? Y_AXIS - 38 : Y_AXIS + 32;
            const dateY = isTop ? Y_AXIS - 20 : Y_AXIS + 48;
            const lineY2 = isTop ? Y_AXIS - 10 : Y_AXIS + 10;

            nodeElementsHtml += `
            <g class="timeline-node" data-date="${group.dateStr}" style="cursor: pointer;">
                <line x1="${cx}" y1="${Y_AXIS}" x2="${cx}" y2="${lineY2}" stroke="#ccc" stroke-width="1" />
                <circle cx="${cx}" cy="${Y_AXIS}" r="6" fill="${circleColor}" stroke="#fff" stroke-width="2" />
                <text x="${cx}" y="${textY}" text-anchor="middle" font-family="sans-serif" font-size="12px" font-weight="bold" fill="#333">${labelText}</text>
                <text x="${cx}" y="${dateY}" text-anchor="middle" font-family="sans-serif" font-size="11px" fill="#777">${formattedDate}</text>
            </g>
        `;

            isTop = !isTop;
          });

          return `
        <div id="timelineDragBox" onpointerdown="window._initTimelineDrag(event)" style="overflow-x: auto; width: 100%; cursor: grab; user-select: none; -webkit-user-select: none; touch-action: pan-y;">
            <svg width="${SVG_WIDTH}px" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="background:#fafafa; border-radius:8px; min-width:${SVG_WIDTH}px;">
                <style>
                    ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
                    * { scrollbar-width: none !important; -ms-overflow-style: none !important; }

                    .timeline-node circle { transition: all 0.2s ease; }
                    .timeline-node:hover circle { r: 9; fill: #0a6ed1; }
                    .timeline-node:hover text { fill: #0a6ed1; }
                </style>

                <line x1="20" y1="${Y_AXIS}" x2="${SVG_WIDTH - 20}" y2="${Y_AXIS}" stroke="#d0d0d0" stroke-width="2" />
                <line x1="${todayX}" y1="20" x2="${todayX}" y2="${SVG_HEIGHT - 20}" stroke="#5c8a8a" stroke-width="2" stroke-dasharray="4" />
                <text x="${todayX}" y="15" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="bold" fill="#5c8a8a">TODAY</text>
                <text x="20" y="${SVG_HEIGHT - 10}" font-family="sans-serif" font-size="10px" fill="#aaa">30 DAYS AGO</text>
                <text x="${SVG_WIDTH - 110}" y="${SVG_HEIGHT - 10}" font-family="sans-serif" font-size="10px" fill="#aaa">60 DAYS AHEAD</text>
                ${nodeElementsHtml}
            </svg>
        </div>
    `;
        },

        _initTimelineDrag: function (e) {
          if (e.button !== 0) return;

          const ele = e.currentTarget;
          let startX = e.clientX;
          let scrollLeft = ele.scrollLeft;
          this._isDraggingTimeline = false;

          ele.style.cursor = "grabbing";

          try {
            ele.setPointerCapture(e.pointerId);
          } catch (err) {}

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
            } catch (err) {}

            if (!this._isDraggingTimeline) {
              const actualTarget = document.elementFromPoint(
                evt.clientX,
                evt.clientY,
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

        _openTimelinePopover: function (sDateStr, oDomTarget) {
          const oRadarModel = this.getView().getModel("radarModel");
          const aComingFreeList =
            oRadarModel.getProperty("/comingFreeList") || [];

          const aPeopleAtDate = aComingFreeList.filter(
            (item) =>
              item.untilFormatted === sDateStr || item.lastMonth === sDateStr,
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

        onEmployeeSelect: function (oEvent) {
          const oItem = oEvent.getParameter("listItem");
          const oContext = oItem.getBindingContext("radarModel");

          const oEmpData = Object.assign({}, oContext.getObject());
          const oRadarModel = this.getView().getModel("radarModel");
          const aMonthKeys = oRadarModel.getProperty("/_monthKeys");
          const aMonthHeaders = oRadarModel.getProperty("/monthHeaders");

          // Цветовая палитра для проектов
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
                alloc.bookedHours || 0,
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
            },
          );

          const aUniqueAssignments = Object.values(mGroupedProjects);

          oEmpData.assignments = aUniqueAssignments;
          oEmpData.activeAssignmentsCount = aUniqueAssignments.filter(
            (a) => a.bookedHours > 0,
          ).length;
          oEmpData.uniqueProjects = aUniqueAssignments.map((a) => ({
            name: a.project ? a.project.name : "Project",
            color:
              mProjectColors[a.project ? a.project.name : "Project"] ||
              "#5c8a8a",
          }));

          // Генерация SVG гистограммы с пунктирной линией нормы 1.0 FTE
          oEmpData.chartSvgHtml = this._generateEmployeeChartSvg(
            oEmpData,
            aMonthHeaders,
            aMonthKeys,
            mProjectColors,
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
              }.bind(this),
            );
          }

          this._pSideSheet.then(function (oDialog) {
            oDialog.open();
          });
        },
      },
    );
  },
);
