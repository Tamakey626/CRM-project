sap.ui.define([
    "sap/ui/core/Fragment",
    "sap/ui/core/BusyIndicator",
    "sap/m/MessageBox",
    "sap/m/MessageToast"
], function (Fragment, BusyIndicator, MessageBox, MessageToast) {
    "use strict";

    var oDialogController = {
        _oAccessDialog: null,

        onCancelAccess: function() {
            if (this._oAccessDialog) {
                this._oAccessDialog.close();
            }
        },

        onGrantAccess: function(oEvent) {
            var oDialog = this._oAccessDialog;
            var oProjectContext = oDialog.getBindingContext();
            
            var oEmpSelect = Fragment.byId("giveAccessFrag", "empSelect");
            var oPosSelect = Fragment.byId("giveAccessFrag", "posSelect");
            
            var sEmployeeId = oEmpSelect.getSelectedKey();
            var aPositionIds = oPosSelect.getSelectedKeys();
            
            if (!sEmployeeId || aPositionIds.length === 0) {
                MessageToast.show("Please select an Employee and at least one Position.");
                return;
            }

            // Включаем загрузку ТОЛЬКО для самого окна (появится красивый спиннер внутри)
            oDialog.setBusy(true);
            
            var oModel = oProjectContext.getModel();
            var oActionCtx = oModel.bindContext("HRService.giveAccess(...)", oProjectContext);
            oActionCtx.setParameter("employee_ID", parseInt(sEmployeeId, 10));
            oActionCtx.setParameter("position_IDs", aPositionIds);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access granted successfully!");
                
                // Очищаем инпуты
                oEmpSelect.setSelectedKey("");
                oPosSelect.setSelectedKeys([]);
                
                // Обновляем таблицу доступов и ЖДЕМ завершения обновления
                return oProjectContext.requestSideEffects([{$PropertyPath: "accesses"}]);
            }).then(function () {
                // Снимаем загрузку только когда данные реально обновились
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
            var oProjectContext = oDialog.getBindingContext();
            var oModel = oProjectContext.getModel();

            // Включаем загрузку окна
            oDialog.setBusy(true);

            var oActionCtx = oModel.bindContext("HRService.revokeAccess(...)", oProjectContext);
            oActionCtx.setParameter("access_ID", sAccessId);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access revoked!");
                // Запрашиваем обновление таблицы
                return oProjectContext.requestSideEffects([{$PropertyPath: "accesses"}]);
            }).then(function () {
                // Снимаем загрузку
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

            if (!oDialogController._oAccessDialog) {
                Fragment.load({
                    id: "giveAccessFrag", // <--- ДОБАВЛЕН ЯВНЫЙ ID ФРАГМЕНТА
                    name: "projectmanager.ext.fragment.GiveAccessDialog",
                    controller: oDialogController
                }).then(function (oDialog) {
                    oDialogController._oAccessDialog = oDialog;
                    
                    oDialog.setModel(oModel);
                    oDialog.setBindingContext(oContext);
                    oDialog.open();
                });
            } else {
                oDialogController._oAccessDialog.setBindingContext(oContext);
                oDialogController._oAccessDialog.open();
            }
        }
    };
});