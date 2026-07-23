const cds = require('@sap/cds');
const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");

// Подключаемся к Keycloak для проверки подписи
const client = jwksClient({
  jwksUri: "https://keycloak.innowise.com/auth/realms/innowise-group/protocol/openid-connect/certs"
});

function getKey(header, callback) {
  client.getSigningKey(header.kid, function(err, key) {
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
    'ACCOUNT_MANAGER': 'Observer',
    'HR_BUSINESS_PARTNER': 'Observer',
    'HEAD_OF_JAVA': 'Observer',
    'HEAD_OF_BA': 'Observer',
    'VP_OF_SALES_EUROPE': 'Observer',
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

    // === 1. БЕЗ ТОКЕНА ===
    if (!authHeader) {
        req.user = new cds.User({ id: 'local-dev', roles: ['Admin', 'ProjectManager', 'ResourceManager'] });
        return next();
    }

    // === 2. ТЕХНИЧЕСКИЕ ПОЛЬЗОВАТЕЛИ (TechBearer) ===
    if (authHeader.startsWith("TechBearer ")) {
        const token = authHeader.split(' ')[1];
        try {
            const decoded = jwt.verify(token, process.env.TECH_JWT_SECRET);
            const roles = decoded.role === 'PM' ? ['ProjectManager'] : ['ResourceManager'];
            
            req.user = new cds.User({ id: decoded.email, roles: roles });
            return next(); 
        } catch(e) {
            return res.status(401).send("Invalid Tech Token");
        }
    }

    // === 3. РЕАЛЬНЫЕ ПОЛЬЗОВАТЕЛИ (Bearer от Keycloak) ===
    if (authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(' ')[1];
    // === 2. ТЕХНИЧЕСКИЕ ПОЛЬЗОВАТЕЛИ (TechBearer) ===
    if (authHeader.startsWith("TechBearer ")) {
        const token = authHeader.split(' ')[1];
        try {
            const decoded = jwt.verify(token, process.env.TECH_JWT_SECRET);
            const roles = decoded.role === 'PM' ? ['ProjectManager'] : ['ResourceManager'];
            
            req.user = new cds.User({ id: decoded.email, roles: roles });
            return next(); 
        } catch(e) {
            return res.status(401).send("Invalid Tech Token");
        }
    }

    // === 3. РЕАЛЬНЫЕ ПОЛЬЗОВАТЕЛИ (Bearer от Keycloak) ===
    if (authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(' ')[1];

        // Делаем коллбэк асинхронным (async), чтобы иметь возможность читать базу данных
        jwt.verify(token, getKey, {}, async (err, decoded) => {
            if (err) {
                console.error("Ошибка проверки токена Keycloak:", err.message);
                return res.status(401).send("Invalid Token");
            }
        // Делаем коллбэк асинхронным (async), чтобы иметь возможность читать базу данных
        jwt.verify(token, getKey, {}, async (err, decoded) => {
            if (err) {
                console.error("Ошибка проверки токена Keycloak:", err.message);
                return res.status(401).send("Invalid Token");
            }

            const userEmail = decoded.email || decoded.preferred_username || 'user';
            
            let appRoles = new Set(
                decoded.realm_access && decoded.realm_access.roles 
                    ? decoded.realm_access.roles 
                    : []
            );
            const userEmail = decoded.email || decoded.preferred_username || 'user';
            
            let appRoles = new Set(
                decoded.realm_access && decoded.realm_access.roles 
                    ? decoded.realm_access.roles 
                    : []
            );

        if (appRoles.has('ADMIN') || appRoles.has('admin')) appRoles.add('Admin');
        if (appRoles.has('PROJECT_MANAGER')) appRoles.add('ProjectManager');
        if (appRoles.has('RESOURCE_MANAGER')) appRoles.add('ResourceManager');
        if (appRoles.has('OBSERVER')) appRoles.add('Observer');
        if (appRoles.has('ADMIN') || appRoles.has('admin')) appRoles.add('Admin');
        if (appRoles.has('PROJECT_MANAGER')) appRoles.add('ProjectManager');
        if (appRoles.has('RESOURCE_MANAGER')) appRoles.add('ResourceManager');
        if (appRoles.has('OBSERVER')) appRoles.add('Observer');

            // === ИСПРАВЛЕНИЕ №1: Нормализация строки должности из Keycloak ===
            const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
            if (jobTitle) {
                const normalizedTitle = jobTitle.toUpperCase().trim().replace(/\s+/g, '_');
                if (ROLE_MAPPING[normalizedTitle]) {
                    appRoles.add(ROLE_MAPPING[normalizedTitle]);
                }
            }
            // === ИСПРАВЛЕНИЕ №1: Нормализация строки должности из Keycloak ===
            const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
            if (jobTitle) {
                const normalizedTitle = jobTitle.toUpperCase().trim().replace(/\s+/g, '_');
                if (ROLE_MAPPING[normalizedTitle]) {
                    appRoles.add(ROLE_MAPPING[normalizedTitle]);
                }
            }

            // === ИСПРАВЛЕНИЕ №2: ФОЛБЕК НА ЛОКАЛЬНУЮ БАЗУ ДАННЫХ ===
            // Если в токене пусто, проверяем, кем этот человек является в нашей таблице Employees
            try {
                if (cds.db) {
                    const dbUser = await cds.db.run(
                        SELECT.one.from('my.hrms.Employees').where({ email: userEmail })
                    );
                    if (dbUser) {
                        if (dbUser.isProjectManager) appRoles.add('ProjectManager');
                        if (dbUser.isResourceManager) appRoles.add('ResourceManager');
                    }
                }
            } catch (dbErr) {
                console.error("Ошибка фолбека проверки ролей в БД:", dbErr.message);
            }
            // === ИСПРАВЛЕНИЕ №2: ФОЛБЕК НА ЛОКАЛЬНУЮ БАЗУ ДАННЫХ ===
            // Если в токене пусто, проверяем, кем этот человек является в нашей таблице Employees
            try {
                if (cds.db) {
                    const dbUser = await cds.db.run(
                        SELECT.one.from('my.hrms.Employees').where({ email: userEmail })
                    );
                    if (dbUser) {
                        if (dbUser.isProjectManager) appRoles.add('ProjectManager');
                        if (dbUser.isResourceManager) appRoles.add('ResourceManager');
                    }
                }
            } catch (dbErr) {
                console.error("Ошибка фолбека проверки ролей в БД:", dbErr.message);
            }

            // === ХАКИ ДЛЯ РАЗРАБОТКИ ===
            const HACK_USERS = {
                'michael.labutin@innowise.com': ['Admin'],
                'eldar.bruverys@innowise.com': ['Admin'],
                'uladzislau.pundalau@innowise.com': ['Admin'],
                'andrei.papou@innowise.com': ['Admin'],
                'ilya.karaleu@innowise.com': ['Admin'],
                'ksenia.gvozdeva@innowise.com': ['Admin'],
                'yahor.senatarau@innowise.com': ['Admin'],
                'lizaveta.loseva@innowise.com': ['Admin'],
                'maksim.lebedzeu@innowise.com': ['Admin'],
                'anton.oparienko@innowise.com': ['Admin'],
                'liza.bykhankova@innowise.com': ['Admin'],
            };

            if (HACK_USERS[userEmail]) {
                HACK_USERS[userEmail].forEach(role => appRoles.add(role));
            }
            
            const finalRoles = Array.from(appRoles);
            if (HACK_USERS[userEmail]) {
                HACK_USERS[userEmail].forEach(role => appRoles.add(role));
            }
            
            const finalRoles = Array.from(appRoles);

            // Регистрация пользователя в CAP
            req.user = new cds.User({
                id: userEmail,
                roles: finalRoles
            });
            
            next();
        });
    }
            // Регистрация пользователя в CAP
            req.user = new cds.User({
                id: userEmail,
                roles: finalRoles
            });
            
            next();
        });
    }
};