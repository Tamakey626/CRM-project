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

    const _originalFetch = window.fetch;
    window.fetch = function (input, init = {}) {
        const currentHash = window.location.hash || "unknown";
        init.headers = {
            ...(init.headers || {}),
            "X-UI-Page": currentHash
        };
        return _originalFetch(input, init);
    };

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

    return AppComponent.extend("projectmanager.Component", {
        metadata : { manifest : "json" },

        init: function () {
            AppComponent.prototype.init.apply(this, arguments);

            sap.ui.require(["com/company/common/uiPageTracker"], function (uiPageTracker) {
                uiPageTracker.init(this.getRouter(), "projectmanager");
            }.bind(this), function (err) {
                console.error("uiPageTracker failed to load in projectmanager:", err);
            });

            var oUserModel = new JSONModel({
                isRM: true,
                isDM: false,
                canCreate: true,
                isLoaded: false
            });

            this.setModel(oUserModel, "userInfo");

            var iSelectionTimer = setInterval(function () {
                var oTable = sap.ui.getCore().byId("projectmanager::ProjectsList--fe::table::ProjectsTab::LineItem");
                var oCreateButton = sap.ui.getCore().byId("projectmanager::ProjectsList--fe::table::ProjectsTab::LineItem::StandardAction::Create");

                if (!oTable || !oCreateButton) {
                    return;
                }

                clearInterval(iSelectionTimer);
                var fnUpdateCreateButton = function () {
                    oCreateButton.setEnabled(oTable.getSelectedContexts().length === 0);
                };

                oTable.attachSelectionChange(fnUpdateCreateButton);
                fnUpdateCreateButton();
            }, 500);

            fetch("/odata/v4/hr/getUserInfo()")
                .then(response => response.json())
                .then(data => {
                    oUserModel.setProperty("/canCreate", !!data.canCreate);
                    oUserModel.setProperty("/isRM", data.isRM);
                    oUserModel.setProperty("/isDM", !!data.isDM);
                    oUserModel.setProperty("/isLoaded", true);
                })
                .catch(err => {
                    logToBackend('error', 'ui', 'Failed to fetch user permissions', {
                        reason: err.message
                    });
                    oUserModel.setProperty("/isLoaded", true);
                });
        }
    });
});

function logToBackend(level, tag, message, details) {
    fetch('/api/client-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, tag, message, ...details })
    }).catch(() => {});
}