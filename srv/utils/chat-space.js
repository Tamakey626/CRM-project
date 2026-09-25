function parseChatSpaceId(input) {
    if (!input) return null;
    const value = String(input).trim();

    const match = value.match(/(?:^|\/)(?:spaces|space|room)\/([\w-]+)/)
        || value.match(/\/app\/chat\/([\w-]+)/);
    if (match) return `spaces/${match[1]}`;

    return /^[\w-]+$/.test(value) ? `spaces/${value}` : null;
}

function chatSpaceUrl(input) {
    const spaceId = parseChatSpaceId(input);
    return spaceId ? `https://chat.google.com/room/${spaceId.slice('spaces/'.length)}` : null;
}

module.exports = { parseChatSpaceId, chatSpaceUrl };
