sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension",
    "sap/ui/model/json/JSONModel"
], function (ControllerExtension, JSONModel) {
    "use strict";

    var CHART_JS_URL = "https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js";
    var CANVAS_ID = "positionFinanceChartCanvas";

    return ControllerExtension.extend("projectmanager.ext.controller.PositionObjectPageExt", {

        override: {
            onInit: function () {
                this.base.getView().setModel(
                    new JSONModel({ busy: false, months: [] }),
                    "financeModel"
                );
            },
            
            routing: {
                onAfterBinding: function (oBindingContext) {
                    if (!oBindingContext) return;

                    // OData V4: requestObject gives us the full entity once loaded
                    oBindingContext.requestObject().then(function (oData) {
                        var sId = oData && oData.ID;
                        if (sId) this._loadFinanceData(sId);
                    }.bind(this)).catch(function (err) {
                        console.error("[FinanceChart] context error:", err);
                    });

                    // 2. ОТСЛЕЖИВАНИЕ РЕАЛЬНЫХ ОБНОВЛЕНИЙ ПОСЛЕ QUICK EDIT
                    if (!this._oFinanceWatchBinding) {
                        // Создаем биндинг на свойство, которое меняется при Quick Edit
                        this._oFinanceWatchBinding = this.base.getView().getModel().bindProperty("totalPaid");
                        
                        this._oFinanceWatchBinding.attachChange(function () {
                            var oCtx = this._oFinanceWatchBinding.getContext();
                            if (!oCtx) return;

                            var sCurrentPath = oCtx.getPath();
                            
                            // Если мы просто перешли на другую позицию, игнорируем (отработает requestObject)
                            if (sCurrentPath !== this._sLastProcessedPath) {
                                this._sLastProcessedPath = sCurrentPath;
                                return; 
                            }

                            // Если путь совпадает, значит мы никуда не уходили, данные изменились прямо тут
                            var sCurrentId = oCtx.getProperty("ID");
                            if (sCurrentId) {
                                console.log("[PositionPage] Суммы обновлены через Quick Edit, перерисовываем график...");
                                this._loadFinanceData(sCurrentId);
                            }
                        }.bind(this));
                    }

                    // При каждом заходе скармливаем биндингу актуальный контекст
                    this._oFinanceWatchBinding.setContext(oBindingContext);
                }
            }
        },

        // ─── Fetch monthly finance via OData ─────────────────────────────────
        _loadFinanceData: function (sPositionId) {
            var oFinModel = this.base.getView().getModel("financeModel");
            oFinModel.setProperty("/busy", true);

            // CAP OData V4: UUID values need single quotes in $filter
            var sUrl = "/odata/v4/hr/PositionMonthlyFinance"
                + "?$filter=position_ID eq '" + sPositionId + "'"
                + "&$orderby=month asc"
                + "&$select=ID,month,paid,worked,netProfit";

            fetch(sUrl)
                .then(function (r) {
                    if (!r.ok) throw new Error("HTTP " + r.status);
                    return r.json();
                })
                .then(function (json) {
                    var aRows = json.value || [];
                    oFinModel.setProperty("/months", aRows);
                    oFinModel.setProperty("/busy", false);
                    this._waitForCanvas(CANVAS_ID, function () {
                        this._renderChart(aRows);
                    }.bind(this));
                }.bind(this))
                .catch(function (err) {
                    console.error("[FinanceChart] fetch error:", err);
                    oFinModel.setProperty("/busy", false);
                });
        },

        // ─── Wait for canvas to appear in DOM (handles async section render) ─
        _waitForCanvas: function (sId, fnCallback) {
            var el = document.getElementById(sId);
            if (el) { fnCallback(); return; }

            var observer = new MutationObserver(function () {
                if (document.getElementById(sId)) {
                    observer.disconnect();
                    fnCallback();
                }
            });
            observer.observe(document.body, { childList: true, subtree: true });
            // Safety: stop after 8 seconds
            setTimeout(function () { observer.disconnect(); }, 8000);
        },

        // ─── Draw / redraw Chart.js bar chart ────────────────────────────────
        _renderChart: function (aRows) {
            var fnDraw = function () {
                var canvas = document.getElementById(CANVAS_ID);
                if (!canvas) return;

                if (this._oChart) { this._oChart.destroy(); this._oChart = null; }

                // Динамически вытягиваем название текущей позиции из основной OData-модели страницы
                var oHeaderContext = this.base.getView().getBindingContext();
                var sPositionTitle = oHeaderContext ? oHeaderContext.getProperty("title") : "Position";

                this._oChart = new window.Chart(canvas, {
                    type: "line",
                    data: {
                        labels: aRows.map(function (r) { return r.month; }),
                        datasets: [
                            {
                                label: "Paid (Client Rate)",
                                data: aRows.map(function (r) { return Number(r.paid) || 0; }),
                                borderColor: "#1F69CC",
                                backgroundColor: "rgba(31, 105, 204, 0.1)",
                                fill: true,
                                tension: 0.2 // Сглаживание линий
                            },
                            {
                                label: "Worked (Internal Cost)",
                                data: aRows.map(function (r) { return Number(r.worked) || 0; }),
                                borderColor: "#F0AB00",
                                backgroundColor: "rgba(240, 171, 0, 0.1)",
                                fill: true,
                                tension: 0.2
                            },
                            {
                                label: "Net Profit",
                                data: aRows.map(function (r) { return Number(r.netProfit) || 0; }),
                                borderColor: "#5CB85C",
                                backgroundColor: "rgba(92, 184, 92, 0.1)",
                                fill: true,
                                tension: 0.2,
                                borderWidth: 3 // Делаем акцент на чистой прибыли позиции
                            }
                        ]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            legend: { position: "top" },
                            title: {
                                display: true,
                                text: "Finance Performance Allocation for: " + sPositionTitle
                            }
                        },
                        scales: { y: { beginAtZero: true } }
                    }
                });
            }.bind(this);

            if (window.Chart) {
                fnDraw();
            } else {
                // 1. ВРЕМЕННО "ПРЯЧЕМ" загрузчик UI5
                var fnOriginalDefine = window.define;
                window.define = undefined;

                var oScript = document.createElement("script");
                oScript.src = CHART_JS_URL;
                
                oScript.onload = function () {
                    // 2. ВОЗВРАЩАЕМ загрузчик UI5 на место сразу после загрузки
                    window.define = fnOriginalDefine;
                    fnDraw();
                };

                oScript.onerror = function () {
                    // Возвращаем загрузчик даже при ошибке
                    window.define = fnOriginalDefine;
                    console.error("[PositionFinanceChart] Failed to load Chart.js");
                };
                
                document.head.appendChild(oScript);
            }
        }
    });
});
