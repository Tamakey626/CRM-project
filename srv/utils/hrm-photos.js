const cds = require('@sap/cds');
const jwt = require('jsonwebtoken');
const { getLogger } = require('./logger-service');

const LOG = getLogger('hrm-photos');
const EXPIRY_MARGIN_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;
const PHOTO_LINK_TTL = '12h';
const PHOTO_CACHE_TTL_MS = 30 * 60 * 1000;
const PHOTO_CACHE_MAX = 500;
const PHOTO_PATH = '/api/employee-photo';

function extractPhotoFile(link) {
    if (!link) return null;
    let value = String(link);
    try {
        value = decodeURIComponent(value);
    } catch {
        // keep as is
    }
    const match = value.match(/(photos\/[^?#\s]+)/);
    return match ? match[1] : null;
}

function jwtExpiresAt(token) {
    try {
        const payload = JSON.parse(Buffer.from(token.replace(/^Bearer\s+/i, '').split('.')[1], 'base64url').toString());
        return payload.exp ? payload.exp * 1000 : null;
    } catch {
        return null;
    }
}

function createCachedToken(fetchToken, fallbackTtlMs) {
    let cached = null;
    let pending = null;

    return async function getToken() {
        if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.value;
        if (!pending) {
            pending = fetchToken()
                .then(value => {
                    cached = { value, expiresAt: jwtExpiresAt(value) || Date.now() + fallbackTtlMs };
                    return value;
                })
                .finally(() => { pending = null; });
        }
        return pending;
    };
}

function hrm() {
    return require('../hrm-sync');
}

const getHrmAccessToken = createCachedToken(() => hrm().getAccessToken(), 5 * 60 * 1000);

const getFileToken = createCachedToken(async () => {
    const accessToken = await getHrmAccessToken();
    const response = await fetch(`${hrm().HRM_HOST}/api/file-management/api/v1/employee-photos/file-token`, {
        headers: { accept: '*/*', Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    const body = await response.text();
    if (!response.ok) throw new Error(`file-token request failed: ${response.status}`);

    let raw;
    try {
        const json = JSON.parse(body);
        raw = typeof json === 'string' ? json : (json.fileToken || json.token);
    } catch {
        raw = body.trim();
    }
    if (!raw) throw new Error('file-token response has no token');
    return /^Bearer\s/i.test(raw) ? raw : `Bearer ${raw}`;
}, Number(process.env.HRM_FILE_TOKEN_TTL_MS) || 5 * 60 * 1000);

function buildHrmPhotoLink(photoFile, fileToken) {
    return `${hrm().HRM_HOST}/api/file-management/api/v1/employee-photos/pre-signed-link`
        + `?fileName=${encodeURIComponent(photoFile)}&fileToken=${encodeURIComponent(fileToken)}`;
}

function photoPath(employeeId) {
    const secret = process.env.TECH_JWT_SECRET;
    if (!secret || employeeId == null) return null;
    const token = jwt.sign({ e: employeeId }, secret, { expiresIn: PHOTO_LINK_TTL });
    return `${PHOTO_PATH}?token=${encodeURIComponent(token)}`;
}

const photoCache = new Map();

function cachePhoto(employeeId, photo) {
    if (photoCache.size >= PHOTO_CACHE_MAX) photoCache.delete(photoCache.keys().next().value);
    photoCache.set(employeeId, { ...photo, expiresAt: Date.now() + PHOTO_CACHE_TTL_MS });
}

async function loadPhoto(token) {
    let employeeId;
    try {
        employeeId = jwt.verify(token, process.env.TECH_JWT_SECRET).e;
    } catch {
        return null;
    }

    const cached = photoCache.get(employeeId);
    if (cached && cached.expiresAt > Date.now()) return cached;

    const emp = await cds.db.run(SELECT.one.from('my.hrms.Employees').columns('photoFile').where({ ID: employeeId }));
    if (!emp?.photoFile) return null;

    try {
        const response = await fetch(buildHrmPhotoLink(emp.photoFile, await getFileToken()), {
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!response.ok) throw new Error(`photo request failed: ${response.status}`);

        const photo = {
            body: Buffer.from(await response.arrayBuffer()),
            contentType: response.headers.get('content-type') || 'image/jpeg'
        };
        cachePhoto(employeeId, photo);
        return photo;
    } catch (e) {
        LOG.warn('Could not load employee photo from HRM', { payload: { employeeId }, reason: e.message });
        return null;
    }
}

module.exports = { extractPhotoFile, photoPath, loadPhoto, PHOTO_PATH, _photoCache: photoCache };
