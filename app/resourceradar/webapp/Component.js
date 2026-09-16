sap.ui.define([
    "sap/ui/core/UIComponent"
], function (UIComponent) {
    "use strict";

    sap.ui.loader.config({
        paths: {
            "com/company/common": "/common"
        }
    });

    return UIComponent.extend("my.hrms.resourceradar.Component", {
        metadata: {
            manifest: "json",
            interfaces: [
                "sap.ui.core.IAsyncContentCreation"
            ]
        },

        init: function () {
            UIComponent.prototype.init.apply(this, arguments);
            this.getRouter().initialize();

            sap.ui.require(["com/company/common/uiPageTracker"], function (uiPageTracker) {
                uiPageTracker.init(this.getRouter(), "resourceradar");
            }.bind(this), function (err) {
                console.error("uiPageTracker failed to load:", err);
            });
        }
    });
});