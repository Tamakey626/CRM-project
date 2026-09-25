function formatSheetLabel(link) {
    if (!link) return null;
    const match = String(link).match(/\/spreadsheets\/d\/([\w-]+)/);
    if (!match) return link;

    const id = match[1];
    const shortId = id.length > 16 ? `${id.slice(0, 8)}…${id.slice(-6)}` : id;
    return `spreadsheets/${shortId}`;
}

module.exports = { formatSheetLabel };
