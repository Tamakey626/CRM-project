sap.ui.define([
    "sap/ui/core/Fragment",
    "sap/ui/core/BusyIndicator",
    "sap/m/MessageBox",
    "sap/m/MessageToast",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator"
], function (Fragment, BusyIndicator, MessageBox, MessageToast, Filter, FilterOperator) {
    "use strict";

    var oDialogController = {
        _oAccessDialog: null,
        _oProjectContext: null, // <-- ДОБАВЛЕНО: Явное хранение контекста проекта

        onCancelAccess: function() {
            if (this._oAccessDialog) {
                this._oAccessDialog.close();
            }
        },

        onGrantAccess: function(oEvent) {
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext; 
            
            var oEmpSelect = Fragment.byId("giveAccessFrag", "empSelect");
            var oPosSelect = Fragment.byId("giveAccessFrag", "posSelect");
            
            // 1. Берем сами физические элементы, а не их текстовые ключи
            var oSelectedEmpItem = oEmpSelect.getSelectedItem();
            var aSelectedPosItems = oPosSelect.getSelectedItems();
            
            if (!oSelectedEmpItem || aSelectedPosItems.length === 0) {
                MessageToast.show("Please select a valid Employee from the list and at least one Position.");
                return;
            }

            // 2. Бронебойное извлечение реальных ID напрямую из кэша OData V4
            // Это гарантирует, что мы получим именно Integer ID того человека, на которого кликнули
            var iEmployeeId = oSelectedEmpItem.getBindingContext().getProperty("ID");
            
            var aPositionIds = aSelectedPosItems.map(function(oItem) {
                return oItem.getBindingContext().getProperty("ID");
            });

            oDialog.setBusy(true);
            
            var oModel = oProjectContext.getModel();
            var oActionCtx = oModel.bindContext("HRService.giveAccess(...)", oProjectContext);
            
            // Передаем готовый Integer, без parseInt
            oActionCtx.setParameter("employee_ID", iEmployeeId);
            oActionCtx.setParameter("position_IDs", aPositionIds);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access granted successfully!");
                
                oEmpSelect.setSelectedItem(null);
                oPosSelect.setSelectedItems([]);
                
                Fragment.byId("giveAccessFrag", "accessTable").getBinding("items").refresh();
                
                oDialog.setBusy(false);
            }).catch(function (oError) {
                oDialog.setBusy(false);
                MessageBox.error("Error granting access: " + oError.message);
            });
        },

        onRevokeAccess: function(oEvent) {
            var oItemContext = oEvent.getSource().getBindingContext();
            var sAccessId = oItemContext.getProperty("ID");
            
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext; // <-- ИСПРАВЛЕНО: Берем контекст из кэша
            var oModel = oProjectContext.getModel();

            oDialog.setBusy(true);

            var oActionCtx = oModel.bindContext("HRService.revokeAccess(...)", oProjectContext);
            oActionCtx.setParameter("access_ID", sAccessId);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access revoked!");
                
                // Обновляем напрямую привязку таблицы
                Fragment.byId("giveAccessFrag", "accessTable").getBinding("items").refresh();
                
                oDialog.setBusy(false);
            }).catch(function (oError) {
                oDialog.setBusy(false);
                MessageBox.error("Error revoking access: " + oError.message);
            });
        }
    };

    return {
        onOpenGiveAccessDialog: function (oContext) {
            var oModel = oContext.getModel();
            var sProjectId = oContext.getProperty("ID"); // Получаем ID текущего проекта

            // Записываем контекст Проекта в контроллер при открытии окна
            oDialogController._oProjectContext = oContext; 

            if (!oDialogController._oAccessDialog) {
                Fragment.load({
                    id: "giveAccessFrag",
                    name: "projectmanager.ext.fragment.GiveAccessDialog",
                    controller: oDialogController
                }).then(function (oDialog) {
                    oDialogController._oAccessDialog = oDialog;
                    
                    oDialog.setModel(oModel);
                    oDialog.setBindingContext(oContext);
                    oDialog.open();

                    // Фильтруем абсолютную таблицу по ID проекта
                    var oTable = Fragment.byId("giveAccessFrag", "accessTable");
                    var oFilter = new Filter("project_ID", FilterOperator.EQ, sProjectId);
                    oTable.getBinding("items").filter(oFilter);
                });
            } else {
                oDialogController._oAccessDialog.setBindingContext(oContext);
                
                // Фильтруем абсолютную таблицу по ID проекта при повторном открытии
                var oTable = Fragment.byId("giveAccessFrag", "accessTable");
                var oFilter = new Filter("project_ID", FilterOperator.EQ, sProjectId);
                oTable.getBinding("items").filter(oFilter);

                oDialogController._oAccessDialog.open();
            }
        }
    };
});