const crypto = require('crypto');
const cds = require('@sap/cds');
const { google } = require('googleapis');
const { getLogger } = require('./logger-service');
const { parseChatSpaceId } = require('./chat-space');

const LOG = getLogger('chat-members');

// PM разово даёт согласие на этот скоуп; токеном PM добавляем RM-ов в спейс проекта.
// access_type=online: refresh-токен не выдаётся, access-токен не сохраняется и не логируется.
const MEMBERSHIPS_SCOPE = 'https://www.googleapis.com/auth/chat.memberships';
const STATE_TTL_MS = 10 * 60 * 1000;

// state -> { ticket, pmEmail, spaceId, emails, codeVerifier, expiresAt }
// state секретный (уходит в Google), ticket публичный — по нему фронтенд узнаёт свой результат.
const pendingAuthorizations = new Map();

function isConfigured() {
    return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID
        && process.env.GOOGLE_OAUTH_CLIENT_SECRET
        && process.env.GOOGLE_OAUTH_REDIRECT_URI);
}

function createOAuthClient() {
    // Клиент из googleapis, чтобы Chat API получал auth-клиент своей же версии библиотеки
    return new google.auth.OAuth2(
        process.env.GOOGLE_OAUTH_CLIENT_ID,
        process.env.GOOGLE_OAUTH_CLIENT_SECRET,
        process.env.GOOGLE_OAUTH_REDIRECT_URI
    );
}

function prunePending() {
    const now = Date.now();
    for (const [state, entry] of pendingAuthorizations) {
        if (entry.expiresAt < now) pendingAuthorizations.delete(state);
    }
}

async function readOne(entity, where) {
    return (await cds.db.run(SELECT.one.from(entity).where(where)))
        || (entity.drafts ? cds.db.run(SELECT.one.from(entity.drafts).where(where)) : null);
}

/**
 * Collects the project space and the RM e-mails for the positions the PM is about to send.
 * Returns { skip, message } when there is nothing to do, otherwise { spaceId, emails }.
 */
async function collectTargets(pmEmail, positionIds) {
    const { Positions, Projects } = cds.entities('my.hrms');
    const positions = (await Promise.all(positionIds.map(ID => readOne(Positions, { ID })))).filter(Boolean);
    if (!positions.length) return { skip: true, message: 'Positions not found.' };

    const projectIds = [...new Set(positions.map(p => p.project_ID))];
    if (projectIds.length !== 1) return { skip: true, message: 'Positions belong to different projects.' };

    const project = await readOne(Projects, { ID: projectIds[0] });
    if (!project) return { skip: true, message: 'Project not found.' };

    if ((project.ownerEmail || '').toLowerCase() !== pmEmail.toLowerCase()) {
        return { skip: true, message: 'Only the project owner can add RMs to the project chat.' };
    }

    const spaceId = parseChatSpaceId(project.googleChatWebhook);
    if (!spaceId) return { skip: true, message: 'Google Chat space is not set for this project.' };

    const emails = [...new Set(positions
        .map(p => (p.responsible || '').trim().toLowerCase())
        .filter(e => e && e !== pmEmail.toLowerCase()))];
    if (!emails.length) return { skip: true, message: 'No responsible RMs on the selected positions.' };

    return { spaceId, emails };
}

/**
 * Step 1: builds the Google consent URL for the PM (state + PKCE).
 */
async function startAuthorization(pmEmail, positionIds) {
    if (!isConfigured()) {
        LOG.warn('Google OAuth client is not configured, RMs will not be added to the chat');
        return { skip: true, message: 'Google OAuth is not configured on the server.' };
    }

    const targets = await collectTargets(pmEmail, positionIds);
    if (targets.skip) {
        LOG.info('Chat members authorization skipped', { payload: { pmEmail, positionIds, reason: targets.message } });
        return targets;
    }

    prunePending();
    const client = createOAuthClient();
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    const state = crypto.randomBytes(32).toString('hex');
    const ticket = crypto.randomBytes(16).toString('hex');

    pendingAuthorizations.set(state, {
        ticket,
        pmEmail,
        spaceId: targets.spaceId,
        emails: targets.emails,
        codeVerifier,
        expiresAt: Date.now() + STATE_TTL_MS
    });

    const url = client.generateAuthUrl({
        access_type: 'online',
        scope: [MEMBERSHIPS_SCOPE],
        include_granted_scopes: true,
        login_hint: pmEmail,
        state,
        code_challenge_method: 'S256',
        code_challenge: codeChallenge
    });

    LOG.info('Chat members authorization started', {
        payload: { pmEmail, spaceId: targets.spaceId, rmCount: targets.emails.length }
    });
    return { url, ticket };
}

function describeApiError(e) {
    return {
        status: Number(e.response?.status ?? e.status ?? e.code) || null,
        details: e.response?.data?.error?.message || e.message
    };
}

async function addMember(userChat, spaceId, email) {
    const { resolveGoogleId, cacheGoogleId, extractNumericId } = require('../notifications');
    try {
        const res = await userChat.spaces.members.create({
            parent: spaceId,
            requestBody: { member: { name: `users/${email}`, type: 'HUMAN' } }
        });
        const googleId = extractNumericId(res.data?.member?.name);
        if (googleId) await cacheGoogleId(email, googleId);
        return { email, status: res.data?.state === 'INVITED' ? 'invited' : 'added' };
    } catch (e) {
        const { status, details } = describeApiError(e);
        if (status === 409) {
            // Уже в спейсе: ID для тега берёт бот своим токеном
            await resolveGoogleId(spaceId, email);
            return { email, status: 'already' };
        }
        LOG.warn('Failed to add RM to Google Chat space', { payload: { spaceId, email, status }, reason: details });
        const reason = status === 403
            ? 'Permission denied: you are not a member of the space or adding people is restricted.'
            : details;
        return { email, status: 'error', reason };
    }
}

function takePending(state) {
    const pending = state && pendingAuthorizations.get(state);
    if (pending) pendingAuthorizations.delete(state);
    return pending && pending.expiresAt >= Date.now() ? pending : null;
}

/**
 * Step 2: Google redirect. Exchanges the code for the PM's access token, adds the RMs,
 * then drops the token. Never throws; returns { ticket, results } or { ticket, error }.
 */
async function completeAuthorization({ code, state, error }) {
    const pending = takePending(state);
    if (!pending) return { error: 'Authorization request is invalid or expired. Please try again.' };

    const { ticket } = pending;
    if (error) {
        LOG.info('Chat members authorization declined', { payload: { pmEmail: pending.pmEmail, error } });
        return { ticket, error: error === 'access_denied' ? 'access_denied' : error };
    }

    try {
        const client = createOAuthClient();
        const { tokens } = await client.getToken({ code, codeVerifier: pending.codeVerifier });
        client.setCredentials({ access_token: tokens.access_token });

        const userChat = google.chat({ version: 'v1', auth: client });
        const results = [];
        for (const email of pending.emails) {
            results.push(await addMember(userChat, pending.spaceId, email));
        }

        LOG.info('Chat members authorization completed', {
            payload: { pmEmail: pending.pmEmail, spaceId: pending.spaceId, results }
        });
        return { ticket, results };
    } catch (e) {
        LOG.error('Chat members authorization failed', {
            payload: { pmEmail: pending.pmEmail, spaceId: pending.spaceId },
            reason: e.message
        });
        return { ticket, error: 'Google authorization failed. Please try again.' };
    }
}

module.exports = {
    startAuthorization,
    completeAuthorization,
    collectTargets,
    _pendingAuthorizations: pendingAuthorizations
};
