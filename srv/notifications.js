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

    if (!webhookUrl) {
        LOG.info('Google Chat webhook not configured for project, notification skipped', {
          payload: { projectId: project.ID, projectName: project.name }
        });
        return;
    }

    const threadKey = `PROJECT_${project.ID}`;
    const urlBase = webhookUrl + REPLY_OPTION;
    const appUrl = process.env.APP_URL;
    const projectLink = `${appUrl}/index.html#projectmanager-display&/Projects(ID=${project.ID},IsActiveEntity=true)`;

    // 1. Отправляем ОДИН заголовок на весь проект и тегаем всех через <users/all>
    const header = `<users/all> 🚀 *${project.name}* - Staffing updates`;
    await postWebhook(urlBase, header, threadKey);

    // 2. Проходимся по каждому RM и кидаем его позиции отдельным ответом в тред
    for (const group of rmGroups) {
        await delay(RATE_LIMIT_MS);

        const rolesList = group.positions.map(pos =>
            `• *${pos.title}* (${pos.grade || 'N/A'}) | Stack: ${pos.stack || 'N/A'}`
        ).join('\n');

        const details = `*Assigned to:* ${group.rmEmail}\n\n${rolesList}\n\n<${projectLink}|Открыть проект в Staff Manager>`;

        await postWebhook(urlBase, details, threadKey);
    }
    LOG.info('Project chat notification sent', {
      payload: { projectId: project.ID, rmCount: rmGroups.length }
    });
}

module.exports = {
    sendGroupedEmailNotification,
    sendProjectChatNotification
};