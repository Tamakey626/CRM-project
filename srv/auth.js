const cds = require('@sap/cds');

module.exports = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
        req.user = new cds.User({ id: 'anonymous', roles: [] });
        return next();
    }

    try {
        const token = authHeader.split(' ')[1];
        const payloadBase64 = token.split('.')[1];
        const payload = JSON.parse(Buffer.from(payloadBase64, 'base64').toString('utf8'));
        const keycloakRoles = payload.realm_access && payload.realm_access.roles 
            ? payload.realm_access.roles 
            : [];
        
        req.user = new cds.User({
            id: payload.preferred_username || payload.sub || 'user',
            roles: keycloakRoles
        });
        
        next();
    } catch (error) {
        console.error("Ошибка декодирования токена Keycloak:", error);
        res.status(401).send("Invalid Token");
    }
};