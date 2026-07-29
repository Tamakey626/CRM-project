const nodemailer = require('nodemailer');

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
        console.log(`[Email Mock] SMTP не настроен. Письмо для ${rmEmail} отложено.`);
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
        console.log(`[Email] Групповое уведомление успешно отправлено на ${rmEmail} (позиций: ${positions.length})`);
    } catch (error) {
        console.error(`[Email Error] Ошибка отправки письма:`, error.message);
    }
}

module.exports = { sendGroupedEmailNotification };