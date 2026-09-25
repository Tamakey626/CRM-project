const cds = require('@sap/cds');
const { google } = require('googleapis');
const { getLogger } = require('./utils/logger-service');
const { DIRECTORY } = require('./utils/constants');
const { parseChatSpaceId } = require('./utils/chat-space');

const LOG = getLogger('notifications');

const BOT_SCOPE = 'https://www.googleapis.com/auth/chat.bot';

function createChatClient(scopes) {
    const raw = process.env.GOOGLE_CREDENTIALS;
    if (!raw) return null;
    try {
        const authOptions = { scopes };
        if (raw.trim().startsWith('{')) {
            authOptions.credentials = JSON.parse(raw);
        } else {
            authOptions.keyFile = raw;
        }
        return google.chat({ version: 'v1', auth: new google.auth.GoogleAuth(authOptions) });
    } catch (error) {
        LOG.error('Failed to initialize Google Chat client', { reason: error.message });
        return null;
    }
}

if (!process.env.GOOGLE_CREDENTIALS) {
    LOG.warn('GOOGLE_CREDENTIALS environment variable is not set.');
}

const chat = createChatClient([BOT_SCOPE]);

function formatMention(numericId, fallbackName) {
    return numericId ? `<users/${numericId}>` : `*${fallbackName}*`;
}

function extractNumericId(memberName) {
    const id = memberName?.replace('users/', '');
    return id && /^\d+$/.test(id) ? id : null;
}

function describeApiError(e) {
    return {
        status: Number(e.response?.status ?? e.status ?? e.code) || null,
        details: e.response?.data ? JSON.stringify(e.response.data) : e.message
    };
}

function runInOwnTx(query) {
    return cds.db.tx(tx => tx.run(query));
}

async function cacheGoogleId(email, numericId) {
    try {
        const { Employees } = cds.entities('my.hrms');
        await runInOwnTx(UPDATE(Employees).set({ googleId: numericId }).where({ email }));
        LOG.info('Cached numeric Google ID', { payload: { email, googleId: numericId } });
    } catch (dbErr) {
        LOG.warn('Could not cache googleId in DB', { payload: { email }, reason: dbErr.message });
    }
}

async function resolveGoogleId(spaceId, email, cachedId) {
    if (cachedId) return cachedId;
    if (!spaceId || !email || !chat) return null;

    let numericId = null;

    try {
        const res = await chat.spaces.members.get({ name: `${spaceId}/members/${email}` });
        numericId = extractNumericId(res.data?.member?.name);
    } catch (e) {
        const { status, details } = describeApiError(e);
        if (status !== 404) {
            LOG.warn('Google Chat members.get failed', { payload: { spaceId, email, status }, reason: details });
        }
    }

    if (numericId) await cacheGoogleId(email, numericId);
    return numericId;
}

async function getCachedGoogleId(email) {
    if (!email) return null;
    const { Employees } = cds.entities('my.hrms');
    const emp = await runInOwnTx(SELECT.one.from(Employees).columns('googleId').where({ email }));
    return emp?.googleId || null;
}

async function mentionFor(spaceId, email, cachedId) {
    const id = await resolveGoogleId(spaceId, email, cachedId ?? await getCachedGoogleId(email));
    return formatMention(id, email);
}

function getAppUrl() {
    return process.env.APP_URL || 'https://outsource-staff-manager.inno.ws';
}

function getProjectLink(project) {
    return `${getAppUrl()}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)`;
}

function getPositionLink(project, position) {
    return `${getAppUrl()}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)/positions(ID=${position.ID},IsActiveEntity=true)`;
}

function getThreadKey(project, position) {
    const dept = (DIRECTORY[position.title] && DIRECTORY[position.title].department) || 'Unknown';
    return `PROJECT_${project.ID}_DEPT_${dept.replace(/\s+/g, '_')}`;
}

const RATE_LIMIT_MS = 600;
const delay = ms => new Promise(res => setTimeout(res, ms));

async function postChatMessage(spaceId, text, threadKey) {
    if (!spaceId) return false;
    if (!chat) {
        LOG.error('Google Chat client is not initialized. Cannot send message.', { payload: { spaceId, threadKey } });
        return false;
    }

    try {
        await chat.spaces.messages.create({
            parent: spaceId,
            messageReplyOption: 'REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD',
            threadKey: threadKey,
            requestBody: { text }
        });
        LOG.debug('Google Chat message sent successfully', {
            payload: { spaceId, threadKey }
        });
        return true;
    } catch (e) {
        LOG.error('Google Chat API request failed', {
            payload: { spaceId, threadKey, text: text.substring(0, 200) },
            reason: describeApiError(e).details
        });
        return false;
    }
}

async function isThreadKnown(spaceId, threadKey) {
    const { ChatThreads } = cds.entities('my.hrms');
    return Boolean(await runInOwnTx(SELECT.one.from(ChatThreads).where({ spaceId, threadKey })));
}

async function rememberThread(spaceId, threadKey) {
    try {
        const { ChatThreads } = cds.entities('my.hrms');
        await runInOwnTx(UPSERT.into(ChatThreads).entries({ spaceId, threadKey }));
    } catch (dbErr) {
        LOG.warn('Could not remember Google Chat thread', { payload: { spaceId, threadKey }, reason: dbErr.message });
    }
}

async function postToDepartmentThread(spaceId, threadKey, header, details) {
    if (!(await isThreadKnown(spaceId, threadKey))) {
        if (!(await postChatMessage(spaceId, header, threadKey))) return;
        await rememberThread(spaceId, threadKey);
        await delay(RATE_LIMIT_MS);
    }
    await postChatMessage(spaceId, details, threadKey);
}

async function sendCandidateAddedNotification(pmEmail, employee, position, project, pmGoogleId) {
    const spaceId = parseChatSpaceId(project.googleChatWebhook);
    if (!spaceId) return;

    const positionLink = getPositionLink(project, position);
    const pmMention = await mentionFor(spaceId, pmEmail, pmGoogleId);
    const threadKey = getThreadKey(project, position);

    const text = `👀 ${pmMention} Action Required: RM has proposed candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*.\n<${positionLink}|Review Candidate>`;
    await postChatMessage(spaceId, text, threadKey);
}

async function sendCandidateApprovedNotification(rmEmail, pmEmail, employee, position, project, rmGoogleId) {
    const spaceId = parseChatSpaceId(project.googleChatWebhook);
    if (!spaceId) return;

    const positionLink = getPositionLink(project, position);
    const rmMention = await mentionFor(spaceId, rmEmail, rmGoogleId);
    const threadKey = getThreadKey(project, position);

    const text = `✅ ${rmMention} *Approved:* PM approved candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*! The position is now Filled.\n<${positionLink}|View Position>`;
    await postChatMessage(spaceId, text, threadKey);
}

async function sendCandidateRejectedNotification(rmEmail, reason, employee, position, project, rmGoogleId) {
    const spaceId = parseChatSpaceId(project.googleChatWebhook);
    if (!spaceId) return;

    const positionLink = getPositionLink(project, position);
    const rmMention = await mentionFor(spaceId, rmEmail, rmGoogleId);
    const threadKey = getThreadKey(project, position);

    const text = `❌ ${rmMention} *Rejected:* PM rejected candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*.\n*Reason:* ${reason}\n<${positionLink}|Propose New Candidate>`;
    await postChatMessage(spaceId, text, threadKey);
}

async function sendProjectChatNotification(project, rmGroups) {
    const spaceId = parseChatSpaceId(project.googleChatWebhook);

    if (!spaceId) {
        LOG.info('Google Chat space not configured for project, notification skipped', {
            payload: { projectId: project.ID, projectName: project.name }
        });
        return;
    }

    const projectLink = getProjectLink(project);
    const deptGroups = {};

    for (const group of rmGroups) {
        for (const pos of group.positions) {
            const dept = (DIRECTORY[pos.title] && DIRECTORY[pos.title].department) || 'Unknown';
            if (!deptGroups[dept]) deptGroups[dept] = [];
            deptGroups[dept].push({ ...pos, rmGoogleId: group.rmGoogleId, rmEmail: group.rmEmail });
        }
    }

    const mentionsByEmail = new Map();

    for (const [dept, posList] of Object.entries(deptGroups)) {
        const threadKey = `PROJECT_${project.ID}_DEPT_${dept.replace(/\s+/g, '_')}`;

        const header = `🚀 *${project.name}* - Staffing updates for *${dept}* department`;

        for (const p of posList) {
            if (!mentionsByEmail.has(p.rmEmail)) {
                const id = await resolveGoogleId(spaceId, p.rmEmail, p.rmGoogleId);
                mentionsByEmail.set(p.rmEmail, formatMention(id, p.rmEmail));
            }
        }

        const rmMentions = [...new Set(posList.map(p => mentionsByEmail.get(p.rmEmail)))].join(', ');
        const rolesList = posList.map(pos =>
            `• *${pos.title}* (${pos.grade || 'N/A'}) | Stack: ${pos.stack || 'N/A'} | Assigned to: ${pos.responsible}`
        ).join('\n');

        const details = `Attention ${rmMentions}:\n\n${rolesList}\n\n<${projectLink}|Open in Staff Manager>`;
        await postToDepartmentThread(spaceId, threadKey, header, details);
        await delay(RATE_LIMIT_MS);
    }

    LOG.info('Project chat notification sent', {
      payload: { projectId: project.ID, rmCount: rmGroups.length }
    });
}

module.exports = {
    resolveGoogleId,
    cacheGoogleId,
    extractNumericId,
    sendProjectChatNotification,
    sendCandidateAddedNotification,
    sendCandidateApprovedNotification,
    sendCandidateRejectedNotification
};
