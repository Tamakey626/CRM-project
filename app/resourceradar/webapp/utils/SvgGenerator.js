sap.ui.define([], function () {
    "use strict";

    // Predefined gradient color palette for rendering distinct project segments
    const GRADIENT_MAP = {
        "#6366f1": { start: "#818CF8", stop: "#4F46E5" },
        "#10b981": { start: "#34D399", stop: "#059669" },
        "#f59e0b": { start: "#FBBF24", stop: "#D97706" },
        "#0ea5e9": { start: "#38BDF8", stop: "#0284C7" },
        "#ec4899": { start: "#F472B6", stop: "#DB2777" },
        "#8b5cf6": { start: "#A78BFA", stop: "#7C3AED" },
        "#14b8a6": { start: "#2DD4BF", stop: "#0D9488" },
        "#5c8a8a": { start: "#7ea4a4", stop: "#4a7c59" }
    };

    // Helper to resolve gradient configuration from a base hex color
    function getGradient(hexColor) {
        if (!hexColor) return { start: "#818CF8", stop: "#4F46E5" };
        const key = hexColor.toLowerCase();
        if (GRADIENT_MAP[key]) return GRADIENT_MAP[key];
        return { start: hexColor, stop: hexColor };
    }

    return {
        // Generate a 6-month stacked bar chart SVG showing FTE distribution across projects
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

            // Aggregate FTE and hour totals for each individual month column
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

            // Determine maximum Y-axis value dynamically based on highest FTE sum
            const maxFteVal = Math.max(...aMonthsBreakdown.map(m => m.totalFte), 1.25);
            const getY = (fteVal) => marginTop + chartHeight - (fteVal / maxFteVal) * chartHeight;

            const projNames = Object.keys(mProjectColors);
            
            // Build SVG definitions for shadows and project-specific gradients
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
            svgDefs += `</defs>`;

            const yNorm = getY(1.0);
            const yHalf = getY(0.5);

            // Draw horizontal threshold lines indicating 0.5 and 1.0 FTE boundaries
            let gridHtml = `
                <line x1="${marginLeft}" y1="${yHalf}" x2="${width - marginRight}" y2="${yHalf}" stroke="#E5E7EB" stroke-dasharray="3,3" stroke-width="1"/>
                <text x="${marginLeft - 6}" y="${yHalf + 3}" text-anchor="end" fill="#9CA3AF" font-size="10" font-family="Inter, sans-serif">0.5</text>

                <line x1="${marginLeft}" y1="${yNorm}" x2="${width - marginRight}" y2="${yNorm}" stroke="#EF4444" stroke-dasharray="4,4" stroke-width="1.5"/>
                <text x="${marginLeft - 6}" y="${yNorm + 3}" text-anchor="end" fill="#EF4444" font-weight="700" font-size="10" font-family="Inter, sans-serif">1.0</text>
            `;

            let barsContent = "";
            let labelsContent = "";

            // Render stacked bars and associated metadata labels for each month
            aMonthsBreakdown.forEach((m, colIdx) => {
                const xCenter = marginLeft + colIdx * colWidth + colWidth / 2;
                const xBar = xCenter - barWidth / 2;
                const totalFte = m.totalFte;

                // Render background empty bar template
                barsContent += `<rect x="${xBar}" y="${marginTop}" width="${barWidth}" height="${chartHeight}" rx="6" fill="#F3F4F6" opacity="0.6"/>`;

                const activeProjs = Object.keys(m.projFte);

                if (totalFte > 0 && activeProjs.length > 0) {
                    const totalBarH = (totalFte / maxFteVal) * chartHeight;
                    const totalBarTopY = marginTop + chartHeight - totalBarH;
                    const clipId = `barClip_${colIdx}`;

                    // Define clip-path for rounded bar corners
                    svgDefs = svgDefs.replace('</defs>', `<clipPath id="${clipId}"><rect x="${xBar}" y="${totalBarTopY}" width="${barWidth}" height="${totalBarH}" rx="6" ry="6"/></clipPath></defs>`);

                    let stackSegmentsHtml = "";
                    let currentY = marginTop + chartHeight;

                    // Iteratively stack individual project segments based on their FTE values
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

                // Render contextual pill summarizing total monthly FTE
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

                // Render axis labels indicating month string and total scheduled hours
                const hrsText = m.totalHours > 0 ? `${Math.round(m.totalHours)}h` : "0h";
                labelsContent += `
                    <text x="${xCenter}" y="${height - 22}" text-anchor="middle" fill="#4B5563" font-weight="700" font-size="11" font-family="Inter, sans-serif">${m.header}</text>
                    <text x="${xCenter}" y="${height - 8}" text-anchor="middle" fill="#9CA3AF" font-weight="500" font-size="10" font-family="Inter, sans-serif">${hrsText}</text>
                `;
            });

            return `<div style="width:100%; overflow:hidden;"><svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}px" xmlns="http://www.w3.org/2000/svg" style="background:#FAFAFA; border-radius:12px; border:1px solid #E5E7EB;">${svgDefs}${gridHtml}${barsContent}${labelsContent}</svg></div>`;
        },

        // Generate an interactive, fully responsive, fluid SVG timeline mapping upcoming ending assignments
        generateTimelineSvg: function (aComingFreeList) {
            aComingFreeList = aComingFreeList || [];

            const SVG_HEIGHT = 220;
            const Y_AXIS = 110; 

            // Initialize timeline boundaries ranging from -30 days to +60 days relative to today
            const NOW = new Date();
            const START_DATE = new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000);
            const END_DATE = new Date(NOW.getTime() + 60 * 24 * 60 * 60 * 1000);
            const TOTAL_MS = END_DATE.getTime() - START_DATE.getTime();

            // Calculate percentage-based placement for the TODAY indicator
            const todayTimePct = (NOW.getTime() - START_DATE.getTime()) / TOTAL_MS;
            const todayCxPct = 5 + (todayTimePct * 90); 

            // Group input timeline events by their shared end dates
            const mGroups = {};
            aComingFreeList.forEach(item => {
                if (!item.endDate) return;
                const d = new Date(item.endDate);
                if (isNaN(d.getTime()) || d < START_DATE || d > END_DATE) return;

                const sDateKey = d.toISOString().split('T')[0];
                if (!mGroups[sDateKey]) {
                    mGroups[sDateKey] = {
                        dateObj: d,
                        dateKey: sDateKey,
                        items: []
                    };
                }
                mGroups[sDateKey].items.push(item);
            });

            const aGroups = Object.values(mGroups).sort((a, b) => a.dateObj - b.dateObj);

            let nodesHtml = "";
            let isTop = true;

            // Render interactive nodes and stems alternating above and below the horizontal axis
            aGroups.forEach(group => {
                const dObj = group.dateObj;
                const timePct = (dObj.getTime() - START_DATE.getTime()) / TOTAL_MS;
                const cxPct = 5 + (timePct * 90); 

                const count = group.items.length;
                const formattedDate = dObj.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
                const hasStale = group.items.some(i => i.isStale);
                const nodeColor = hasStale ? "#D97706" : "#0D9488";

                // Generate contextual label text summarizing node contents
                let labelText = "";
                if (count === 1) {
                    const item = group.items[0];
                    const personParts = (item.person || "").split(" ");
                    const personShort = personParts.length > 1 ? `${personParts[0]} ${personParts[personParts.length - 1][0]}.` : item.person;
                    labelText = `${personShort} (${item.project || ''})`;
                } else {
                    labelText = `${count} people`;
                }

                const textY = isTop ? Y_AXIS - 46 : Y_AXIS + 36;
                const dateY = isTop ? Y_AXIS - 26 : Y_AXIS + 56;
                const lineY2 = isTop ? Y_AXIS - 16 : Y_AXIS + 16;

                nodesHtml += `
                    <g class="timeline-node" data-date="${group.dateKey}" style="cursor: pointer;">
                        <line x1="${cxPct}%" y1="${Y_AXIS}" x2="${cxPct}%" y2="${lineY2}" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="2,2"/>
                        <circle cx="${cxPct}%" cy="${Y_AXIS}" r="${count > 1 ? 8 : 6}" fill="#FFFFFF" stroke="${nodeColor}" stroke-width="${count > 1 ? 3 : 2.5}"/>
                        <circle cx="${cxPct}%" cy="${Y_AXIS}" r="${count > 1 ? 3 : 2}" fill="${nodeColor}"/>
                        <text x="${cxPct}%" y="${textY}" text-anchor="middle" font-family="Inter, -apple-system, sans-serif" font-size="11px" font-weight="700" fill="#0F172A">${labelText}</text>
                        <text x="${cxPct}%" y="${dateY}" text-anchor="middle" font-family="Inter, -apple-system, sans-serif" font-size="10px" font-weight="500" fill="#64748B">${formattedDate}</text>
                    </g>`;
                isTop = !isTop;
            });

            return `<div id="timelineContainer" style="width: 100%; overflow: hidden; border-radius: 12px; border: 1px solid #E2E8F0; background: #FFFFFF; box-shadow: 0 1px 3px rgba(0,0,0,0.02); margin-bottom: 24px;">
                <svg width="100%" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="display: block;">
                    <style>
                        .timeline-node circle { transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1); }
                        .timeline-node:hover circle:first-of-type { r: 10; fill: #F0FDF4; stroke: #059669; stroke-width: 3; }
                        .timeline-node:hover text:first-of-type { fill: #059669; font-size: 12px; }
                    </style>

                    <!-- Render structural horizontal axis establishing baseline -->
                    <line x1="0" y1="${Y_AXIS}" x2="100%" y2="${Y_AXIS}" stroke="#E2E8F0" stroke-width="2" stroke-linecap="round"/>

                    <!-- Render prominent visual marker for current date -->
                    <line x1="${todayCxPct}%" y1="38" x2="${todayCxPct}%" y2="${SVG_HEIGHT - 38}" stroke="#0D9488" stroke-width="1.5" stroke-dasharray="4,3"/>
                    <rect x="${todayCxPct}%" y="14" width="60" height="20" rx="10" fill="#CCFBF1" transform="translate(-30, 0)"/>
                    <text x="${todayCxPct}%" y="28" text-anchor="middle" font-family="Inter, -apple-system, sans-serif" font-size="10px" font-weight="800" fill="#0F766E" letter-spacing="0.5px">TODAY</text>

                    ${nodesHtml}

                    <!-- Render static boundary indicators at 30 days past and 60 days forward -->
                    <text x="2%" y="${SVG_HEIGHT - 12}" text-anchor="start" fill="#94A3B8" font-size="10px" font-weight="700" font-family="Inter, -apple-system, sans-serif" letter-spacing="0.5px">30 DAYS AGO</text>
                    <text x="98%" y="${SVG_HEIGHT - 12}" text-anchor="end" fill="#94A3B8" font-size="10px" font-weight="700" font-family="Inter, -apple-system, sans-serif" letter-spacing="0.5px">60 DAYS AHEAD</text>
                </svg>
            </div>`;
        }
    };
});