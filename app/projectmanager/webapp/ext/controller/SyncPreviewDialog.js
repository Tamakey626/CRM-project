sap.ui.define([
    "sap/ui/core/Fragment",
    "sap/ui/model/json/JSONModel",
    "sap/ui/core/BusyIndicator",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Fragment, JSONModel, BusyIndicator, MessageBox, MessageToast) {
    "use strict";

    // 1. Создаем жестко привязанный объект-контроллер для модального окна.
    // Это защитит нас от потери контекста "this" внутри движка Fiori Elements.
    var oDialogController = {
        _oSyncDialog: null,

        onCancelSync: function() {
            if (this._oSyncDialog) {
                this._oSyncDialog.close();
            }
        },

        onConfirmSync: function() {
            var oDialog = this._oSyncDialog;
            var oVBox = oDialog.getContent()[0];
            var oTable = oVBox.getItems()[1];
            
            var aSelectedContexts = oTable.getSelectedContexts();
            
            if (aSelectedContexts.length === 0) {
                MessageToast.show("Please select at least one position.");
                return;
            }
            
            var aSelectedPositions = aSelectedContexts.map(function(oCtx) {
                var sTitle = oCtx.getProperty("title") || "";
                var sGrade = oCtx.getProperty("grade") || "";
                return sTitle.trim().toLowerCase() + "|||" + sGrade.trim().toLowerCase();
            });
            
            oDialog.close();
            BusyIndicator.show(0);
            
            // Получаем главную OData модель и контекст проекта
            var oContext = oDialog.getBindingContext();
            var oModel = oContext.getModel();
            
            var oActionCtx = oModel.bindContext("HRService.syncPnL(...)", oContext);
            oActionCtx.setParameter("selectedPositions", aSelectedPositions);
            
            oActionCtx.execute().then(function () {
                BusyIndicator.hide();
                MessageToast.show("Synchronization completed successfully!");
                sap.ui.getCore().getEventBus().publish("projectmanager", "pnlSynced");
            }).catch(function (oError) {
                BusyIndicator.hide();
                MessageBox.error("Synchronization error: " + oError.message);
            });
        }
    };

    // 2. Это то, что вызывает сама кнопка Fiori Elements
    return {
        onCustomSyncPnL: function (oContext) {
            var oModel = oContext.getModel();
            BusyIndicator.show(0);
            
            var oActionCtx = oModel.bindContext("HRService.previewPnL(...)", oContext);

            oActionCtx.execute().then(function () {
                BusyIndicator.hide();
                var aPositions = oActionCtx.getBoundContext().getObject().value || [];

                if (!oDialogController._oSyncDialog) {
                    Fragment.load({
                        name: "projectmanager.ext.fragment.SyncPreviewDialog",
                        controller: oDialogController // Передаем наш явный, защищенный контроллер
                    }).then(function (oDialog) {
                        oDialogController._oSyncDialog = oDialog;
                        
                        // Привязываем главную модель к окну
                        oDialog.setModel(oModel);
                        oDialog.setBindingContext(oContext);
                        
                        // Привязываем локальную модель с массивом позиций
                        var oPreviewModel = new JSONModel({ positions: aPositions });
                        oDialog.setModel(oPreviewModel, "previewModel");
                        oDialog.open();
                    });
                } else {
                    var oPreviewModel = new JSONModel({ positions: aPositions });
                    oDialogController._oSyncDialog.setModel(oPreviewModel, "previewModel");
                    oDialogController._oSyncDialog.setBindingContext(oContext);
                    oDialogController._oSyncDialog.open();
                }
            }).catch(function (oError) {
                BusyIndicator.hide();
                MessageBox.error("Error loading preview: " + oError.message);
            });
        }
    };
});