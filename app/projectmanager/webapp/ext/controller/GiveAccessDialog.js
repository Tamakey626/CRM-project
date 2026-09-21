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
        _sActiveVHInput: null, 

        onCancelAccess: function() {
            if (this._oAccessDialog) {
                this._oAccessDialog.close();
            }
        },

        onEmployeeValueHelpRM: function() {
            this._sActiveVHInput = "empSelectRM";
            this._openEmployeeValueHelp();
        },

        onEmployeeValueHelpDM: function() {
            this._sActiveVHInput = "empSelectDM";
            this._openEmployeeValueHelp();
        },

        onEmployeeValueHelpPM: function() {
            this._sActiveVHInput = "empSelectPM";
            this._openEmployeeValueHelp();
        },

        _openEmployeeValueHelp: function() {
            var oDialog = this._oAccessDialog;
            
            if (!this._oEmpVHDialg) {
                Fragment.load({
                    id: "empVHFrag",
                    name: "projectmanager.ext.fragment.EmployeeValueHelp",
                    controller: this
                }).then(function(oVHDialog) {
                    this._oEmpVHDialg = oVHDialog;
                    oDialog.addDependent(oVHDialog); 
                    oVHDialog.open();
                }.bind(this));
            } else {
                this._oEmpVHDialg.open();
            }
        },

        onEmployeeSearch: function(oEvent) {
            var sValue = oEvent.getParameter("value");
            var oFilter = new Filter("fullName", FilterOperator.Contains, sValue);
            var oBinding = oEvent.getSource().getBinding("items");
            oBinding.filter([oFilter]);
        },

        onEmployeeConfirm: function(oEvent) {
            var oSelectedItem = oEvent.getParameter("selectedItem");
            var oInput = Fragment.byId("giveAccessFrag", this._sActiveVHInput);
            
            if (oSelectedItem && oInput) {
                oInput.setValue(oSelectedItem.getTitle());
                var iId = oSelectedItem.getBindingContext().getProperty("ID");
                oInput.data("employeeId", iId);
            }
        },

        onGrantAccessRM: function() {
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext;
            var oEmpInput = Fragment.byId("giveAccessFrag", "empSelectRM");
            var oPosSelect = Fragment.byId("giveAccessFrag", "posSelectRM");
            
            var iEmployeeId = oEmpInput.data("employeeId");
            var aSelectedPosItems = oPosSelect.getSelectedItems();
            
            if (!iEmployeeId || aSelectedPosItems.length === 0) {
                MessageToast.show("Please select an Employee and at least one Position.");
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
            oActionCtx.setParameter("role", "RM");

            oActionCtx.execute().then(function () {
                MessageToast.show("RM access granted successfully!");
                oEmpInput.setValue("");
                oEmpInput.data("employeeId", null);
                oPosSelect.setSelectedItems([]);
                Fragment.byId("giveAccessFrag", "accessTableRM").getBinding("items").refresh();
                oDialog.setBusy(false);
            }).catch(function (oError) {
                oDialog.setBusy(false);
                MessageBox.error("Error granting access: " + oError.message);
            });
        },

        onGrantAccessDM: function() {
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext;
            var oEmpInput = Fragment.byId("giveAccessFrag", "empSelectDM");
            
            var iEmployeeId = oEmpInput.data("employeeId");
            
            if (!iEmployeeId) {
                MessageToast.show("Please select an Employee.");
                return;
            }

            oDialog.setBusy(true);
            var oModel = oProjectContext.getModel();
            var oActionCtx = oModel.bindContext("HRService.giveAccess(...)", oProjectContext);
            oActionCtx.setParameter("employee_ID", parseInt(iEmployeeId, 10));
            oActionCtx.setParameter("position_IDs", []); // Пустой массив, позиции DM не нужны
            oActionCtx.setParameter("role", "DM");

            oActionCtx.execute().then(function () {
                MessageToast.show("DM access granted successfully!");
                oEmpInput.setValue("");
                oEmpInput.data("employeeId", null);
                Fragment.byId("giveAccessFrag", "accessTableDM").getBinding("items").refresh();
                oDialog.setBusy(false);
            }).catch(function (oError) {
                oDialog.setBusy(false);
                MessageBox.error("Error granting access: " + oError.message);
            });
        },

        onGrantAccessPM: function() {
            var oDialog = this._oAccessDialog;
            var oProjectContext = this._oProjectContext;
            var oEmpInput = Fragment.byId("giveAccessFrag", "empSelectPM");
            
            var iEmployeeId = oEmpInput.data("employeeId");
            
            if (!iEmployeeId) {
                MessageToast.show("Please select an Employee.");
                return;
            }

            oDialog.setBusy(true);
            var oModel = oProjectContext.getModel();
            var oActionCtx = oModel.bindContext("HRService.giveAccess(...)", oProjectContext);
            oActionCtx.setParameter("employee_ID", parseInt(iEmployeeId, 10));
            oActionCtx.setParameter("position_IDs", []);
            oActionCtx.setParameter("role", "PM");

            oActionCtx.execute().then(function () {
                MessageToast.show("PM access granted successfully!");
                oEmpInput.setValue("");
                oEmpInput.data("employeeId", null);
                Fragment.byId("giveAccessFrag", "accessTablePM").getBinding("items").refresh();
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
            var oProjectContext = this._oProjectContext; 
            var oModel = oProjectContext.getModel();

            oDialog.setBusy(true);

            var oActionCtx = oModel.bindContext("HRService.revokeAccess(...)", oProjectContext);
            oActionCtx.setParameter("access_ID", sAccessId);

            oActionCtx.execute().then(function () {
                MessageToast.show("Access revoked!");
                Fragment.byId("giveAccessFrag", "accessTableRM").getBinding("items").refresh();
                Fragment.byId("giveAccessFrag", "accessTableDM").getBinding("items").refresh();
                Fragment.byId("giveAccessFrag", "accessTablePM").getBinding("items").refresh();
                oDialog.setBusy(false);
            }).catch(function (oError) {
                oDialog.setBusy(false);
                MessageBox.error("Error revoking access: " + oError.message);
            });
        },

        _applyFilters: function(sProjectId) {
            var aPosFilters = [
                new Filter("project_ID", FilterOperator.EQ, sProjectId),
                new Filter("positionStatus", FilterOperator.NE, "Draft")
            ];
            Fragment.byId("giveAccessFrag", "posSelectRM").getBinding("items").filter(aPosFilters);

            // ИСПРАВЛЕНИЕ ЗДЕСЬ: Изменили NE на EQ
            var oFilterRM = new Filter({
                filters: [
                    new Filter("project_ID", FilterOperator.EQ, sProjectId),
                    new Filter("role", FilterOperator.EQ, "RM") 
                ],
                and: true
            });
            Fragment.byId("giveAccessFrag", "accessTableRM").getBinding("items").filter(oFilterRM);

            var oFilterDM = new Filter({
                filters: [
                    new Filter("project_ID", FilterOperator.EQ, sProjectId),
                    new Filter("role", FilterOperator.EQ, "DM")
                ],
                and: true
            });
            Fragment.byId("giveAccessFrag", "accessTableDM").getBinding("items").filter(oFilterDM);

            var oFilterPM = new Filter({
                filters: [
                    new Filter("project_ID", FilterOperator.EQ, sProjectId),
                    new Filter("role", FilterOperator.EQ, "PM")
                ],
                and: true
            });
            Fragment.byId("giveAccessFrag", "accessTablePM").getBinding("items").filter(oFilterPM);
        }
    };

    return {
        onOpenGiveAccessDialog: function (oContext) {
            var oModel = oContext.getModel();
            var sProjectId = oContext.getProperty("ID"); 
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
                    
                    oDialogController._applyFilters(sProjectId);
                });
            } else {
                oDialogController._oAccessDialog.setBindingContext(oContext);
                oDialogController._applyFilters(sProjectId);
                oDialogController._oAccessDialog.open();
            }
        }
    };
});