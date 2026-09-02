sap.ui.define([], function () {
  "use strict";

  return {
    // Generates an SVG bar chart HTML string for an employee's monthly FTE allocations across projects.
    generateEmployeeChartSvg: function (
      oEmpData,
      aMonthHeaders,
      aMonthKeys,
      mProjectColors
    ) {
      const SVG_WIDTH = 480;
      const SVG_HEIGHT = 195;
      const BASE_Y = 125;
      const NORM_HEIGHT = 70;
      const NORM_Y = BASE_Y - NORM_HEIGHT;

      const aRawAllocs = oEmpData.rawAllocations || [];

      const aMonthsBreakdown = aMonthKeys.map((sKey, idx) => {
        const mProjFte = {};
        let totalFte = 0;
        let totalHours = 0;

        aRawAllocs.forEach((alloc) => {
          if (alloc.yearMonth === sKey) {
            const projName =
              alloc.project && alloc.project.name
                ? alloc.project.name
                : "Project";
            const fte = Number(alloc.fte) || 0;
            const hrs = Number(alloc.bookedHours) || 0;
            mProjFte[projName] = (mProjFte[projName] || 0) + fte;
            totalFte += fte;
            totalHours += hrs;
          }
        });

        return {
          header: aMonthHeaders[idx],
          totalFte: totalFte,
          totalHours: totalHours,
          projFte: mProjFte,
        };
      });

      let barsContent = "";
      let labelsContent = "";

      const colWidth = 55;
      const spacing = (SVG_WIDTH - 10 - 6 * colWidth) / 5;

      aMonthsBreakdown.forEach((m, i) => {
        const cx = 5 + i * (colWidth + spacing);
        const xCenter = cx + colWidth / 2;

        let currentY = BASE_Y;
        Object.keys(m.projFte).forEach((projName) => {
          const fte = m.projFte[projName];
          if (fte <= 0) return;
          const barH = fte * NORM_HEIGHT;
          currentY -= barH;
          const color = mProjectColors[projName] || "#5c8a8a";

          barsContent += `
            <rect x="${cx}" y="${currentY}" width="${colWidth}" height="${barH}" fill="${color}" rx="2" ry="2" />
          `;
        });

        const fteVal =
          m.totalFte > 0 ? parseFloat(m.totalFte.toFixed(1)) : "0";
        const fteColor = m.totalFte > 1.0 ? "#d9381e" : "#555";
        const fteWeight = m.totalFte > 1.0 ? "bold" : "normal";
        const hrsText =
          m.totalHours > 0 ? `${Math.round(m.totalHours)}h` : "0h";

        labelsContent += `
          <text x="${xCenter}" y="${BASE_Y + 16}" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="bold" fill="#666">${m.header}</text>
          <text x="${xCenter}" y="${BASE_Y + 31}" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="${fteWeight}" fill="${fteColor}">${fteVal}</text>
          <text x="${xCenter}" y="${BASE_Y + 45}" text-anchor="middle" font-family="sans-serif" font-size="10px" fill="#888">${hrsText}</text>
        `;
      });

      const dashedLineContent = `
        <line x1="5" y1="${NORM_Y}" x2="${SVG_WIDTH - 5}" y2="${NORM_Y}" stroke="#ffffff" stroke-width="2" stroke-dasharray="4,3" style="filter: drop-shadow(0px 1px 1px rgba(0,0,0,0.3));" />
      `;

      const svgContent = barsContent + dashedLineContent + labelsContent;

      return `
        <div style="width:100%; overflow:hidden;">
            <svg viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}" width="100%" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="background:transparent;">
                ${svgContent}
            </svg>
        </div>
      `;
    },

    // Generates an interactive SVG timeline HTML string for upcoming project end dates within a bounded window.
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

      const todayPct =
        ((NOW.getTime() - START_DATE.getTime()) / TOTAL_MS) * 100;
      const todayX = PADDING_LEFT + (todayPct * USABLE_WIDTH) / 100;

      const mGroups = {};
      (aComingFreeList || []).forEach((item) => {
        if (!item.untilDate) return;
        const dObj = new Date(item.untilDate);
        if (isNaN(dObj.getTime())) return;

        if (dObj < START_DATE || dObj > END_DATE) return;

        const dStr = item.untilFormatted || item.lastMonth;
        if (!mGroups[dStr]) {
          mGroups[dStr] = {
            date: dObj,
            dateStr: dStr,
            items: [],
          };
        }
        mGroups[dStr].items.push(item);
      });

      let nodeElementsHtml = "";
      let isTop = true;

      Object.values(mGroups).forEach((group) => {
        const timeDiff = group.date.getTime() - START_DATE.getTime();
        const pct = Math.max(0, Math.min(100, (timeDiff / TOTAL_MS) * 100));
        const cx = PADDING_LEFT + (pct * USABLE_WIDTH) / 100;

        const isPast = group.date < NOW;
        const circleColor = isPast ? "#b08535" : "#5c8a8a";
        const count = group.items.length;

        const labelText =
          count === 1 ? group.items[0].personName : `${count} people`;

        const formattedDate = group.date.toLocaleDateString("en-GB", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });

        const textY = isTop ? Y_AXIS - 38 : Y_AXIS + 32;
        const dateY = isTop ? Y_AXIS - 20 : Y_AXIS + 48;
        const lineY2 = isTop ? Y_AXIS - 10 : Y_AXIS + 10;

        nodeElementsHtml += `
          <g class="timeline-node" data-date="${group.dateStr}" style="cursor: pointer;">
              <line x1="${cx}" y1="${Y_AXIS}" x2="${cx}" y2="${lineY2}" stroke="#ccc" stroke-width="1" />
              <circle cx="${cx}" cy="${Y_AXIS}" r="6" fill="${circleColor}" stroke="#fff" stroke-width="2" />
              <text x="${cx}" y="${textY}" text-anchor="middle" font-family="sans-serif" font-size="12px" font-weight="bold" fill="#333">${labelText}</text>
              <text x="${cx}" y="${dateY}" text-anchor="middle" font-family="sans-serif" font-size="11px" fill="#777">${formattedDate}</text>
          </g>
        `;

        isTop = !isTop;
      });

      return `
        <div id="timelineDragBox" onpointerdown="window._initTimelineDrag(event)" style="overflow-x: auto; width: 100%; cursor: grab; user-select: none; -webkit-user-select: none; touch-action: pan-y;">
            <svg width="${SVG_WIDTH}px" height="${SVG_HEIGHT}px" xmlns="http://www.w3.org/2000/svg" style="background:#fafafa; border-radius:8px; min-width:${SVG_WIDTH}px;">
                <style>
                    ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
                    * { scrollbar-width: none !important; -ms-overflow-style: none !important; }

                    .timeline-node circle { transition: all 0.2s ease; }
                    .timeline-node:hover circle { r: 9; fill: #0a6ed1; }
                    .timeline-node:hover text { fill: #0a6ed1; }
                </style>

                <line x1="20" y1="${Y_AXIS}" x2="${SVG_WIDTH - 20}" y2="${Y_AXIS}" stroke="#d0d0d0" stroke-width="2" />
                <line x1="${todayX}" y1="20" x2="${todayX}" y2="${SVG_HEIGHT - 20}" stroke="#5c8a8a" stroke-width="2" stroke-dasharray="4" />
                <text x="${todayX}" y="15" text-anchor="middle" font-family="sans-serif" font-size="11px" font-weight="bold" fill="#5c8a8a">TODAY</text>
                <text x="20" y="${SVG_HEIGHT - 10}" font-family="sans-serif" font-size="10px" fill="#aaa">30 DAYS AGO</text>
                <text x="${SVG_WIDTH - 110}" y="${SVG_HEIGHT - 10}" font-family="sans-serif" font-size="10px" fill="#aaa">60 DAYS AHEAD</text>
                ${nodeElementsHtml}
            </svg>
        </div>
      `;
    },
  };
});