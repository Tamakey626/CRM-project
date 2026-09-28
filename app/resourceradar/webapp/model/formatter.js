sap.ui.define([], function () {
    "use strict";

    return {
        // Parse ISO date strings or Date objects into human-readable format (e.g. '15 Jun 2026')
        formatDate: function (vDate) {
            if (!vDate) return "";
            const d = new Date(vDate);
            if (isNaN(d.getTime())) return String(vDate);
            const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            return `${d.getDate()} ${mNames[d.getMonth()]} ${d.getFullYear()}`;
        },

        // Map technical status codes to stylized UI badge labels
        formatUntilSource: function (sSource) {
            if (!sSource) return "";
            switch (sSource) {
                case "declared":
                    return "PM SET IT";
                case "declared-stale":
                    return "PM DATE IS STALE";
                case "estimated-from-load":
                    return "ESTIMATED FROM LOAD";
                default:
                    return sSource.replace(/-/g, " ").toUpperCase();
            }
        },

        // Transform strict 'YYYY-MM' strings into compact UI representations (e.g. 'Jan 26')
        formatLastBookedMonth: function (sMonth) {
            if (!sMonth) return "";
            const sStr = String(sMonth).trim();
            if (sStr.length >= 7 && sStr.includes("-")) {
                const parts = sStr.split("-");
                const mIdx = parseInt(parts[1], 10) - 1;
                const mNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
                const yearShort = parts[0].slice(-2);
                if (mIdx >= 0 && mIdx < 12) {
                    return `${mNames[mIdx]} ${yearShort}`;
                }
            }
            return sMonth;
        }
    };
});