sap.ui.define([], function () {
    /* global XMLHttpRequest */
    "use strict";
    let currentPage = "unknown";
    let patched = false;

    function patchXHR() {
        if (patched) return;
        patched = true;

        const origOpen = XMLHttpRequest.prototype.open;
        const origSend = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function (...args) {
            this._uiPageUrl = args[1]; // Сохраняем URL для отладки при необходимости
            return origOpen.apply(this, args);
        };

        XMLHttpRequest.prototype.send = function (...args) {
            try {
                // Заголовок устанавливается строго ПОСЛЕ open(), но ПЕРЕД send()
                this.setRequestHeader("X-UI-Page", currentPage);
            } catch {
                // Игнорируем ошибки, если запрос уже отправлен или не поддерживает заголовки
            }
            return origSend.apply(this, args);
        };
    }

    function init(oRouter, sAppId) {
        patchXHR();
        currentPage = sAppId;
        if (oRouter) {
            oRouter.attachRouteMatched(function (oEvent) {
                currentPage = `${sAppId}/${oEvent.getParameter("name")}`;
            });
        }
    }

    return { init };
});