/**
 * Normalizes whatever a PM pastes into the "Google Chat Space" field into a
 * Chat API resource name (`spaces/{id}`). Returns null if nothing usable found.
 *
 * Accepted inputs:
 *  - `spaces/AAAA...` or a bare `AAAA...` id (what OSM Bot posts on ADDED_TO_SPACE)
 *  - `https://chat.google.com/room/AAAA...`
 *  - `https://chat.google.com/app/chat/AAAA...`
 *  - `https://mail.google.com/chat/u/0/#chat/space/AAAA...`
 *  - legacy webhook URL `https://chat.googleapis.com/v1/spaces/AAAA/messages?...`
 */
function parseChatSpaceId(input) {
    if (!input) return null;
    const value = String(input).trim();

    const match = value.match(/(?:^|\/)(?:spaces|space|room)\/([\w-]+)/)
        || value.match(/\/app\/chat\/([\w-]+)/);
    if (match) return `spaces/${match[1]}`;

    return /^[\w-]+$/.test(value) ? `spaces/${value}` : null;
}

module.exports = { parseChatSpaceId };
