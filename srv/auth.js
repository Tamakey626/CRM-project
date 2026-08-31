const cds = require('@sap/cds');
const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");

// Подключаемся к Keycloak для проверки подписи
const client = jwksClient({
    jwksUri: "https://keycloak.innowise.com/auth/realms/innowise-group/protocol/openid-connect/certs"
});

function getKey(header, callback) {
    client.getSigningKey(header.kid, function (err, key) {
        if (err) return callback(err, null);
        const signingKey = key.publicKey || key.rsaPublicKey;
        callback(null, signingKey);
    });
}

// === 1. СЛОВАРЬ МАППИНГА ===
const ROLE_MAPPING = {
    'SYSTEM_ADMINISTRATOR': 'Admin',
    'CEO': 'Admin',
    'CTO': 'Admin',
    'CGDO': 'Admin',
    'EXECUTIVE_DIRECTOR': 'Admin',
    'HEAD_OF_IT_INFRASTRUCTURE': 'Admin',
    'ACCOUNT_MANAGER': 'ResourceManager',
    'HR_BUSINESS_PARTNER': 'ResourceManager',
    'HEAD_OF_JAVA': 'ResourceManager',
    'HEAD_OF_BA': 'ResourceManager',
    'VP_OF_SALES_EUROPE': 'ResourceManager',
    'PROJECT_MANAGER': 'ProjectManager',
    'DELIVERY_MANAGER': 'ProjectManager',
    'PROJECT_COORDINATOR': 'ProjectManager',
    'HEAD_OF_PMO': 'ProjectManager',
    'RESOURCE_MANAGER': 'ResourceManager',
    'ASSISTANT_RESOURCE_MANAGER': 'ResourceManager',
    'HEAD_OF_RMS': 'ResourceManager',
    'STAFFING_COORDINATOR': 'ResourceManager'
};

module.exports = (req, res, next) => {
    const authHeader = req.headers.authorization;

    // === 1. БЕЗ ТОКЕНА ===
    if (!authHeader) {
        req.user = new cds.User({ id: 'local-dev', roles: ['Admin', 'ProjectManager', 'ResourceManager'] });
        return next();
    }

    // === 2. ТЕХНИЧЕСКИЕ ПОЛЬЗОВАТЕЛИ (TechBearer) ===
    if (authHeader.startsWith("TechBearer ")) {
        const token = authHeader.split(' ')[1];
        try {
            const decoded = jwt.verify(token, process.env.TECH_JWT_SECRET || 'local-secret-key-for-dev-only');
            
            let roles = [];
            if (decoded.role === 'PM' && decoded.email === process.env.TECH_PM_USER) {
                roles = ['ProjectManager', 'authenticated-user'];
            } else if (decoded.role === 'RM' && decoded.email === process.env.TECH_RM_USER) {
                roles = ['ResourceManager', 'authenticated-user'];
            } else if (decoded.role === 'Admin' && decoded.email === process.env.TECH_ADMIN_USER) {
                roles = ['Admin', 'ProjectManager', 'ResourceManager', 'authenticated-user'];
            } else {
                // Запасной маппинг по умолчанию, если email не передан из .env
                roles = decoded.role === 'PM' ? ['ProjectManager'] : decoded.role === 'Admin' ? ['Admin', 'ProjectManager', 'ResourceManager'] : ['ResourceManager'];
            }

            req.user = new cds.User({ id: decoded.email, roles: roles });
            return next();
        } catch (e) {
            return res.status(401).send("Invalid Tech Token");
        }
    }

    // === 3. РЕАЛЬНЫЕ ПОЛЬЗОВАТЕЛИ (Bearer от Keycloak) ===
    if (authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(' ')[1];

        // Делаем коллбэк асинхронным (async), чтобы иметь возможность читать базу данных
        jwt.verify(token, getKey, {}, async (err, decoded) => {
            if (err) {
                console.error("Keycloak token verification error:", err.message);
                return res.status(401).send("Invalid Token");
            }

            const userEmail = decoded.email || decoded.preferred_username || 'user';

            let appRoles = new Set(
                decoded.realm_access && decoded.realm_access.roles
                    ? decoded.realm_access.roles
                    : []
            );

            if (appRoles.has('ADMIN') || appRoles.has('admin')) appRoles.add('Admin');
            if (appRoles.has('PROJECT_MANAGER')) appRoles.add('ProjectManager');
            if (appRoles.has('RESOURCE_MANAGER')) appRoles.add('ResourceManager');

            // === ИСПРАВЛЕНИЕ №1: Нормализация строки должности из Keycloak ===
            const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
            if (jobTitle) {
                const normalizedTitle = jobTitle.toUpperCase().trim().replace(/\s+/g, '_');
                if (ROLE_MAPPING[normalizedTitle]) {
                    appRoles.add(ROLE_MAPPING[normalizedTitle]);
                }
            }

            // === ИСПРАВЛЕНИЕ №2: ФОЛБЕК НА ЛОКАЛЬНУЮ БАЗУ ДАННЫХ ===
            // Проверяем, кем этот человек является в нашей таблице Employees и нет ли у него выданных доступов
            try {
                if (cds.db) {
                    const dbUser = await cds.db.run(
                        SELECT.one.from('my.hrms.Employees').where({ email: userEmail })
                    );

                    if (dbUser) {
                        // 1. Проверяем базовые флаги в карточке сотрудника
                        if (dbUser.isProjectManager) appRoles.add('ProjectManager');
                        if (dbUser.isResourceManager) appRoles.add('ResourceManager');

                        // 2. ДИНАМИЧЕСКАЯ ВЫДАЧА ПРАВ ПО ТАБЛИЦЕ ДОСТУПОВ
                        // Если у него еще нет роли RM, проверим, не дали ли ему доступ к конкретным позициям
                        if (!appRoles.has('ResourceManager')) {
                            const delegatedAccess = await cds.db.run(
                                SELECT.one.from('my.hrms.PositionAccesses').where({ employee_ID: dbUser.ID })
                            );

                            // Если нашлась хоть одна запись - делаем его Ресурсным Менеджером
                            if (delegatedAccess) {
                                appRoles.add('ResourceManager');
                            }
                        }
                    }
                }
            } catch (dbErr) {
                console.error("Fallback DB role check error:", dbErr.message);
            }

            // === ДИНАМИЧЕСКИЕ ПРАВА ИЗ .ENV ===
            let envHackUsers = {};
            try {
                if (process.env.HACK_USERS) {
                    envHackUsers = JSON.parse(process.env.HACK_USERS);
                }
            } catch (e) {
                console.error("Ошибка парсинга HACK_USERS из .env:", e.message);
            }

            // Выдаем роли, если пользователь найден в JSON-строке
            if (envHackUsers[userEmail]) {
                envHackUsers[userEmail].forEach(role => appRoles.add(role));
            }

            const finalRoles = Array.from(appRoles);

            // Регистрация пользователя в CAP
            req.user = new cds.User({
                id: userEmail,
                roles: finalRoles
            });

            console.log(`Authenticated user: ${userEmail}, Roles: ${finalRoles.join(', ')}`);

            next();
        });
    }
};