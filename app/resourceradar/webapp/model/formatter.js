sap.ui.define([], function () {
    "use strict";

    return {
        // Подсветка FTE в таблице
        fteState: function (fFte) {
            if (!fFte) {
                return "None";
            }
            return fFte > 1.0 ? "Error" : "Success";
        },

        fteIcon: function (fFte) {
            return fFte > 1.0 ? "sap-icon://alert" : "";
        },

        // Форматирование статуса дат
        dateStatusState: function (bHasNoEndDate) {
            return bHasNoEndDate ? "Warning" : "Information";
        }
    };
});