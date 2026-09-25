const cds = require('@sap/cds')
const express = require('express')
const path = require('path')
const jwt = require('jsonwebtoken')
const { OAuth2Client } = require('google-auth-library')

const { getLogger } = require('./srv/utils/logger-service')
const LOG_AUTH = getLogger('auth')
const LOG_SYS = getLogger('system');
const { requestContext } = require('./srv/utils/get-request-context');
const { verifyKeycloakToken } = require('./srv/auth');
const chatMembersOAuth = require('./srv/utils/chat-members-oauth');

// Страница, на которую Google возвращает PM. После консента Google окно теряет window.opener
// (COOP), поэтому результат передаётся в приложение через BroadcastChannel того же origin.
function renderChatCallbackPage(result) {
    const payload = JSON.stringify({ type: 'osm-chat-members', ...result }).replace(/</g, '\\u003c');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>OSM Bot</title></head>
<body style="font-family:Arial,sans-serif;padding:24px;color:#333">
<p>${result.error ? 'Google authorization was not completed.' : 'Done! You can close this window.'}</p>
<script>
(function () {
    var data = ${payload};
    try { new BroadcastChannel('osm-chat-members').postMessage(data); } catch (e) {}
    try { if (window.opener) window.opener.postMessage(data, window.location.origin); } catch (e) {}
    setTimeout(function () { window.close(); }, 300);
})();
</script></body></html>`;
}

const chatAuthClient = new OAuth2Client();

// OSM Bot развёрнут как Google Workspace add-on: Google подписывает каждый запрос
// ID-токеном сервисного аккаунта add-on'а, audience = HTTP endpoint URL.
//   GOOGLE_CHAT_ENDPOINT_URL    — "HTTP endpoint URL" из настроек Chat API
//   GOOGLE_CHAT_SERVICE_ACCOUNT — "Service Account Email" (service-<project>@gcp-sa-gsuiteaddons...)
async function verifyChatRequest(req) {
    const audience = process.env.GOOGLE_CHAT_ENDPOINT_URL;
    const serviceAccount = process.env.GOOGLE_CHAT_SERVICE_ACCOUNT;
    if (!audience || !serviceAccount) {
        throw new Error('GOOGLE_CHAT_ENDPOINT_URL or GOOGLE_CHAT_SERVICE_ACCOUNT is not set');
    }

    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : req.body?.authorizationEventObject?.systemIdToken;
    if (!idToken) throw new Error('Missing ID token');

    const ticket = await chatAuthClient.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    if (!payload?.email_verified || payload.email !== serviceAccount) {
        throw new Error(`Unexpected token subject: ${payload?.email}`);
    }
}

function chatReply(event, text) {
    // Add-on events carry the Chat payload under `chat` and expect a hostAppDataAction response
    return event.chat
        ? { hostAppDataAction: { chatDataAction: { createMessageAction: { message: { text } } } } }
        : { text };
}

// Глобальные перехватчики фатальных ошибок
process.on('unhandledRejection', (reason) => {
    LOG_SYS.critical('Unhandled Promise Rejection', {
        reason: reason?.message || reason,
        stack: reason?.stack,
    });
});

process.on('uncaughtException', (err) => {
    LOG_SYS.critical('Uncaught Exception', {
        reason: err.message,
        stack: err.stack,
    });
});

// Extend the $fiori-preview for Projects to support 3-level navigation:
// Projects -> Positions -> Candidates
cds.on('bootstrap', app => {
    app.use(express.json());

    app.use('/common', express.static(path.join(__dirname, '../app/common')));

    // Middleware for saving x-ui-page into ALS (AsyncLocalStorage)
    app.use((req, res, next) => {
        const uiPage = req.headers['x-ui-page'] || null;
        requestContext.run({ uiPage }, next);
    });

    app.post('/api/tech-login', (req, res) => {
        const { username, password } = req.body;

        // Проверяем Project Manager
        if (username === process.env.TECH_PM_USER && password === process.env.TECH_PM_PASS) {
            const token = jwt.sign({ email: username, role: 'PM' }, process.env.TECH_JWT_SECRET, { expiresIn: '12h' });
            LOG_AUTH.info('Technical login succeeded', { userId: username, payload: { role: 'PM' } })
            return res.json({ token });
        }

        // Проверяем Delivery Manager
        if (username === process.env.TECH_DM_USER && password === process.env.TECH_DM_PASS) {
            const token = jwt.sign({ email: username, role: 'DM' }, process.env.TECH_JWT_SECRET, { expiresIn: '12h' });
            LOG_AUTH.info('Technical login succeeded', { userId: username, payload: { role: 'DM' } })
            return res.json({ token });
        }
        
        // Проверяем Resource Manager
        if (username === process.env.TECH_RM_USER && password === process.env.TECH_RM_PASS) {
            const token = jwt.sign({ email: username, role: 'RM' }, process.env.TECH_JWT_SECRET, { expiresIn: '12h' });
            LOG_AUTH.info('Technical login succeeded', { userId: username, payload: { role: 'RM' } })
            return res.json({ token });
        }

        if (username === process.env.TECH_ADMIN_USER && password === process.env.TECH_ADMIN_PASSWORD) {
            const token = jwt.sign({ email: username, role: 'Admin'}, process.env.TECH_JWT_SECRET, { expiresIn: '12h' });
            LOG_AUTH.info('Technical login succeeded', { userId: username, payload: { role: 'Admin' } })
            return res.json({ token });
        }

        res.status(401).json({ error: 'Invalid username or password' });
    });

    // Шаг 1: PM нажал "Send Request" — выдаём ссылку на консент Google (chat.memberships)
    app.post('/api/chat-members/authorize', async (req, res) => {
        const authHeader = req.headers.authorization || '';
        if (!authHeader.startsWith('Bearer ')) {
            LOG_AUTH.info('Chat members authorization skipped: not a Google (Keycloak) session');
            return res.json({ skip: true, message: 'Adding RMs to Google Chat requires Google sign-in.' });
        }

        let email;
        try {
            email = await verifyKeycloakToken(authHeader.slice(7));
        } catch {
            // 403, не 401: перехватчик fetch в index.html на 401 сбрасывает сессию и перезагружает страницу
            return res.status(403).json({ error: 'Invalid token' });
        }

        const positionIds = Array.isArray(req.body?.positionIds)
            ? req.body.positionIds.filter(id => typeof id === 'string').slice(0, 200)
            : [];
        if (!positionIds.length) return res.status(400).json({ error: 'positionIds is required' });

        try {
            res.json(await chatMembersOAuth.startAuthorization(email, positionIds));
        } catch (e) {
            LOG_AUTH.error('Failed to start Google Chat members authorization', { userId: email, reason: e.message });
            res.status(500).json({ error: 'Failed to start Google authorization' });
        }
    });

    // Шаг 2: Google возвращает PM сюда; токеном PM добавляем RM-ов в спейс
    app.get('/oauth2/chat-callback', async (req, res) => {
        const param = name => (typeof req.query[name] === 'string' ? req.query[name] : undefined);
        const result = await chatMembersOAuth.completeAuthorization({
            code: param('code'),
            state: param('state'),
            error: param('error')
        });
        res.set('Cache-Control', 'no-store').type('html').send(renderChatCallbackPage(result));
    });

    // Google Chat HTTP endpoint (OSM Bot)
    app.post('/chat-events', async (req, res) => {
        try {
            await verifyChatRequest(req);
        } catch (e) {
            LOG_AUTH.warn('Rejected Google Chat event', { reason: e.message });
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const event = req.body || {};
        const addedSpace = event.chat?.addedToSpacePayload?.space?.name
            || (event.type === 'ADDED_TO_SPACE' && event.space?.name);

        if (addedSpace) {
            return res.status(200).json(chatReply(event,
                `Hi! I am an OSM Bot\nTo link this chat to a project, copy this ID and paste it into the Google Chat Space field:\n*${addedSpace}*`
            ));
        }
        return res.status(200).json({});
    });

    const MANIFEST = {
        "_version": "1.9.0",
        "sap.app": {
            "id": "preview",
            "type": "application",
            "title": "Preview – Projects",
            "description": "Preview Application",
            "dataSources": {
                "mainService": {
                    "uri": "/odata/v4/hr/",
                    "type": "OData",
                    "settings": { "odataVersion": "4.0" }
                }
            }
        },
        "sap.ui5": {
            "flexEnabled": true,
            "extends": {
                "extensions": {
                    "sap.ui.controllerExtensions": {
                        "sap.fe.templates.ListReport.ListReportController#preview::ProjectsListTarget": {
                            "controllerName": "projectmanager.ext.controller.ProjectsListExt"
                        },
                        "sap.fe.templates.ObjectPage.ObjectPageController#ProjectsDetailsTarget": {
                            "controllerName": "projectmanager.ext.controller.ProjectObjectPageExt"
                        },
                        "sap.fe.templates.ObjectPage.ObjectPageController#positionsTarget": {
                            "controllerName": "projectmanager.ext.controller.PositionObjectPageExt"
                        }
                    }
                }
            },
            "dependencies": {
                "minUI5Version": "1.96.0",
                "libs": { "sap.ui.core": {}, "sap.fe.templates": {} }
            },
            "models": {
                "": {
                    "dataSource": "mainService",
                    "preload": true,
                    "settings": {
                        "synchronizationMode": "None",
                        "operationMode": "Server",
                        "autoExpandSelect": true,
                        "earlyRequests": true,
                        "groupId": "$direct"
                    }
                }
            },
            "routing": {
                "routes": [
                    {
                        "name": "ProjectsListRoute",
                        "target": "ProjectsListTarget",
                        "pattern": ":?query:"
                    },
                    {
                        "name": "ProjectsDetailsRoute",
                        "target": "ProjectsDetailsTarget",
                        "pattern": "Projects({key}):?query:"
                    },
                    {
                        "name": "positionsRoute",
                        "target": "positionsTarget",
                        "pattern": "Projects({key})/positions({key2}):?query:"
                    },
                    {
                        "name": "candidatesRoute",
                        "target": "candidatesTarget",
                        "pattern": "Projects({key})/positions({key2})/candidates({key3}):?query:"
                    }
                ],
                "targets": {
                    "ProjectsListTarget": {
                        "type": "Component",
                        "id": "ProjectsListTarget",
                        "name": "sap.fe.templates.ListReport",
                        "options": {
                            "settings": {
                                "contextPath": "/Projects",
                                "initialLoad": true,
                                "controllerExtensions": {
                                    "sap.fe.templates.ListReport.ListReportController": "projectmanager.ext.controller.ProjectsListExt"
                                },
                                "navigation": {
                                    "Projects": { "detail": { "route": "ProjectsDetailsRoute" } }
                                }
                            }
                        }
                    },
                    "ProjectsDetailsTarget": {
                        "type": "Component",
                        "id": "ProjectsDetailsTarget",
                        "name": "sap.fe.templates.ObjectPage",
                        "options": {
                            "settings": {
                                "editableHeaderContent": false,
                                "contextPath": "/Projects",
                                "navigation": {
                                    "positions": { "detail": { "route": "positionsRoute" } }
                                },
                                "controllerExtensions": {
                                    "sap.fe.templates.ObjectPage.ObjectPageController": "projectmanager.ext.controller.ProjectObjectPageExt"
                                },
                                "content": {
                                    "body": {
                                        "sections": {
                                            "AllCandidates": {
                                                "template": "projectmanager.ext.fragment.CandidatesSection",
                                                "title": "All Candidates",
                                                "visible": "{= ${IsActiveEntity} === true || ${HasActiveEntity} === true }"
                                            },
                                            "ProjectFinanceChart": {
                                                "template": "projectmanager.ext.fragment.ProjectFinanceChart",
                                                "title": "Finance Chart",
                                                "visible": "{= (${IsActiveEntity} === true || ${HasActiveEntity} === true) && ${isRM} !== true && ${userInfo>/isDM} !== true }"
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    "positionsTarget": {
                        "type": "Component",
                        "id": "positionsTarget",
                        "name": "sap.fe.templates.ObjectPage",
                        "options": {
                            "settings": {
                                "contextPath": "/Projects/positions",
                                "navigation": {
                                    "candidates": { "detail": { "route": "candidatesRoute" } }
                                },
                                "controllerExtensions": {
                                    "sap.fe.templates.ObjectPage.ObjectPageController": "projectmanager.ext.controller.PositionObjectPageExt"
                                },
                                "content": {
                                    "body": {
                                        "sections": {
                                            "FinanceChart": {
                                                "template": "projectmanager.ext.fragment.FinanceChart",
                                                "title": "Finance Chart",
                                                "visible": "{= ${userInfo>/isDM} !== true }"
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    "candidatesTarget": {
                        "type": "Component",
                        "id": "candidatesTarget",
                        "name": "sap.fe.templates.ObjectPage",
                        "options": {
                            "settings": {
                                "contextPath": "/Projects/positions/candidates",
                                "navigation": {}
                            }
                        }
                    }
                }
            }
        },
        "contentDensities": { "compact": true, "cozy": true },
        "sap.ui": {
            "technology": "UI5",
            "fullWidth": true,
            "deviceTypes": { "desktop": true, "tablet": true, "phone": true }
        },
        "sap.fiori": { "registrationIds": [], "archeType": "transactional" }
    }

    const componentJs = `sap.ui.define(["sap/fe/core/AppComponent", "sap/ui/model/json/JSONModel"], function(AppComponent, JSONModel) {
        "use strict";
        return AppComponent.extend("preview.Component", {
            metadata: { manifest: "json" },
            init: function() {
                AppComponent.prototype.init.apply(this, arguments);
                var oUserModel = new JSONModel({ isDM: false });
                this.setModel(oUserModel, "userInfo");
                fetch("/odata/v4/hr/getUserInfo()")
                    .then(function(response) {
                        if (!response.ok) {
                            throw new Error("Failed to load user permissions");
                        }
                        return response.json();
                    })
                    .then(function(data) {
                        oUserModel.setProperty("/isDM", !!data.isDM);
                    })
                    .catch(function(error) {
                        console.error("Failed to load user permissions:", error);
                    });
            }
        });
    });`

    const preloadContent = `//@ui5-bundle preview/Component-preload.js
// Register local app namespace so UI5 loads fragments/controllers from CAP server, not CDN
sap.ui.loader.config({ paths: { "projectmanager": "/projectmanager/webapp" } });
jQuery.sap.registerPreloadedModules({
"version":"3.0",
"modules":{
  "preview/Component.js": function(){${componentJs}
},
  "preview/manifest.json":'${JSON.stringify(MANIFEST)}'
}});`

    app.get('/api/config', (req, res) => {
        res.json({ appUrl: process.env.APP_URL || 'http://localhost:4004' });
    });

    // Intercept BEFORE cds-fiori registers its router (which happens in 'served' event)
    app.get('/\\$fiori-preview/HRService/Projects/app/Component-preload.js', (req, res) => {
        res.setHeader('Content-Type', 'application/javascript')
        res.send(preloadContent)
    })

    app.get('/\\$fiori-preview/HRService/Projects/app/manifest.json', (req, res) => {
        res.json(MANIFEST)
    })

    app.get('/api/test-logs', (req, res) => {
        const { getLogger } = require('./srv/logger')
        getLogger('ui').info('Test UI log: page opened', { payload: { page: 'TestPage' } });
        getLogger('db').error('Test DB error', {
            entity: 'TestEntity',
            payload: { ID: 123, name: 'sample object that failed' },
            reason: 'Simulated DB failure for testing',
            stack: 'fake-stack-trace'
        });
        getLogger('auth').warn('Test auth warning', { payload: { userId: 'test@example.com' } });
        getLogger('hrm-sync').info('Test HRM sync log');
        getLogger('pnl').warn('Test P&L warning');
        getLogger('notifications').info('Test notification log');
        getLogger('cron').info('Test cron log');

        res.json({ status: 'Test logs fired, check DB / console' });
    });
});

cds.on('listening', ({ server }) => {
    const { Server } = require("socket.io");

    // Теперь мы передаем чистый http.Server
    global.io = new Server(server, {
        cors: { origin: "*" }
    });

    global.io.on('connection', () => {
    });
});