const cds = require('@sap/cds');
const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");

// Подключаемся к Keycloak для проверки подписи
const client = jwksClient({
  jwksUri: "https://hrm-stage.inno.ws/auth/realms/innowise-group/protocol/openid-connect/certs"
});

function getKey(header, callback) {
  client.getSigningKey(header.kid, function(err, key) {
    if (err) return callback(err, null);
    const signingKey = key.publicKey || key.rsaPublicKey;
    callback(null, signingKey);
  });
}

// === 1. СЛОВАРЬ МАППИНГА (Job Title из HRM -> Роль в нашем приложении) ===
const ROLE_MAPPING = {
  // Admin (Админы)
  'SYSTEM_ADMINISTRATOR': 'Admin',
  'CEO': 'Admin',
  'CTO': 'Admin',
  'CGDO': 'Admin',
  'EXECUTIVE_DIRECTOR': 'Admin',
  'HEAD_OF_IT_INFRASTRUCTURE': 'Admin',
  
  // Observer (Наблюдатели)
  'ACCOUNT_MANAGER': 'Observer',
  'HR_BUSINESS_PARTNER': 'Observer',
  'HEAD_OF_JAVA': 'Observer',
  'HEAD_OF_BA': 'Observer',
  'VP_OF_SALES_EUROPE': 'Observer',
  
  // Project Manager (PM)
  'PROJECT_MANAGER': 'ProjectManager',
  'DELIVERY_MANAGER': 'ProjectManager',
  'PROJECT_COORDINATOR': 'ProjectManager',
  'HEAD_OF_PMO': 'ProjectManager',

  // Resource Manager (RM)
  'RESOURCE_MANAGER': 'ResourceManager',
  'ASSISTANT_RESOURCE_MANAGER': 'ResourceManager',
  'HEAD_OF_RMS': 'ResourceManager',
  'STAFFING_COORDINATOR': 'ResourceManager'
};

module.exports = (req, res, next) => {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        req.user = new cds.User({ id: 'anonymous', roles: [] });
        return next();
    }

    const token = authHeader.split(' ')[1];

    jwt.verify(token, getKey, {}, (err, decoded) => {
        if (err) {
            console.error("Ошибка проверки токена Keycloak:", err.message);
            return res.status(401).send("Invalid Token");
        }

        const userEmail = decoded.email || decoded.preferred_username || 'user';
        
        // Используем Set, чтобы роли не дублировались
        let appRoles = new Set(
            decoded.realm_access && decoded.realm_access.roles 
                ? decoded.realm_access.roles 
                : []
        );

        if (appRoles.has('ADMIN') || appRoles.has('admin')) appRoles.add('Admin');
        if (appRoles.has('PROJECT_MANAGER')) appRoles.add('ProjectManager');
        if (appRoles.has('RESOURCE_MANAGER')) appRoles.add('ResourceManager');
        if (appRoles.has('OBSERVER')) appRoles.add('Observer');

        // === 2. ИЩЕМ ДОЛЖНОСТЬ И НАЗНАЧАЕМ РОЛЬ ===
        // Пытаемся достать должность из самых популярных полей токена
        const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
        
        if (jobTitle && ROLE_MAPPING[jobTitle]) {
            appRoles.add(ROLE_MAPPING[jobTitle]);
        }

        const HACK_USERS = {
            'michael.labutin@innowise.com': ['Admin'],
            'eldar.bruverys@innowise.com': ['Admin'],
            'uladzislau.pundalau@innowise.com': ['Admin']
        };

        // Если почта текущего пользователя есть в нашем словаре хаков:
        if (HACK_USERS[userEmail]) {
            // Проходимся по всем ролям из массива и кладем их в карман
            HACK_USERS[userEmail].forEach(role => appRoles.add(role));
        }
        

        const finalRoles = Array.from(appRoles);

        // Выводим в консоль для удобства отладки
        console.log(`[Auth] Вход: ${userEmail} | HRM Должность: ${jobTitle || 'Не найдена'}`);
        console.log(`[Auth] Выданы роли CAP:`, finalRoles);

        // === 4. РЕГИСТРИРУЕМ ПОЛЬЗОВАТЕЛЯ В СИСТЕМЕ ===
        req.user = new cds.User({
            id: userEmail,
            roles: finalRoles
        });
        
        next();
    });
};