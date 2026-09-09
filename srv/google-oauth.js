const { google } = require('googleapis');
const jwt = require('jsonwebtoken');

const STATE_SECRET = process.env.TECH_JWT_SECRET;

function getOAuthClient() {
    return new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );
}

// Строит URL для Google-консента. В state зашит email сотрудника (из Keycloak),
// чтобы в callback знать, к чьей записи привязывать googleId, без хранения сессии.
function buildAuthUrl(email) {
    const state = jwt.sign({ email }, STATE_SECRET, { expiresIn: '10m' });
    const client = getOAuthClient();
    return client.generateAuthUrl({
        scope: ['openid', 'email'],
        state,
        prompt: 'consent'
    });
}

// Обменивает code на id_token, проверяет его и сверяет email с тем, что был в state.
// Возвращает { googleId, email }. Токены доступа никуда не сохраняются -
// нужен только разовый идентификатор Google-аккаунта (sub).
async function handleCallback(code, state) {
    let statePayload;
    try {
        statePayload = jwt.verify(state, STATE_SECRET);
    } catch (e) {
        console.error('[Google OAuth state error]', e.message);
        throw new Error('Invalid or expired state parameter');
    }

    const client = getOAuthClient();
    const { tokens } = await client.getToken(code);

    const ticket = await client.verifyIdToken({
        idToken: tokens.id_token,
        audience: process.env.GOOGLE_CLIENT_ID
    });
    const payload = ticket.getPayload();

    if (!payload.email || payload.email.toLowerCase() !== statePayload.email.toLowerCase()) {
        throw new Error('Google account email does not match the logged-in employee email');
    }

    return { googleId: payload.sub, email: statePayload.email };
}

module.exports = { buildAuthUrl, handleCallback };
