const cds = require('@sap/cds');

module.exports = (srv) => {
    const { Candidates, Projects, Positions } = srv.entities;

    // --- 1. ВАЛИДАЦИЯ ПЕРЕД СОХРАНЕНИЕМ ПРОЕКТА ---
    srv.before('SAVE', 'Projects', async (req) => {
        const { positions, ID: projectId } = req.data;
        if (!positions || positions.length === 0) return;

        // Сбор ID всех назначенных сотрудников (кроме отклоненных)
        const candidateEmployeeIds = [];
        positions.forEach(pos => {
            if (pos.candidates && pos.candidates.length > 0) {
                pos.candidates.forEach(candidate => {
                    if (candidate.employee_ID && candidate.status !== 'Rejected') {
                        candidateEmployeeIds.push(candidate.employee_ID);
                    }
                });
            }
        });

        if (candidateEmployeeIds.length === 0) return;

        // Проверка №1: Один человек на две позиции в рамках одного проекта
        const uniqueIds = new Set(candidateEmployeeIds);
        if (uniqueIds.size < candidateEmployeeIds.length) {
            return req.error(400, 'Один сотрудник не может занимать две позиции в рамках одного проекта.');
        }

        // Проверка №2: Занятость сотрудников в других проектах (статус Approved)
        const existingCandidates = await SELECT.from(Candidates)
            .columns('employee_ID', 'position.project_ID')
            .where({
                employee_ID: { 'in': Array.from(uniqueIds) },
                status: 'Approved' 
            });

        for (const existing of existingCandidates) {
            // Если сотрудник найден в другом проекте (ID проекта не совпадает с текущим)
            if (existing.position && existing.position.project_ID !== projectId) {
                return req.error(400, 'Ошибка: Вы пытаетесь добавить сотрудника, который уже работает на другом проекте!');
            }
        }
    });

    // --- 2. ЛОГИКА ДЛЯ КНОПКИ SEND REQUEST ---
    srv.on('sendRequest', [Projects, Projects.drafts], async (req) => {
        // req.subject автоматически выбирает активную таблицу или таблицу черновиков
        await UPDATE(req.subject).with({ status: 'RequestSent' });
        req.info('Запрос на специалистов успешно отправлен руководителям отделов!');
    });

    // --- 3. ЛОГИКА ДЛЯ КНОПКИ APPROVE ---
    srv.on('approve', [Candidates, Candidates.drafts], async (req) => {
        const candidateId = req.params[req.params.length - 1].ID;
        
        const candidate = await SELECT.one.from(Candidates).where({ ID: candidateId });
        if (!candidate) return req.error(404, 'Candidate not found');

        // Утверждаем кандидата
        await UPDATE(Candidates).set({ status: 'Approved' }).where({ ID: candidateId });
        // Закрываем позицию
        await UPDATE(Positions).set({ status: 'Filled' }).where({ ID: candidate.position_ID });

        req.info('Кандидат успешно утвержден в команду!');
    });

    // --- 4. ЛОГИКА ДЛЯ КНОПКИ REJECT ---
    srv.on('rejectCandidate', [Candidates, Candidates.drafts], async (req) => {
        const candidateId = req.params[req.params.length - 1].ID;
        const { reason } = req.data;

        if (!reason || reason.trim() === '') {
            return req.error(400, 'Необходимо указать причину отклонения.');
        }

        await UPDATE(Candidates)
            .set({ status: 'Rejected', rejectReason: reason })
            .where({ ID: candidateId });

        req.info('Кандидат отклонен. Причина сохранена.');
    });
};