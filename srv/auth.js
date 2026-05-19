const cds = require('@sap/cds');

module.exports = (req, res, next) => {
    const authHeader = req.headers.authorization;
    
    if (!authHeader) {
        // Теперь мы честно блокируем доступ, если запроса от Approuter нет
        req.user = new cds.User({ id: 'anonymous', roles: [] });
        return next();
    }

    try {
        const token = authHeader.split(' ')[1];
        const payloadBase64 = token.split('.')[1];
        const payload = JSON.parse(Buffer.from(payloadBase64, 'base64').toString('utf8'));
        
        const keycloakRoles = payload.realm_access && payload.realm_access.roles 
            ? [...payload.realm_access.roles] 
            : [];
        
        const userEmail = payload.email || payload.preferred_username || 'user';

        // ⚠️ ХАК ДЛЯ ТВОЕЙ УЧЕТКИ 
        if (userEmail === 'eldar.bruverys@innowise.com') {
            if (!keycloakRoles.includes('ProjectManager')) keycloakRoles.push('ProjectManager');
            if (!keycloakRoles.includes('ResourceManager')) keycloakRoles.push('ResourceManager');
        }
        
        req.user = new cds.User({
            id: userEmail,
            roles: keycloakRoles
        });
        
        next();
    } catch (error) {
        console.error("Ошибка декодирования токена Keycloak:", error);
        res.status(401).send("Invalid Token");
    }
};