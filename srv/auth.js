const cds = require('@sap/cds');
const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");
const NodeCache = require("node-cache");
const { getLogger } = require('./utils/logger-service');

const LOG = getLogger('auth');

// === 1. ИНИЦИАЛИЗАЦИЯ КЭША ===
const authCache = new NodeCache({ stdTTL: 300 }); // Кэш живет 5 минут (300 секунд)

// Подключаемся к Keycloak для проверки подписи
const client = jwksClient({
    jwksUri: "https://keycloak.innowise.com/auth/realms/innowise-group/protocol/openid-connect/certs"
});

function getKey(header, callback) {
    client.getSigningKey(header.kid, function (err, key) {
        if (err) {
            LOG.error('Failed to retrieve signing key from Keycloak JWKS', {
                reason: err.message,
                stack: err.stack,
                payload: { kid: header?.kid }
            });
            return callback(err, null);
        }
        const signingKey = key.publicKey || key.rsaPublicKey;
        callback(null, signingKey);
    });
}

// === 2. СЛОВАРЬ МАППИНГА ===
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
    'PROJECT_COORDINATOR': 'ProjectManager',
    'HEAD_OF_PMO': 'ProjectManager',
    'RESOURCE_MANAGER': 'ResourceManager',
    'ASSISTANT_RESOURCE_MANAGER': 'ResourceManager',
    'HEAD_OF_RMS': 'ResourceManager',
    'DELIVERY_MANAGER': 'DeliveryManager',
    'STAFFING_COORDINATOR': 'ResourceManager'
};

// Верифицирует Keycloak Bearer-токен и возвращает email пользователя.
// Используется как основной auth-middleware, так и другими маршрутами
// (например /auth/google/connect), которым нужно знать, кто делает запрос.
function verifyKeycloakToken(token) {
    return new Promise((resolve, reject) => {
        jwt.verify(token, getKey, {}, (err, decoded) => {
            if (err) {
                LOG.warn('Direct Keycloak token verification failed', { reason: err.message });
                return reject(err);
            }
            const userEmail = decoded.email || decoded.preferred_username;
            if (!userEmail) {
                const noEmailErr = new Error('Token has no email/preferred_username claim');
                LOG.warn('Keycloak token missing identity claims', { reason: noEmailErr.message });
                return reject(noEmailErr);
            }
            resolve(userEmail);
        });
    });
}

module.exports = (req, res, next) => {
    const authHeader = req.headers.authorization;

    // === 1. БЕЗ ТОКЕНА ===
    if (!authHeader) {
        LOG.warn('Request without Authorization header — granting local-dev Admin access', {
            payload: { path: req.path, method: req.method }
        });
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
                roles = ['Admin', 'ProjectManager', 'ResourceManager', 'DeliveryManager', 'authenticated-user'];
            } else if (decoded.role === 'DM' && decoded.email === process.env.TECH_DM_USER) {
                roles = ['DeliveryManager', 'authenticated-user'];
            } else {
                // Запасной маппинг по умолчанию, если email не передан из .env
                roles = decoded.role === 'PM'
                    ? ['ProjectManager']
                    : decoded.role === 'Admin'
                        ? ['Admin', 'ProjectManager', 'ResourceManager', 'DeliveryManager']
                        : ['ResourceManager'];
            }

            req.user = new cds.User({ id: decoded.email, roles: roles });
            LOG.info('Technical user authenticated successfully', {
                userId: decoded.email,
                payload: { roles, authType: 'TechBearer' }
            });
            return next();
        } catch (e) {
            LOG.warn('Invalid technical token rejected', {
                reason: e.message,
                payload: { path: req.path }
            });
            return res.status(401).send("Invalid Tech Token");
        }
    }

    // === РЕАЛЬНЫЕ ПОЛЬЗОВАТЕЛИ (Bearer от Keycloak) ===
    if (authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(' ')[1];
        let quickEmail = null;

        // Быстро достаем email из payload без тяжелой верификации
        try {
            const decodedFast = jwt.decode(token);
            if (decodedFast) {
                quickEmail = decodedFast.email || decodedFast.preferred_username || null;
            }
        } catch (e) {
            // Игнорируем ошибки декодирования на этапе быстрой проверки
            LOG.warn('Failed to decode token for quick email check', { reason: e.message });
        }

        // 3.1. ПРОВЕРКА КЭША ПО EMAIL (Fast Path)
        if (quickEmail) {
            const cachedUser = authCache.get(quickEmail);
            if (cachedUser) {
                req.user = new cds.User({ id: cachedUser.id, roles: cachedUser.roles });
                LOG.debug('User authenticated via memory cache', {
                    userId: cachedUser.id,
                    payload: { roles: cachedUser.roles }
                });
                return next();
            }
        }

        // 3.2. ЕСЛИ В КЭШЕ НЕТ — ВЕРИФИЦИРУЕМ ТОКЕН И ИДЕМ В БАЗУ
        jwt.verify(token, getKey, {}, async (err, decoded) => {
            if (err) {
                LOG.warn('Keycloak token verification failed', {
                    reason: err.message,
                    payload: { path: req.path }
                });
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
            if (appRoles.has('DELIVERY_MANAGER')) appRoles.add('DeliveryManager');

            // Нормализация строки должности из Keycloak
            const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
            if (jobTitle) {
                const normalizedTitle = jobTitle.toUpperCase().trim().replace(/\s+/g, '_');
                if (ROLE_MAPPING[normalizedTitle]) {
                    appRoles.add(ROLE_MAPPING[normalizedTitle]);
                }
            }

            // Фолбэк на локальную базу данных (Employees и PositionAccesses)
            try {
                if (cds.db) {
                    // Сначала находим сотрудника в БД по email
                    const dbUser = await cds.db.run(
                        SELECT.one.from('my.hrms.Employees').where({ email: userEmail })
                    );

                    if (dbUser) {
                        // Проверяем, назначен ли он Админом через SystemAdmins
                        const manualAdmin = await cds.db.run(
                            SELECT.one.from('my.hrms.SystemAdmins').where({ employee_ID: dbUser.ID })
                        );

                        if (manualAdmin) {
                            appRoles.add('Admin');
                        }

                        // Проверяем базовые флаги в карточке
                        if (dbUser.isProjectManager) appRoles.add('ProjectManager');
                        if (dbUser.isResourceManager) appRoles.add('ResourceManager');

                        // Проверяем динамические доступы, выданные на уровне проекта или позиции.
                        const delegatedAccesses = await cds.db.run(
                            SELECT.from('my.hrms.PositionAccesses')
                                .columns('role')
                                .where({ employee_ID: dbUser.ID })
                        );

                        if (delegatedAccesses.some(access => access.role === 'RM' || !access.role)) {
                            appRoles.add('ResourceManager');
                        }
                        if (delegatedAccesses.some(access => access.role === 'DM')) {
                            appRoles.add('DeliveryManager');
                        }
                    }
                }
            } catch (dbErr) {
                LOG.error('Fallback DB role check failed', {
                    entity: 'Employees',
                    payload: { userEmail },
                    reason: dbErr.message,
                    stack: dbErr.stack
                });
            }

            // Динамические права из .env
            let envHackUsers = {};
            try {
                if (process.env.HACK_USERS) {
                    envHackUsers = JSON.parse(process.env.HACK_USERS);
                }
            } catch (e) {
                LOG.error('Failed to parse HACK_USERS env variable', {
                    reason: e.message,
                    stack: e.stack
                });
            }

            if (envHackUsers[userEmail]) {
                envHackUsers[userEmail].forEach(role => appRoles.add(role));
            }

            const finalRoles = Array.from(appRoles);

            // 3.3. СОХРАНЕНИЕ В КЭШ
            authCache.set(userEmail, { id: userEmail, roles: finalRoles });

            // Регистрация пользователя в CAP
            req.user = new cds.User({
                id: userEmail,
                roles: finalRoles
            });

            LOG.info('User authenticated successfully', {
                userId: userEmail,
                payload: { roles: finalRoles }
            });
            next();
        });
    }
};

module.exports.verifyKeycloakToken = verifyKeycloakToken;