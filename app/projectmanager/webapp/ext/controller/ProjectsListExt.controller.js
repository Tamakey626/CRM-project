sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension"
], function (ControllerExtension) {
    "use strict";

    return ControllerExtension.extend("projectmanager.ext.controller.ProjectsListExt", {
        override: {
            onAfterRendering: function () {
                var oView = this.base.getView();
                var aActionButtons = oView.findAggregatedObjects(true, function (oControl) {
                    var sId = oControl.getId ? oControl.getId() : "";
                    return sId.includes("DataFieldForAction::HRService.sendRequest") ||
                        sId.includes("DataFieldForAction::HRService.cancelRequest");
                });

                aActionButtons.forEach(function (oBtn) {
                    if (!oBtn._bClearSelectionAttached) {
                        oBtn._bClearSelectionAttached = true;
                        
                        oBtn.attachPress(function () {
                            // Wait 2 seconds for backend to finish
                            setTimeout(function () {
                                var aTables = oView.findAggregatedObjects(true, function(c) {
                                    return c && c.isA && c.isA("sap.ui.mdc.Table");
                                });
                                
                                // Clear selection on all tables found in the List Report tabs
                                aTables.forEach(function(oTable) {
                                    oTable.clearSelection();
                                });
                            }, 2000); 
                        });
                    }
                });
                var oUserModel = oView.getModel("userInfo");
                var oPositionFilter = oView.byId("fe::FilterBar::Projects::FilterField::positionStatus");
                oPositionFilter.setVisible(false);

                if (!oUserModel) {
                    return;
                }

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

                if (oUserModel.getProperty("/isLoaded")) {
                    fnApplyPermissions();
                } else {
                    oUserModel.attachPropertyChange(function (oEvent) {
                        if (oEvent.getParameter("path") === "/isLoaded") {
                            fnApplyPermissions();
                        }
                    });
                }
                var aTabBars = oView.findAggregatedObjects(true, function (oControl) {
                    return oControl.isA("sap.m.IconTabBar");
                });

                if (aTabBars.length > 0) {
                    var oTabBar = aTabBars[0];
                    if (!oTabBar._bSelectAttached) {
                        oTabBar._bSelectAttached = true;
                        oTabBar.attachSelect(function (oEvent) {
                            var sSelectedKey = oEvent.getParameter("key");
                            

                            // Replace with your exact app ID and ListReport view ID
                            var oProjectFilter = oView.byId("fe::FilterBar::Projects::FilterField::status");
                            var oPositionFilter = oView.byId("fe::FilterBar::Projects::FilterField::positionStatus");
                            if (oProjectFilter && oPositionFilter) {
                                // Now you have the UI5 object!
                                oProjectFilter.setVisible(false);
                                oPositionFilter.setVisible(false);
                            }

                            console.log("Tab switched to:", sSelectedKey);

                            if (sSelectedKey.includes("ProjectsTab") ) {
                                oProjectFilter.setVisible(true);
                                oPositionFilter.setVisible(false);
                            } else if (sSelectedKey.includes("OpenPositionsTab")) {
                                oProjectFilter.setVisible(false);
                                oPositionFilter.setVisible(true);
                            }
                        });
                    }
                }
            }
        },
        onOpenDashboard: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this.base.getView());
            oRouter.navTo("OpenPositionsDashboard");
        }
    });
});