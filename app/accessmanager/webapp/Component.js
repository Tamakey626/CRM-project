sap.ui.define([
    "sap/fe/core/AppComponent",
    "sap/ui/core/service/ServiceFactoryRegistry",
    "sap/ui/core/service/ServiceFactory",
    "sap/ui/model/json/JSONModel"
], function (AppComponent, ServiceFactoryRegistry, ServiceFactory, JSONModel) {
    "use strict";

    sap.ui.loader.config({
        paths: {
            "com/company/common": "/common"
        }
    });

    function registerMock(sName, oMethods) {
        if (ServiceFactoryRegistry.get(sName)) {
            return;
        }
        var oInstance = Object.assign({
            getInterface : function () { return this; },
            destroy      : function () {}
        }, oMethods);

        ServiceFactoryRegistry.register(
            sName,
            new (ServiceFactory.extend(sName + ".Mock", {
                createInstance : function () { return Promise.resolve(oInstance); }
            }))()
        );
    }

    registerMock("sap.ushell.ui5service.ShellUIService", {
        storeInnerAppStateAsync     : function () { return Promise.resolve(""); },
        getInnerAppStateKey         : function () { return Promise.resolve(""); },
        setTitle                    : function () {},
        setHierarchy                : function () {},
        setRelatedApps              : function () {},
        registerTitleProvider       : function () {},
        registerRelatedAppsProvider : function () {}
    });

    registerMock("sap.ushell.ui5service.UserInfo", {
        getUser : function () {
            return {
                getFullName : function () { return ""; },
                getEmail    : function () { return ""; },
                getId       : function () { return ""; }
            };
        }
    });

    return AppComponent.extend("accessmanager.Component", {
        metadata : { manifest : "json" },

        init: function () {
            AppComponent.prototype.init.apply(this, arguments);

            sap.ui.require(["com/company/common/uiPageTracker"], function (uiPageTracker) {
                uiPageTracker.init(this.getRouter(), "accessmanager");
            }.bind(this), function (err) {
                console.error("uiPageTracker failed to load in accessmanager:", err);
            });

            var oUserModel = new JSONModel({
                isRM: true,
                canCreate: true,
                isLoaded: false
            });
            this.setModel(oUserModel, "userInfo");

            fetch("/odata/v4/hr/getUserInfo()")
                .then(response => response.json())
                .then(data => {
                    oUserModel.setProperty("/canCreate", !!data.canCreate);
                    oUserModel.setProperty("/isRM", data.isRM);
                    oUserModel.setProperty("/isLoaded", true);
                })
                .catch(err => {
                    console.error("Failed to fetch user permissions:", err);
                    oUserModel.setProperty("/isLoaded", true);
                });
        }
    });
});