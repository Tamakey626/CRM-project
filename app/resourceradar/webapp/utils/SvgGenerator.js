sap.ui.define([], function () {
    "use strict";

    // Сочные парные оттенки для SVG-градиентов (Top -> Bottom)
    const GRADIENT_MAP = {
        "#6366f1": { start: "#818CF8", stop: "#4F46E5" }, // Indigo
        "#10b981": { start: "#34D399", stop: "#059669" }, // Emerald
        "#f59e0b": { start: "#FBBF24", stop: "#D97706" }, // Amber
        "#0ea5e9": { start: "#38BDF8", stop: "#0284C7" }, // Sky Blue
        "#ec4899": { start: "#F472B6", stop: "#DB2777" }, // Rose
        "#8b5cf6": { start: "#A78BFA", stop: "#7C3AED" }, // Violet
        "#14b8a6": { start: "#2DD4BF", stop: "#0D9488" }, // Teal
        "#5c8a8a": { start: "#7ea4a4", stop: "#4a7c59" }  // Classic Muted Teal
    };

    function getGradient(hexColor) {
        if (!hexColor) return { start: "#818CF8", stop: "#4F46E5" };
        const key = hexColor.toLowerCase();
        if (GRADIENT_MAP[key]) return GRADIENT_MAP[key];
        return { start: hexColor, stop: hexColor };
    }

    return {
        /**
         * Обновленный генератор графика загрузки сотрудника (Gradients, Curved Stacked Bars & Pill Alerts)
         */
        generateEmployeeChartSvg: function (aAssignments, aMonthHeaders, aMonthKeys, mProjectColors) {
            aAssignments = aAssignments || [];
            aMonthHeaders = aMonthHeaders || [];
            aMonthKeys = aMonthKeys || [];
            mProjectColors = mProjectColors || {};

            const width = 540;
            const height = 220;
            const marginTop = 40;
            const marginBottom = 40;
            const marginLeft = 35;
            const marginRight = 20;

            const chartWidth = width - marginLeft - marginRight;
            const chartHeight = height - marginTop - marginBottom;

            const numMonths = aMonthKeys.length || 6;
            const colWidth = chartWidth / numMonths;
            const barWidth = Math.min(colWidth * 0.52, 38);

            // 1. Сбор данных по месяцам
            const aMonthsBreakdown = aMonthKeys.map((sKey, idx) => {
                const mProjFte = {};
                let totalFte = 0;
                let totalHours = 0;

                aAssignments.forEach(alloc => {
                    const monthData = (alloc.months || []).find(m => m.monthLabel === sKey);
                    if (monthData) {
                        const projName = alloc.project || "Project";
                        const fte = Number(monthData.fte) || 0;
                        if (fte > 0) {
                            mProjFte[projName] = (mProjFte[projName] || 0) + fte;
                        }
                        totalFte += fte;
                        totalHours += Number(monthData.workedPlanH) || 0;
                    }
                });

                return { 
                    header: aMonthHeaders[idx] || sKey, 
                    totalFte, 
                    totalHours, 
                    projFte: mProjFte 
                };
            });

            const maxFteVal = Math.max(...aMonthsBreakdown.map(m => m.totalFte), 1.25);
            const getY = (fteVal) => marginTop + chartHeight - (fteVal / maxFteVal) * chartHeight;

            // 2. Градиенты и тени в SVG Defs
            const projNames = Object.keys(mProjectColors);
            let svgDefs = `<defs>
                <filter id="shadow" x="-5%" y="-5%" width="110%" height="110%">
                    <feDropShadow dx="0" dy="2" stdDeviation="2" flood-opacity="0.08"/>
                </filter>`;

            projNames.forEach((projName, i) => {
                const color = mProjectColors[projName];
                const grad = getGradient(color);
                svgDefs += `
                    <linearGradient id="projGrad_${i}" x1="0%" y1="0%" x2="0%" y2="100%">
                        <stop offset="0%" stop-color="${grad.start}" />
                        <stop offset="100%" stop-color="${grad.stop}" />
                    </linearGradient>`;
            });

            // 3. Сетка Y и Линия нормы 1.0 FTE
            const yNorm = getY(1.0);
            const yHalf = getY(0.5);

            let gridHtml = `
                <!-- Сетка 0.5 FTE -->
                <line x1="${marginLeft}" y1="${yHalf}" x2="${width - marginRight}" y2="${yHalf}" stroke="#E5E7EB" stroke-dasharray="3,3" stroke-width="1"/>
                <text x="${marginLeft - 6}" y="${yHalf + 3}" text-anchor="end" fill="#9CA3AF" font-size="10" font-family="Inter, sans-serif">0.5</text>

                <!-- Линия нормы 1.0 FTE без перекрывающего блока -->
                <line x1="${marginLeft}" y1="${yNorm}" x2="${width - marginRight}" y2="${yNorm}" stroke="#EF4444" stroke-dasharray="4,4" stroke-width="1.5"/>
                <text x="${marginLeft - 6}" y="${yNorm + 3}" text-anchor="end" fill="#EF4444" font-weight="700" font-size="10" font-family="Inter, sans-serif">1.0</text>
            `;

            // 4. Отрисовка столбцов и подписей
            let barsContent = "";
            let labelsContent = "";

            aMonthsBreakdown.forEach((m, colIdx) => {
                const xCenter = marginLeft + colIdx * colWidth + colWidth / 2;
                const xBar = xCenter - barWidth / 2;
                const totalFte = m.totalFte;

                // Серый фоновый трек
                barsContent += `<rect x="${xBar}" y="${marginTop}" width="${barWidth}" height="${chartHeight}" rx="6" fill="#F3F4F6" opacity="0.6"/>`;

                const activeProjs = Object.keys(m.projFte);

                if (totalFte > 0 && activeProjs.length > 0) {
                    const totalBarH = (totalFte / maxFteVal) * chartHeight;
                    const totalBarTopY = marginTop + chartHeight - totalBarH;
                    const clipId = `barClip_${colIdx}`;

                    svgDefs += `<clipPath id="${clipId}"><rect x="${xBar}" y="${totalBarTopY}" width="${barWidth}" height="${totalBarH}" rx="6" ry="6"/></clipPath>`;

                    let stackSegmentsHtml = "";
                    let currentY = marginTop + chartHeight;

                    activeProjs.forEach((projName) => {
                        const fte = m.projFte[projName];
                        const barH = (fte / maxFteVal) * chartHeight;
                        const segY = currentY - barH;

                        const projIdx = projNames.indexOf(projName);
                        const fillAttr = projIdx >= 0 ? `url(#projGrad_${projIdx})` : (mProjectColors[projName] || "#6366f1");

                        stackSegmentsHtml += `
                            <rect x="${xBar}" y="${segY}" width="${barWidth}" height="${barH + 0.5}" 
                                  fill="${fillAttr}" stroke="#ffffff" stroke-width="0.5">
                                <title>${fte.toFixed(1)} FTE in ${projName}</title>
                            </rect>`;
                        currentY = segY;
                    });

                    barsContent += `<g clip-path="url(#${clipId})" filter="url(#shadow)">${stackSegmentsHtml}</g>`;
                }

                // Бейдж суммарного FTE (Pill Alert)
                const isOver = totalFte > 1.001;
                const fteValStr = totalFte > 0 ? totalFte.toFixed(1) : "0.0";
                const pillBg = isOver ? "#FEE2E2" : (totalFte > 0 ? "#E0E7FF" : "#F3F4F6");
                const pillTextColor = isOver ? "#DC2626" : (totalFte > 0 ? "#4338CA" : "#9CA3AF");
                
                const topBarY = totalFte > 0 ? (marginTop + chartHeight - (totalFte / maxFteVal) * chartHeight) : (marginTop + chartHeight);
                const pillY = Math.min(topBarY - 20, marginTop + chartHeight - 20);

                barsContent += `
                    <g transform="translate(${xCenter - 18}, ${pillY})">
                        <rect width="36" height="16" rx="8" fill="${pillBg}"/>
                        <text x="18" y="11" text-anchor="middle" fill="${pillTextColor}" font-weight="700" font-size="10" font-family="Inter, sans-serif">${fteValStr}</text>
                    </g>
                `;

                // Подписи под столбцом
                const hrsText = m.totalHours > 0 ? `${Math.round(m.totalHours)}h` : "0h";
                labelsContent += `
                    <text x="${xCenter}" y="${height - 22}" text-anchor="middle" fill="#4B5563" font-weight="700" font-size="11" font-family="Inter, sans-serif">${m.header}</text>
                    <text x="${xCenter}" y="${height - 8}" text-anchor="middle" fill="#9CA3AF" font-weight="500" font-size="10" font-family="Inter, sans-serif">${hrsText}</text>
                `;
            });

            svgDefs += `</defs>`;

            return `<div style="width:100%; overflow:hidden;"><svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}px" xmlns="http://www.w3.org/2000/svg" style="background:#FAFAFA; border-radius:12px; border:1px solid #E5E7EB;">${svgDefs}${gridHtml}${barsContent}${labelsContent}</svg></div>`;
        },

        /**
         * Полностью сохраненная логика генерации таймлайна для вкладки Coming Free
         */
        generateTimelineSvg: function (aComingFreeList) {
            const NOW = new Date();
            const START_DATE = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
            const END_DATE = new Date(NOW.getTime() + 60 * 24 * 60 * 60 * 1000);
            const TOTAL_MS = END_DATE.getTime() - START_DATE.getTime();

            const SVG_WIDTH = 1200;
            const SVG_HEIGHT = 170;
            const Y_AXIS = 95;
            const PADDING_LEFT = 100;
            const PADDING_RIGHT = 120;
            const USABLE_WIDTH = SVG_WIDTH - PADDING_LEFT - PADDING_RIGHT;

            const todayPct = ((NOW.getTime() - START_DATE.getTime()) / TOTAL_MS) * 100;
            const todayX = PADDING_LEFT + (todayPct * USABLE_WIDTH) / 100;

            const mGroups = {};
            (aComingFreeList || []).forEach(item => {
                if (!item.endDate) return;
                const dObj = new Date(item.endDate);
                if (isNaN(dObj.getTime()) || dObj < START_DATE || dObj > END_DATE) return;
                
                const dStr = dObj.toISOString().split('T')[0];
                if (!mGroups[dStr]) mGroups[dStr] = { date: dObj, dateStr: dStr, items: [] };
                mGroups[dStr].items.push(item);
            });

            let nodeElementsHtml = "";
            let isTop = true;

            Object.values(mGroups).forEach(group => {
                const timeDiff = group.date.getTime() - START_DATE.getTime();
                const pct = Math.max(0, Math.min(100, (timeDiff / TOTAL_MS) * 100));
                const cx = PADDING_LEFT + (pct * USABLE_WIDTH) / 100;

                const isPast = group.date < NOW;
                const circleColor = isPast ? "#b08535" : "#5c8a8a";
                const count = group.items.length;
                const labelText = count === 1 ? group.items[0].person : `${count} people`;
                
                const formattedDate = group.date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
                const textY = isTop ? Y_AXIS - 38 : Y_AXIS + 32;
                const dateY = isTop ? Y_AXIS - 20 : Y_AXIS + 48;
                const lineY2 = isTop ? Y_AXIS - 10 : Y_AXIS + 10;

                nodeElementsHtml += `
                  <g class="timeline-node" data-date="${group.dateStr}" style="cursor: pointer;">
                      <line x1="${cx}" y1="${Y_AXIS}" x2="${cx}" y2="${lineY2}" stroke="#ccc" stroke-width="1" />
                      <circle cx="${cx}" cy="${Y_AXIS}" r="6" fill="${circleColor}" stroke="#fff" stroke-width="2" />
                      <text x="${cx}" y="${textY}" text-anchor="middle" font-family="sans-serif" font-size="12px" font-weight="bold" fill="#333">${labelText}</text>
                      <text x="${cx}" y="${dateY}" text-anchor="middle" font-family="sans-serif" font-size="11px" fill="#777">${formattedDate}</text>
                  </g>`;
                isTop = !isTop;
            });

            return `<div id="timelineDragBox" onpointerdown="window._initTimelineDrag(event)" style="overflow-x: auto; width: 100%; cursor: grab; user-select: none; -webkit-user-select: none; touch-action: pan-y;">
                        <svg width="${SVG_WIDTH}px" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="background:#fafafa; border-radius:8px; min-width:${SVG_WIDTH}px;">
                            <style>
                                ::-webkit-scrollbar { display: none !important; }
                                * { scrollbar-width: none !important; -ms-overflow-style: none !important; }
                                .timeline-node circle { transition: all 0.2s ease; }
                                .timeline-node:hover circle { r: 9; fill: #0a6ed1; }
                                .timeline-node:hover text { fill: #0a6ed1; }
                            </style>
                            <line x1="20" y1="${Y_AXIS}" x2="${SVG_WIDTH - 20}" y2="${Y_AXIS}" stroke="#d0d0d0" stroke-width="2" />
                            <line x1="${todayX}" y1="20" x2="${todayX}" y2="${SVG_HEIGHT - 20}" stroke="#5c8a8a" stroke-width="2" stroke-dasharray="4" />
                            <text x="${todayX}" y="15" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="bold" fill="#5c8a8a">TODAY</text>
                            ${nodeElementsHtml}
                        </svg>
                    </div>`;
        }
    };
});