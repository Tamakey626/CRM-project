sap.ui.define([], function () {
    "use strict";

    return {
        formatDate: function (vDate) {
            if (!vDate) return "";
            const d = new Date(vDate);
            if (isNaN(d.getTime())) return String(vDate);
            const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${d.getDate()} ${mNames[d.getMonth()]} ${d.getFullYear()}`;
        },

        /**
         * Преобразует системные ключи в красивые названия
         */
        formatUntilSource: function (sSource) {
            if (!sSource) return "";
            switch (sSource) {
                case "declared":
                    return "Declared End Date";
                case "declared-stale":
                    return "Declared (Stale)";
                case "estimated-from-load":
                    return "Estimated from Load";
                default:
                    return sSource.replace(/-/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
            }
        }
    };
});