const { requestContext } = require('./get-request-context');

function deriveUiPage(req) {
    // 1. Приоритет: заголовок X-UI-Page из AsyncLocalStorage или напрямую из HTTP-запроса
    const httpReq = req.http?.req || req._?.req;
    const headerUiPage = requestContext.getStore()?.uiPage || httpReq?.headers?.['x-ui-page'];
    
    if (headerUiPage) {
        return headerUiPage;
    }

    // 2. Fallback: вычисление по URL запроса (для батчей или прямых вызовов без заголовка)
    const rootEntity = req.target?.name?.split('.').pop() || 'unknown';
    const hasKey = !!(req.params && req.params.length);

    const rawPath = httpReq?.originalUrl || httpReq?.path || '';
    const segments = rawPath.split('?')[0].split('/').filter(Boolean);

    const navIdx = segments.findIndex(s => /\(.+\)$/.test(s));
    if (navIdx !== -1 && segments[navIdx + 1]) {
        return `${rootEntity}/ObjectPage/${segments[navIdx + 1].split('(')[0]}`;
    }

    return hasKey ? `${rootEntity}/ObjectPage` : `${rootEntity}/ListReport`;
}

module.exports = { deriveUiPage };