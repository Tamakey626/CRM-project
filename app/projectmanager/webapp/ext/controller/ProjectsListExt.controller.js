sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension"
], function (ControllerExtension) {
    "use strict";

    return ControllerExtension.extend("projectmanager.ext.controller.ProjectsListExt", {
        override: {
            onAfterRendering: function () {
                var oView = this.base.getView();
                var oUserModel = oView.getModel("userInfo");

                if (!oUserModel) {
                    return;
                }

                // Helper method to hide forbidden action buttons
                var fnApplyPermissions = function () {
                    var canCreate = oUserModel.getProperty("/canCreate");

                    if (!canCreate) {
                        var aControls = oView.findAggregatedObjects(true, function (oControl) {
                            var sId = oControl.getId ? oControl.getId() : "";
                            return sId.includes("StandardAction::Create") || 
                                   sId.includes("StandardAction::Delete") || 
                                   sId.includes("DataFieldForAction::HRService.startProject")||
                                   sId.includes("DataFieldForAction::HRService.sendRequest")||
                                   sId.includes("DataFieldForAction::HRService.cancelRequest");
                        });

                        aControls.forEach(function (oBtn) {
                            if (oBtn && typeof oBtn.setVisible === "function") {
                                oBtn.setVisible(false);
                            }
                        });
                    }
                };

                // Check if user info is already loaded from Component.js
                if (oUserModel.getProperty("/isLoaded")) {
                    fnApplyPermissions();
                } else {
                    // If Component.js fetch is still in flight, listen for completion
                    oUserModel.attachPropertyChange(function (oEvent) {
                        if (oEvent.getParameter("path") === "/isLoaded") {
                            fnApplyPermissions();
                        }
                    });
                }
            }
        },
        
        onOpenDashboard: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this.base.getView());
            oRouter.navTo("OpenPositionsDashboard");
        }
    });
});