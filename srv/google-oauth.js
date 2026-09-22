const { google } = require('googleapis');
const jwt = require('jsonwebtoken');
const { getLogger } = require('./logger-service');

const LOG = getLogger('google-auth');
const STATE_SECRET = process.env.TECH_JWT_SECRET;

function getOAuthClient() {
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
        LOG.critical('Google OAuth client configuration is missing critical environment variables', {
            payload: {
                hasClientId: !!process.env.GOOGLE_CLIENT_ID,
                hasClientSecret: !!process.env.GOOGLE_CLIENT_SECRET,
                hasRedirectUri: !!process.env.GOOGLE_REDIRECT_URI
            }
        });
    }

    return new google.auth.OAuth2(
        process.env.GOOGLE_CLIENT_ID,
        process.env.GOOGLE_CLIENT_SECRET,
        process.env.GOOGLE_REDIRECT_URI
    );
}

// Строит URL для Google-консента. В state зашит email сотрудника (из Keycloak),
// чтобы в callback знать, к чьей записи привязывать googleId, без хранения сессии.
function buildAuthUrl(email) {
    if (!STATE_SECRET) {
        LOG.critical('TECH_JWT_SECRET environment variable is not set. Cannot build OAuth state token.');
        throw new Error('Authentication service configuration error');
    }

    try {
        const state = jwt.sign({ email }, STATE_SECRET, { expiresIn: '10m' });
        const client = getOAuthClient();
        const url = client.generateAuthUrl({
            scope: ['openid', 'email'],
            state,
            prompt: 'consent'
        });

        LOG.info('Generated Google OAuth consent URL', {
            entity: 'Employees',
            payload: { email }
        });

        return url;
    } catch (err) {
        LOG.error('Failed to generate Google OAuth consent URL', {
            entity: 'Employees',
            payload: { email },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

// Обменивает code на id_token, проверяет его и сверяет email с тем, что был в state.
// Возвращает { googleId, email }. Токены доступа никуда не сохраняются -
// нужен только разовый идентификатор Google-аккаунта (sub).
async function handleCallback(code, state) {
    let statePayload;
    try {
        statePayload = jwt.verify(state, STATE_SECRET);
    } catch (e) {
        LOG.warn('Google OAuth state verification failed or token expired', {
            reason: e.message
        });
        throw new Error('Invalid or expired state parameter');
    }

    const { email } = statePayload;

    try {
        const client = getOAuthClient();
        const { tokens } = await client.getToken(code);

        const ticket = await client.verifyIdToken({
            idToken: tokens.id_token,
            audience: process.env.GOOGLE_CLIENT_ID
        });
        const payload = ticket.getPayload();

        if (!payload.email || payload.email.toLowerCase() !== email.toLowerCase()) {
            LOG.warn('Google account email mismatch during OAuth callback', {
                entity: 'Employees',
                payload: {
                    expectedEmail: email,
                    receivedEmail: payload.email
                }
            });
            throw new Error('Google account email does not match the logged-in employee email');
        }

        LOG.info('Google OAuth identity successfully verified', {
            entity: 'Employees',
            payload: {
                email,
                googleId: payload.sub
            }
        });

        return { googleId: payload.sub, email };
    } catch (err) {
        // Если это наша кастомная ошибка расхождения email — она уже залогирована как warn выше
        if (err.message === 'Google account email does not match the logged-in employee email') {
            throw err;
        }

        LOG.error('Google OAuth callback token exchange failed', {
            entity: 'Employees',
            payload: { email },
            reason: err.message,
            stack: err.stack
        });
        throw err;
    }
}

module.exports = { buildAuthUrl, handleCallback };