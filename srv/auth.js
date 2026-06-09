const cds = require('@sap/cds');
const jwt = require("jsonwebtoken");

// === 1. СЛОВАРЬ МАППИНГА (Job Title из HRM -> Роль в нашем приложении) ===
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
    
    // БАЙПАС 1: Если браузер качает статику (manifest.json) без токена, 
    // отдаем ему фейкового админа, чтобы ядро CAP не бросало 401 ошибку.
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        req.user = new cds.User({ id: 'local-dev', roles: ['Admin', 'ProjectManager', 'ResourceManager'] });
        return next();
    }

    const token = authHeader.split(' ')[1];

    // БАЙПАС 2: ИСПОЛЬЗУЕМ jwt.decode ВМЕСТО jwt.verify!
    // Это отключает проверку криптографических ключей Keycloak. 
    // Теперь код будет "кушать" и токены от SAP BTP, и токены от Keycloak.
    const decoded = jwt.decode(token);

    // Если токен совсем сломан, всё равно пускаем как админа для отладки UI
    if (!decoded) {
        req.user = new cds.User({ id: 'local-dev', roles: ['Admin', 'ProjectManager', 'ResourceManager'] });
        return next();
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
    const jobTitle = decoded.jobTitle || decoded.job_title || decoded.title || decoded.jobtitle;
    
    if (jobTitle && ROLE_MAPPING[jobTitle]) {
        appRoles.add(ROLE_MAPPING[jobTitle]);
    }

    const HACK_USERS = {
        'michael.labutin@innowise.com': ['Admin', 'ProjectManager', 'ResourceManager'],
        'eldar.bruverys@innowise.com': ['Admin', 'ProjectManager', 'ResourceManager'],
        'uladzislau.pundalau@innowise.com': ['Admin', 'ProjectManager', 'ResourceManager']
    };

    // Выдача прав разработчикам
    if (HACK_USERS[userEmail]) {
        HACK_USERS[userEmail].forEach(role => appRoles.add(role));
    }
    
    const finalRoles = Array.from(appRoles);

    // Выводим в консоль для удобства отладки
    console.log(`[Auth] Вход: ${userEmail} | Роли:`, finalRoles);

    // === 4. РЕГИСТРИРУЕМ ПОЛЬЗОВАТЕЛЯ В СИСТЕМЕ ===
    req.user = new cds.User({
        id: userEmail,
        roles: finalRoles
    });
    
    next();
};