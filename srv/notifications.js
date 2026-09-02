const nodemailer = require('nodemailer');
const cds = require('@sap/cds');
const { getLogger } = require('./logger')

const LOG = getLogger('notifications')

// Настраиваем почтовый транспорт (данные будем брать из .env)
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: process.env.SMTP_SECURE === 'true', // true для 465 порта, false для других
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});
const { DIRECTORY } = require('./pnl-parser');

// Helper: Format Google Chat mention with fallback
function formatMention(googleId, fallbackName) {
    return googleId ? `<users/${googleId}>` : `*${fallbackName}*`;
}

// Helper: Base app URL, shared by every deep link so they can't drift out of sync
function getAppUrl() {
    return process.env.APP_URL || 'https://outsource-staff-manager.inno.ws';
}

// Helper: Generate the Project Deep Link
function getProjectLink(project) {
    return `${getAppUrl()}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)`;
}

function getPositionLink(project, position) {
    return `${getAppUrl()}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)/positions(ID=${position.ID},IsActiveEntity=true)`;
}
// Helper: Generate the Department-specific Thread Key
function getThreadKey(project, position) {
    const dept = (DIRECTORY[position.title] && DIRECTORY[position.title].department) || 'Unknown';
    return `PROJECT_${project.ID}_DEPT_${dept.replace(/\s+/g, '_')}`;
}

async function sendCandidateAddedNotification(pmEmail, employee, position, project,pmGoogleId) {
    const positionLink = getPositionLink(project, position);
    const pmMention = formatMention(pmGoogleId, pmEmail);
    // 1. Email to PM
    if (process.env.SMTP_USER) {
        const subject = `Review Required: New Candidate for ${position.title} [${project.name}]`;
        await transporter.sendMail({
            from: `"Staff Manager" <${process.env.SMTP_USER}>`,
            to: pmEmail,
            subject: subject,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                    <h2 style="color: #0070f2; margin-top: 0;">Candidate Proposed</h2>
                    <p style="color: #333; font-size: 16px;">Ресурсный менеджер предложил кандидата <strong>${employee.lastName} ${employee.firstName}</strong> на позицию <strong>${position.title}</strong> в проекте <strong>${project.name}</strong>.</p>
                    <div style="margin-top: 20px;">
                        <a href="${positionLink}" style="background-color: #0070f2; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px;">Перейти к ревью</a>
                    </div>
                </div>
            `
        }).catch(err => console.error(`[Email Error]`, err.message));
    }

    // 2. Google Chat Notification
    if (project.googleChatWebhook) {
        const threadKey = getThreadKey(project, position);
        const text = `👀 ${pmMention} Action Required: RM has proposed candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*.\n<${positionLink}|Review Candidate>`;
        await postWebhook(project.googleChatWebhook + REPLY_OPTION, text, threadKey);
    }
}

// Note: Added pmEmail to notify both RM and PM as per your state diagram
async function sendCandidateApprovedNotification(rmEmail, pmEmail, employee, position, project,rmGoogleId, pmGoogleId) {
    const projectLink = getProjectLink(project);
    const positionLink = getPositionLink(project, position);
    const rmMention = formatMention(rmGoogleId, rmEmail);

    // 1. Email to RM and PM
    if (process.env.SMTP_USER) {
        const subject = `Approved: Candidate for ${position.title} [${project.name}]`;
        await transporter.sendMail({
            from: `"Staff Manager" <${process.env.SMTP_USER}>`,
            to: [rmEmail, pmEmail].join(','),
            subject: subject,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                    <h2 style="color: #5CB85C; margin-top: 0;">Candidate Approved!</h2>
                    <p style="color: #333; font-size: 16px;">Кандидат <strong>${employee.lastName} ${employee.firstName}</strong> утвержден на позицию <strong>${position.title}</strong>.</p>
                    <p style="color: #333;">Позиция теперь переведена в статус <strong>Filled</strong>.</p>
                    <div style="margin-top: 20px;">
                        <a href="${projectLink}" style="background-color: #0070f2; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px;">Открыть проект</a>
                    </div>
                </div>
            `
        }).catch(err => console.error(`[Email Error]`, err.message));
    }

    // 2. Google Chat Notification
    if (project.googleChatWebhook) {
        const threadKey = getThreadKey(project, position);
        const text = `✅ ${rmMention} *Approved:* PM approved candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*! The position is now Filled.\n<${positionLink}|View Position>`;
        await postWebhook(project.googleChatWebhook + REPLY_OPTION, text, threadKey);
    }
}

async function sendCandidateRejectedNotification(rmEmail, reason, employee, position, project,rmGoogleId) {
    const projectLink = getProjectLink(project);
    const positionLink = getPositionLink(project, position);
    const rmMention = formatMention(rmGoogleId, rmEmail);

    // 1. Email to RM
    if (process.env.SMTP_USER) {
        const subject = `Rejected: Candidate for ${position.title} [${project.name}]`;
        await transporter.sendMail({
            from: `"Staff Manager" <${process.env.SMTP_USER}>`,
            to: rmEmail,
            subject: subject,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
                    <h2 style="color: #D9534F; margin-top: 0;">Candidate Rejected</h2>
                    <p style="color: #333; font-size: 16px;">Кандидат <strong>${employee.lastName} ${employee.firstName}</strong> был отклонен с позиции <strong>${position.title}</strong>.</p>
                    <p style="color: #333;"><strong>Причина:</strong> ${reason}</p>
                    <p style="color: #333;">Пожалуйста, подберите нового кандидата.</p>
                    <div style="margin-top: 20px;">
                        <a href="${projectLink}" style="background-color: #0070f2; color: white; padding: 10px 20px; text-decoration: none; border-radius: 4px;">Открыть проект</a>
                    </div>
                </div>
            `
        }).catch(err => console.error(`[Email Error]`, err.message));
    }

    // 2. Google Chat Notification
    if (project.googleChatWebhook) {
        const threadKey = getThreadKey(project, position);
        const text = `❌ ${rmMention} *Rejected:* PM rejected candidate *${employee.lastName} ${employee.firstName}* for the *${position.title}* role in *${project.name}*.\n*Reason:* ${reason}\n<${positionLink}|Propose New Candidate>`;
        await postWebhook(project.googleChatWebhook + REPLY_OPTION, text, threadKey);
    }
}

async function sendGroupedEmailNotification(rmEmail, positions, project) {
    // Защита: если настройки почты не заданы, просто пишем в консоль
    if (!process.env.SMTP_USER) {
        LOG.warn('SMTP not configured, email notification skipped', {
          payload: { rmEmail, positionsCount: positions.length }
        });
        return;
    }

    // 1. Формируем базовый URL (берем из .env или используем прод-домен по умолчанию)
    const appUrl = process.env.APP_URL || 'https://outsource-staff-manager.inno.ws';

    // 2. Формируем прямую ссылку на проект (Deep Link для Fiori Elements)
    const projectLink = `${appUrl}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)`;

    // Формируем строки таблицы для каждой позиции
    const positionsHtml = positions.map(pos => `
        <tr>
            <td style="padding: 8px 10px; border-bottom: 1px solid #eee;"><strong>${pos.title}</strong></td>
            <td style="padding: 8px 10px; border-bottom: 1px solid #eee;">${pos.grade || 'N/A'}</td>
            <td style="padding: 8px 10px; border-bottom: 1px solid #eee;">${pos.stack || 'N/A'}</td>
        </tr>
    `).join('');

    // Меняем заголовок в зависимости от количества позиций
    const subject = positions.length > 1
        ? `New Staffing Requests: ${positions.length} positions in [${project.name}]`
        : `New Staffing Request: ${positions[0].title} [${project.name}]`;

    try {
        await transporter.sendMail({
            from: `"Staff Manager" <${process.env.SMTP_USER}>`,
            to: rmEmail,
            subject: subject,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #eee; border-radius: 8px; max-width: 600px;">
                    <h2 style="color: #0070f2; margin-top: 0;">Staffing is Open</h2>
                    <p style="color: #333; font-size: 16px;">Привет! В проекте <strong>${project.name}</strong> открыты позиции для поиска.</p>
                    
                    <table style="width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 14px; text-align: left;">
                        <thead>
                            <tr style="background-color: #f4f4f6;">
                                <th style="padding: 10px; border-bottom: 2px solid #ddd;">Позиция</th>
                                <th style="padding: 10px; border-bottom: 2px solid #ddd;">Грейд</th>
                                <th style="padding: 10px; border-bottom: 2px solid #ddd;">Стек</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${positionsHtml}
                        </tbody>
                    </table>
                    
                    <div style="margin-top: 30px; text-align: center;">
                        <a href="${projectLink}" style="background-color: #0070f2; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 4px; font-size: 16px; display: inline-block; font-weight: bold;">Открыть проект</a>
                    </div>
                    
                    <p style="margin-top: 20px; color: #888; font-size: 12px; text-align: center;">
                        Если кнопка не работает, скопируйте эту ссылку в браузер:<br>
                        <a href="${projectLink}" style="color: #0070f2;">${projectLink}</a>
                    </p>
                </div>
            `
        });
        LOG.info('Grouped email notification sent successfully', {
          payload: { rmEmail, positionsCount: positions.length, projectId: project.ID }
        });
    } catch (error) {
       LOG.error('Failed to send email notification', {
          payload: { rmEmail, positions, projectId: project.ID },
          reason: error.message
        });
    }
}

// --- ЛОГИКА GOOGLE CHAT WEBHOOK ---
const REPLY_OPTION = "&messageReplyOption=REPLY_MESSAGE_FALLBACK_TO_NEW_THREAD";
const RATE_LIMIT_MS = 600;
const delay = ms => new Promise(res => setTimeout(res, ms));

async function postWebhook(url, text, threadKey) {
    try {
        await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: text, thread: { threadKey: threadKey } })
        });
    } catch (e) {
        LOG.error('Google Chat webhook request failed', {
          payload: { threadKey, text: text.substring(0, 200) }, // не льём весь текст, если он большой
          reason: e.message
        });
    }
}

async function sendProjectChatNotification(project, rmGroups) {
    const webhookUrl = project.googleChatWebhook;
    if (!webhookUrl) return;

    if (!webhookUrl) {
        LOG.info('Google Chat webhook not configured for project, notification skipped', {
          payload: { projectId: project.ID, projectName: project.name }
        });
        return;
    }

    const threadKey = `PROJECT_${project.ID}`;
    const urlBase = webhookUrl + REPLY_OPTION;
    const projectLink = getProjectLink(project);

    const deptGroups = {};
    for (const group of rmGroups) {
        for (const pos of group.positions) {
            const dept = (DIRECTORY[pos.title] && DIRECTORY[pos.title].department) || 'Unknown';
            if (!deptGroups[dept]) deptGroups[dept] = [];
            deptGroups[dept].push({ ...pos, rmGoogleId: group.rmGoogleId, rmEmail: group.rmEmail });
        }
    }

    for (const [dept, posList] of Object.entries(deptGroups)) {
        const threadKey = `PROJECT_${project.ID}_DEPT_${dept.replace(/\s+/g, '_')}`;
        
        // 1. Keep <users/all> in the header to ensure the thread is created successfully
        const header = `<users/all> 🚀 *${project.name}* - Staffing updates for *${dept}* department`;
        await postWebhook(urlBase, header, threadKey);
        await delay(RATE_LIMIT_MS);

        // 2. Put the specific RM mentions in the details block
        const rmMentions = [...new Set(posList.map(p => formatMention(p.rmGoogleId, p.rmEmail)))].join(', ');
        
        const rolesList = posList.map(pos =>
            `• *${pos.title}* (${pos.grade || 'N/A'}) | Stack: ${pos.stack || 'N/A'} | Assigned to: ${pos.responsible}`
        ).join('\n');
        console.log("mention",rmMentions);

        const details = `Attention ${rmMentions}:\n\n${rolesList}\n\n<${projectLink}|Open in Staff Manager>`;
        await postWebhook(urlBase, details, threadKey);
        await delay(RATE_LIMIT_MS);
    }
    LOG.info('Project chat notification sent', {
      payload: { projectId: project.ID, rmCount: rmGroups.length }
    });
}

module.exports = {
    sendGroupedEmailNotification,
    sendProjectChatNotification,
    sendCandidateAddedNotification,
    sendCandidateApprovedNotification,
    sendCandidateRejectedNotification
};