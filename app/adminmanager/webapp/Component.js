sap.ui.define([
    "sap/fe/core/AppComponent"
], function (AppComponent) {
    "use strict";

    sap.ui.loader.config({
        paths: {
            "com/company/common": "/common"
        }
    });

    return AppComponent.extend("adminmanager.Component", {
        metadata: {
            manifest: "json"
        },

        init: function () {
            AppComponent.prototype.init.apply(this, arguments);

            sap.ui.require(["com/company/common/uiPageTracker"], function (uiPageTracker) {
                uiPageTracker.init(this.getRouter(), "adminmanager");
            }.bind(this), function (err) {
                console.error("uiPageTracker failed to load in adminmanager:", err);
            });
        }
    });
});