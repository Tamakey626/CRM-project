sap.ui.define([
    "sap/ui/core/mvc/ControllerExtension"
], function (ControllerExtension) {
    "use strict";

    return ControllerExtension.extend("projectmanager.ext.controller.OpenPositionsListExt", {

        onBackToProjects: function () {
            var oRouter = sap.ui.core.UIComponent.getRouterFor(this.base.getView());
            oRouter.navTo("ProjectsList");
        }

    });
});
