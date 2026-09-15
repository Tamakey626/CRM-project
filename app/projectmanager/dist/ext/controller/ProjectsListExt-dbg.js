sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension"
], function (ControllerExtension) {
    "use strict";

    return ControllerExtension.extend("projectmanager.ext.controller.ProjectsListExt", {

        onOpenDashboard: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this.base.getView());
            oRouter.navTo("OpenPositionsDashboard");
        },

        override: {
            onInit: function () {
                var oView = this.base.getView();
                var iAttempts = 0;
                var sViewId = oView.getId();

                var iTimer = setInterval(function () {
                    iAttempts++;
                    var oProjectTable = sap.ui.getCore().byId(sViewId + "--fe::table::ProjectsTab::LineItem") ||
                        sap.ui.getCore().byId(sViewId + "--fe::table::Projects::LineItem");
                    var aTables = oProjectTable ? [oProjectTable] : oView.findAggregatedObjects(true, function (oControl) {
                        return oControl.isA("sap.ui.mdc.Table");
                    });

                    if (aTables.length > 0) {
                        clearInterval(iTimer);

                        var fnCheckSelection = function () {
                            var bHasSelection = aTables.some(function (oTable) {
                                return oTable.getSelectedContexts().length > 0;
                            });

                            var oCreateButton = sap.ui.getCore().byId(sViewId + "--fe::table::ProjectsTab::LineItem::StandardAction::Create") ||
                                sap.ui.getCore().byId(sViewId + "--fe::table::Projects::LineItem::StandardAction::Create");
                            var aCreateButtons = oCreateButton ? [oCreateButton] : oView.findAggregatedObjects(true, function (oControl) {
                                var sId = oControl.getId ? oControl.getId() : "";
                                return sId.includes("StandardAction::Create") &&
                                    typeof oControl.setEnabled === "function";
                            });

                            aCreateButtons.forEach(function (oButton) {
                                oButton.setEnabled(!bHasSelection);
                            });
                        };

                        aTables.forEach(function (oTable) {
                            if (!oTable._bCreateSelectionAttached) {
                                oTable._bCreateSelectionAttached = true;
                                oTable.attachSelectionChange(fnCheckSelection);
                            }
                        });

                        fnCheckSelection();

                    } else if (iAttempts > 30) {
                        clearInterval(iTimer);
                    }
                }.bind(this), 500);
            }
        }
    });
});