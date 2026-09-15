sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator"
], function (ControllerExtension, JSONModel) {
    "use strict";


    var CHART_JS_URL = sap.ui.require.toUrl("projectmanager/libs/chart.umd.min.js");
    var PROJECT_CANVAS_ID_1 = "projectFinanceChartCanvas";
    var PROJECT_CANVAS_ID_2 = "projectFinanceNetChartCanvas";

    return ControllerExtension.extend("projectmanager.ext.controller.ProjectObjectPageExt", {

        override: {
            onInit: function () {
                var oView = this.base.getView();

                // Инициализация моделей
                oView.setModel(
                    new JSONModel({ candidates: [], busy: false }),
                    "candidatesModel"
                );
                oView.setModel(
                    new JSONModel({ busy: false }),
                    "projectFinanceModel"
                );
                this._bindFinanceChartVisibility();

                // Подключение WebSocket
                this._initSocket();

                // Авто-обновление при возврате на страницу проекта
                var oRouting = this.base.getExtensionAPI().getRouting();
                if (oRouting && oRouting.attachRouteMatched) {
                    oRouting.attachRouteMatched(this._refreshAllCustomData, this);
                }
            },
            onAfterRendering: function () {
                this._hideFinanceChartSection();
            },

            routing: {
                onAfterBinding: function (oContext) {
                    this._hideFinanceChartSection();
                    var oView = this.base.getView();
                    var aActionButtons = oView.findAggregatedObjects(true, function (oControl) {
                        var sId = oControl.getId ? oControl.getId() : "";
                        return sId.includes("DataFieldForAction::HRService.sendRequest") ||
                            sId.includes("DataFieldForAction::HRService.cancelRequest");
                    });

                    aActionButtons.forEach(function (oBtn) {
                        // ensuring that we have only one event handler 
                        if (!oBtn._bClearSelectionAttached) {
                            oBtn._bClearSelectionAttached = true;

                            oBtn.attachPress(function () {

                                // Wait 1.5 seconds
                                setTimeout(function () {
                                    var aTables = oView.findAggregatedObjects(true, function (c) {
                                        return c && c.isA && c.isA("sap.ui.mdc.Table");
                                    });

                                    if (aTables.length > 0) {
                                        aTables[0].clearSelection();//unchecking checkboxes
                                    }
                                }, 2000);
                            });
                        }
                    });
                    // Безопасная проверка роли пользователя (isRM)
                    var oUserModel = oView.getModel("userInfo");
                    var isRM = oUserModel ? oUserModel.getProperty("/isRM") : false;

                    if (isRM) {
                        var aControls = oView.findAggregatedObjects(true, function (oControl) {
                            var sId = oControl.getId ? oControl.getId() : "";
                            return sId.includes("DataFieldForAction::HRService.sendRequest");
                        });

                        aControls.forEach(function (oBtn) {
                            if (oBtn && typeof oBtn.setVisible === "function") {
                                oBtn.setVisible(false);
                            }
                        });
                    }

                    if (!oContext) return;
                    oContext.requestObject().then(function (oData) {
                        const sProjectId = oData && oData.ID;
                        if (sProjectId) {
                            this._loadCandidates(sProjectId);
                            this._loadProjectFinance(sProjectId);
                        }
                    }.bind(this)).catch(function (err) {
                        console.error("[ProjectPage] context error:", err);
                    });

                    // Подписка на изменение сумм для перерисовки графика
                    var oMainModel = oView.getModel();
                    if (!this._oFinanceWatchBinding && oMainModel) {
                        this._oFinanceWatchBinding = oMainModel.bindProperty("totalPaid");

                        this._oFinanceWatchBinding.attachChange(function () {
                            const oCtx = this._oFinanceWatchBinding.getContext();
                            if (!oCtx) return;

                            const sCurrentPath = oCtx.getPath();
                            if (sCurrentPath !== this._sLastProcessedPath) {
                                this._sLastProcessedPath = sCurrentPath;
                                return;
                            }

                            const sCurrentId = oCtx.getProperty("ID");
                            if (sCurrentId) {
                                this._loadProjectFinance(sCurrentId);
                            }
                        }.bind(this));
                    }

                    if (this._oFinanceWatchBinding && oContext) {
                        this._oFinanceWatchBinding.setContext(oContext);
                    }
                }
            }
        },

        _bindFinanceChartVisibility: function () {
            var oUserModel = this.base.getView().getModel("userInfo");
            if (oUserModel) {
                oUserModel.attachPropertyChange(this._hideFinanceChartSection, this);
            }
            this._hideFinanceChartSection();
        },

        _hideFinanceChartSection: function () {
            var oUserModel = this.base.getView().getModel("userInfo");
            if (!oUserModel || oUserModel.getProperty("/isDM") !== true) return;

            var aFinanceSections = this.base.getView().findAggregatedObjects(true, function (oControl) {
                return oControl && typeof oControl.getTitle === "function" &&
                    oControl.getTitle() === "Finance Chart";
            });
            aFinanceSections.forEach(function (oSection) {
                if (typeof oSection.setVisible === "function") {
                    oSection.setVisible(false);
                }
            });
        },

        // Централизованный метод синхронизации UI
        _refreshAllCustomData: function () {
            var oView = this.base.getView();
            var oCtx = oView.getBindingContext();

            // Обновляем только наши кастомные таблицы кандидатов и графики
            if (oCtx) {
                oCtx.requestObject().then(function (oData) {
                    if (oData && oData.ID) {
                        this._loadCandidates(oData.ID);
                        this._loadProjectFinance(oData.ID);
                    }
                }.bind(this)).catch(function () {
                    // Тихо игнорируем ошибку 404, которая возникает в долю секунды при удалении черновика
                    console.warn("[Custom Refresh] Context is transitioning, skipping custom fetch.");
                });
            }
        },

        // ─── All-candidates table ─────────────────────────────────────────────
        _loadCandidates: function (sProjectId) {
            const oCandidatesModel = this.base.getView().getModel("candidatesModel");
            oCandidatesModel.setProperty("/busy", true);

            const sUrl = "/odata/v4/hr/Positions"
                + "?$filter=project_ID eq '" + sProjectId + "'"
                + "&$expand=candidates($expand=employee,position)";

            fetch(sUrl)
                .then(function (r) {
                    if (!r.ok) throw new Error("HTTP " + r.status);
                    return r.json();
                })
                .then(function (json) {
                    const aCandidates = [];
                    (json.value || []).forEach(function (oPos) {
                        (oPos.candidates || []).forEach(function (oObj) {
                            const oEmp = oObj.employee || {};

                            aCandidates.push({
                                ID: oObj.ID,
                                positionId: oPos.ID,
                                positionTitle: oPos.title,
                                projectId: sProjectId,
                                employeeName: oEmp.fullName || ((oEmp.lastName || "") + " " + (oEmp.firstName || "")).trim(),
                                grade: oEmp.grade || "",
                                department: oEmp.department || "",
                                location: oEmp.location || "",
                                status: oObj.status,
                                criticality: oObj.criticality,
                                cost: oObj.cost,
                                startDate: oObj.startDate,
                                endDate: oObj.endDate
                            });
                        });
                    });
                    oCandidatesModel.setProperty("/candidates", aCandidates);
                    oCandidatesModel.setProperty("/busy", false);
                })
                .catch(function (err) {
                    console.error("[AllCandidates] fetch error:", err);
                    oCandidatesModel.setProperty("/busy", false);
                });
        },

        onCandidatePress: function (oEvent) {
            const oContext = oEvent.getSource().getBindingContext("candidatesModel");
            if (!oContext) return;

            const oData = oContext.getObject();
            const oRouting = this.base.getExtensionAPI().getRouting();

            const sProjectKey = "ID=" + oData.projectId + ",IsActiveEntity=true";
            const sPositionKey = "ID=" + oData.positionId + ",IsActiveEntity=true";
            const sCandidateKey = "ID=" + oData.ID + ",IsActiveEntity=true";

            oRouting.navigateToRoute("CandidatesObjectPage", {
                key: sProjectKey,
                key2: sPositionKey,
                key3: sCandidateKey
            });
        },

        // ─── Project finance chart ────────────────────────────────────────────
        _loadProjectFinance: function (sProjectId) {
            if (this._oFinanceTimeout) {
                clearTimeout(this._oFinanceTimeout);
            }

            this._oFinanceTimeout = setTimeout(function () {
                const oFinModel = this.base.getView().getModel("projectFinanceModel");
                oFinModel.setProperty("/busy", true);

                const sUrl = "/odata/v4/hr/ProjectMonthlyFinance"
                    + "?$filter=project_ID eq '" + sProjectId + "'"
                    + "&$orderby=month asc"
                    + "&$select=month,paid,worked,netProfit"
                    + "&_cb=" + new Date().getTime();

                fetch(sUrl)
                    .then(function (r) {
                        if (!r.ok) throw new Error("HTTP " + r.status);
                        return r.json();
                    })
                    .then(function (json) {
                        const aAggregated = json.value || [];
                        oFinModel.setProperty("/busy", false);

                        this._waitForCanvas(PROJECT_CANVAS_ID_1, function () {
                            this._renderProjectChart(aAggregated);
                        }.bind(this));
                    }.bind(this))
                    .catch(function (err) {
                        console.error("[ProjectFinanceChart] error:", err);
                        oFinModel.setProperty("/busy", false);
                    });
            }.bind(this), 600);
        },

        _aggregateByMonth: function (aPositions) {
            const oByMonth = {};
            aPositions.forEach(function (pos) {
                (pos.monthlyFinance || []).forEach(function (row) {
                    if (!oByMonth[row.month]) {
                        oByMonth[row.month] = { month: row.month, paid: 0, worked: 0, netProfit: 0 };
                    }
                    oByMonth[row.month].paid += Number(row.paid) || 0;
                    oByMonth[row.month].worked += Number(row.worked) || 0;
                    oByMonth[row.month].netProfit += Number(row.netProfit) || 0;
                });
            });
            return Object.keys(oByMonth).sort().map(function (k) { return oByMonth[k]; });
        },

        _waitForCanvas: function (sId, fnCallback) {
            if (document.getElementById(sId)) { fnCallback(); return; }
            const observer = new MutationObserver(function () {
                if (document.getElementById(sId)) {
                    observer.disconnect();
                    fnCallback();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            setTimeout(function () { observer.disconnect(); }, 8000);
        },

        _renderProjectChart: function (aRows) {
            const fnDraw = function () {
                var canvas1 = document.getElementById(PROJECT_CANVAS_ID_1);
                var canvas2 = document.getElementById(PROJECT_CANVAS_ID_2);

                if (canvas1 && !canvas2) {
                    var oNewDiv = document.createElement("div");
                    oNewDiv.style.height = "320px";
                    oNewDiv.style.width = "100%";
                    oNewDiv.style.position = "relative";
                    oNewDiv.style.marginTop = "2rem";

                    canvas2 = document.createElement("canvas");
                    canvas2.id = PROJECT_CANVAS_ID_2;

                    oNewDiv.appendChild(canvas2);
                    canvas1.parentElement.parentElement.appendChild(oNewDiv);
                }

                if (!canvas1 || !canvas2) return;

                if (this._oProjectChart) { this._oProjectChart.destroy(); this._oProjectChart = null; }
                if (this._oProjectNetChart) { this._oProjectNetChart.destroy(); this._oProjectNetChart = null; }

                var oHeaderContext = this.base.getView().getBindingContext();
                var sProjectName = oHeaderContext ? oHeaderContext.getProperty("name") : "Project";
                var aLabels = aRows.map(function (r) { return r.month; });

                this._oProjectChart = new window.Chart(canvas1, {
                    type: "line",
                    data: {
                        labels: aLabels,
                        datasets: [
                            {
                                label: "Paid (Hours)",
                                data: aRows.map(function (r) { return Number(r.paid) || 0; }),
                                borderColor: "#1F69CC",
                                backgroundColor: "rgba(31, 105, 204, 0.1)",
                                fill: true,
                                tension: 0.2
                            },
                            {
                                label: "Worked (Hours)",
                                data: aRows.map(function (r) { return Number(r.worked) || 0; }),
                                borderColor: "#F0AB00",
                                backgroundColor: "rgba(240, 171, 0, 0.1)",
                                fill: true,
                                tension: 0.2
                            }
                        ]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: "top" }, title: { display: true, text: "Paid & Worked: " + sProjectName } },
                        scales: { y: { beginAtZero: true } }
                    }
                });

                this._oProjectNetChart = new window.Chart(canvas2, {
                    type: "line",
                    data: {
                        labels: aLabels,
                        datasets: [
                            {
                                label: "Net Profit (USD)",
                                data: aRows.map(function (r) { return Number(r.netProfit) || 0; }),
                                borderColor: "#5CB85C",
                                backgroundColor: "rgba(92, 184, 92, 0.1)",
                                fill: true,
                                tension: 0.2,
                                borderWidth: 3
                            }
                        ]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: "top" }, title: { display: true, text: "Net Profit: " + sProjectName } },
                        scales: { y: { beginAtZero: true } }
                    }
                });

            }.bind(this);

            if (window.Chart) {
                fnDraw();
            } else {
                const fnOriginalDefine = window.define;
                window.define = undefined;

                const oScript = document.createElement("script");
                oScript.src = CHART_JS_URL;

                oScript.onload = function () {
                    window.define = fnOriginalDefine;
                    fnDraw();
                };

                oScript.onerror = function () {
                    window.define = fnOriginalDefine;
                    console.error("[ProjectFinanceChart] Failed to load Chart.js");
                };

                document.head.appendChild(oScript);
            }
        },

        // --- WEBSOCKETS ---
        _initSocket: function () {
            if (this._socket) return;

            var fnConnect = function () {
                this._socket = window.io();

                this._socket.on("connect", function () {
                });

                this._socket.on("connect_error", function (err) {
                    console.error("[Socket.IO Frontend] Connection error:", err.message);
                });

                this._socket.on("data_updated", function () {

                    var oCtx = this.base.getView().getBindingContext();

                    if (oCtx && oCtx.getProperty("IsActiveEntity") === false) {
                        return;
                    }

                    if (this.base && this.base.getExtensionAPI && this.base.getExtensionAPI().refresh) {
                        this.base.getExtensionAPI().refresh();
                    }

                    this._refreshAllCustomData();
                }.bind(this));
            }.bind(this);

            if (window.io) {
                fnConnect();
            } else {
                var fnOriginalDefine = window.define;
                window.define = undefined;

                var oScript = document.createElement("script");
                oScript.src = sap.ui.require.toUrl("projectmanager/libs/socket.io.min.js");

                oScript.onload = function () {
                    window.define = fnOriginalDefine;
                    fnConnect();
                };

                oScript.onerror = function () {
                    window.define = fnOriginalDefine;
                    console.error("[Socket.IO Frontend] Failed to load socket.io");
                };

                document.head.appendChild(oScript);
            }
        }
    });
});