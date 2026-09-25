sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension",
    "sap/ui/model/json/JSONModel"
], function (ControllerExtension, JSONModel) {
    "use strict";

    var CHART_JS_URL = sap.ui.require.toUrl("projectmanager/libs/chart.umd.min.js");
    var CANVAS_ID_1 = "positionFinanceChartCanvas";
    var CANVAS_ID_2 = "positionFinanceNetChartCanvas"; // Второй ID

    return ControllerExtension.extend("projectmanager.ext.controller.PositionObjectPageExt", {

        override: {
            onExit: function () {
                if (this._oCanvasObserver) this._oCanvasObserver.disconnect();
            },
            onInit: function () {
                this.base.getView().setModel(
                    new JSONModel({ busy: false, months: [] }),
                    "financeModel"
                );
                this._bindFinanceChartVisibility();
            },
            onAfterRendering: function () {
                this._hideFinanceChartSection();
            },
            
            routing: {
                onAfterBinding: function (oBindingContext) {
                    this._hideFinanceChartSection();
                    if (!oBindingContext) return;

                    oBindingContext.requestObject().then(function (oData) {
                        var sId = oData && oData.ID;
                        if (sId) this._loadFinanceData(sId);
                    }.bind(this)).catch(function (err) {
                        console.error("[FinanceChart] context error:", err);
                    });

                    if (!this._oFinanceWatchBinding) {
                        this._oFinanceWatchBinding = this.base.getView().getModel().bindProperty("totalPaid");
                        
                        this._oFinanceWatchBinding.attachChange(function () {
                            var oCtx = this._oFinanceWatchBinding.getContext();
                            if (!oCtx) return;

                            var sCurrentPath = oCtx.getPath();
                            if (sCurrentPath !== this._sLastProcessedPath) {
                                this._sLastProcessedPath = sCurrentPath;
                                return; 
                            }

                            var sCurrentId = oCtx.getProperty("ID");
                            if (sCurrentId) {
                                this._loadFinanceData(sCurrentId);
                            }
                        }.bind(this));
                    }
                    this._oFinanceWatchBinding.setContext(oBindingContext);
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

        _loadFinanceData: function (sPositionId) {
            // Защита от Race Condition (Debounce)
            if (this._oFinanceTimeout) {
                clearTimeout(this._oFinanceTimeout);
            }

            this._oFinanceTimeout = setTimeout(function() {
                var oFinModel = this.base.getView().getModel("financeModel");
                oFinModel.setProperty("/busy", true);

                // Защита от кэширования браузером (Cache-Buster)
                var sUrl = "/odata/v4/hr/PositionMonthlyFinance"
                    + "?$filter=position_ID eq '" + sPositionId + "'"
                    + "&$orderby=month asc"
                    + "&$select=ID,month,paid,worked,netProfit"
                    + "&_cb=" + new Date().getTime();

                fetch(sUrl)
                    .then(function (r) {
                        if (!r.ok) throw new Error("HTTP " + r.status);
                        return r.json();
                    })
                    .then(function (json) {
                        var aRows = json.value || [];
                        oFinModel.setProperty("/months", aRows);
                        oFinModel.setProperty("/busy", false);
                        
                        // Ждем появления первого графика (второй появится вместе с ним)
                        this._waitForCanvas(CANVAS_ID_1, function () {
                            this._renderCharts(aRows);
                        }.bind(this));
                    }.bind(this))
                    .catch(function (err) {
                        console.error("[FinanceChart] fetch error:", err);
                        oFinModel.setProperty("/busy", false);
                    });
            }.bind(this), 300);
        },

        _waitForCanvas: function (sId, fnCallback) {
            if (this._oCanvasObserver) {
                this._oCanvasObserver.disconnect();
                this._oCanvasObserver = null;
            }
            if (document.getElementById(sId)) { fnCallback(); return; }

            var observer = new MutationObserver(function () {
                if (document.getElementById(sId)) {
                    observer.disconnect();
                    if (this._oCanvasObserver === observer) this._oCanvasObserver = null;
                    fnCallback();
                }
            }.bind(this));
            this._oCanvasObserver = observer;
            observer.observe(document.body, { childList: true, subtree: true });
        },

        _renderCharts: function (aRows) {
            var fnDraw = function () {
                var canvas1 = document.getElementById(CANVAS_ID_1);
                var canvas2 = document.getElementById(CANVAS_ID_2);
                if (!canvas1 || !canvas2) return;

                if (window.Chart) {
                    var existingChart1 = window.Chart.getChart(canvas1);
                    if (existingChart1) { existingChart1.destroy(); }

                    var existingChart2 = window.Chart.getChart(canvas2);
                    if (existingChart2) { existingChart2.destroy(); }
                }

                if (this._oChart1) { this._oChart1.destroy(); this._oChart1 = null; }
                if (this._oChart2) { this._oChart2.destroy(); this._oChart2 = null; }

                var oHeaderContext = this.base.getView().getBindingContext();
                var sPositionTitle = oHeaderContext ? oHeaderContext.getProperty("title") : "Position";
                var aLabels = aRows.map(function (r) { return r.month; });

                // ─── График 1: Paid & Worked ───
                this._oChart1 = new window.Chart(canvas1, {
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
                        plugins: { legend: { position: "top" }, title: { display: true, text: "Gross Performance" } },
                        scales: { y: { beginAtZero: true } }
                    }
                });

                // ─── График 2: Net Profit ───
                this._oChart2 = new window.Chart(canvas2, {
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
                        plugins: { legend: { position: "top" }, title: { display: true, text: "Net Profit: " + sPositionTitle } },
                        scales: { y: { beginAtZero: true } }
                    }
                });
            }.bind(this);

            if (window.Chart) {
                fnDraw();
            } else {
                var fnOriginalDefine = window.define;
                window.define = undefined;
                var oScript = document.createElement("script");
                oScript.src = CHART_JS_URL;
                
                oScript.onload = function () {
                    window.define = fnOriginalDefine;
                    fnDraw();
                };
                oScript.onerror = function () {
                    window.define = fnOriginalDefine;
                    console.error("[PositionFinanceChart] Failed to load Chart.js");
                };
                document.head.appendChild(oScript);
            }
        }
    });
});