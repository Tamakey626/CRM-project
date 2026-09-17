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
        _oProjectContext: null,
        _oEmpVHDialg: null,

        onCancelAccess: function() {
            if (this._oAccessDialog) {
                this._oAccessDialog.close();
            }
        },

        onEmployeeValueHelp: function() {
            var oDialog = this._oAccessDialog;
            
            if (!this._oEmpVHDialg) {
                Fragment.load({
                    id: "empVHFrag",
                    name: "projectmanager.ext.fragment.EmployeeValueHelp", // путь к новому фрагменту
                    controller: this
                }).then(function(oVHDialog) {
                    this._oEmpVHDialg = oVHDialog;
                    oDialog.addDependent(oVHDialog); // Привязываем модели
                    oVHDialog.open();
                }.bind(this));
            } else {
                this._oEmpVHDialg.open();
            }
        },

        onEmployeeSearch: function(oEvent) {
            var sValue = oEvent.getParameter("value");
            // Поиск по имени
            var oFilter = new Filter("fullName", FilterOperator.Contains, sValue);
            var oBinding = oEvent.getSource().getBinding("items");
            oBinding.filter([oFilter]);
        },

        onEmployeeConfirm: function(oEvent) {
            var oSelectedItem = oEvent.getParameter("selectedItem");
            var oInput = Fragment.byId("giveAccessFrag", "empSelect");
            
            if (oSelectedItem) {
                // Показываем пользователю имя
                oInput.setValue(oSelectedItem.getTitle());
                
                // Сохраняем реальный ID (Integer) в customData инпута
                var iId = oSelectedItem.getBindingContext().getProperty("ID");
                oInput.data("employeeId", iId);
            }
        },

        onGrantAccess: function() {
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext;
            
            var oEmpInput = Fragment.byId("giveAccessFrag", "empSelect");
            var oPosSelect = Fragment.byId("giveAccessFrag", "posSelect");
            
            // Забираем сохраненный ID сотрудника
            var iEmployeeId = oEmpInput.data("employeeId");
            var aSelectedPosItems = oPosSelect.getSelectedItems();
            
            if (!iEmployeeId || aSelectedPosItems.length === 0) {
                MessageToast.show("Please select a valid Employee from the list and at least one Position.");
                return;
            }

            var aPositionIds = aSelectedPosItems.map(function(oItem) {
                return oItem.getBindingContext().getProperty("ID");
            });

            oDialog.setBusy(true);
            
            var oModel = oProjectContext.getModel();
            var oActionCtx = oModel.bindContext("HRService.giveAccess(...)", oProjectContext);
            oActionCtx.setParameter("employee_ID", parseInt(iEmployeeId, 10));
            oActionCtx.setParameter("position_IDs", aPositionIds);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access granted successfully!");
                
                oEmpInput.setValue("");
                oEmpInput.data("employeeId", null);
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

                    var oTable = Fragment.byId("giveAccessFrag", "accessTable");
                    oTable.getBinding("items").filter([
                        new Filter("project_ID", FilterOperator.EQ, sProjectId),
                        new Filter("role", FilterOperator.EQ, "RM")
                    ]);

                    var oPosSelect = Fragment.byId("giveAccessFrag", "posSelect");
                    oPosSelect.getBinding("items").filter([
                        new Filter("project_ID", FilterOperator.EQ, sProjectId),
                        new Filter("positionStatus", FilterOperator.NE, "Draft")
                    ]);
                });
            } else {
                oDialogController._oAccessDialog.setBindingContext(oContext);
                
                var oTable = Fragment.byId("giveAccessFrag", "accessTable");
                oTable.getBinding("items").filter([
                    new Filter("project_ID", FilterOperator.EQ, sProjectId),
                    new Filter("role", FilterOperator.EQ, "RM")
                ]);

                var oPosSelect = Fragment.byId("giveAccessFrag", "posSelect");
                oPosSelect.getBinding("items").filter([
                    new Filter("project_ID", FilterOperator.EQ, sProjectId),
                    new Filter("positionStatus", FilterOperator.NE, "Draft")
                ]);

                oDialogController._oAccessDialog.open();
            }
        }
    };
});