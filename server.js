const cds = require('@sap/cds')
const express = require('express')
const path = require('path')
const jwt = require('jsonwebtoken')
// const { verifyKeycloakToken } = require('./srv/auth')
// const googleOAuth = require('./srv/google-oauth')

const { getLogger } = require('./srv/utils/logger-service')
const LOG_AUTH = getLogger('auth')
const LOG_SYS = getLogger('system');
const { requestContext } = require('./srv/utils/get-request-context');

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
        
        if (username === process.env.TECH_ADMIN_USER && password === process.env.TECH_ADMIN_PASS) {
            const token = jwt.sign({ email: username, role: 'Admin'}, process.env.TECH_JWT_SECRET, { expiresIn: '12h' });
            LOG_AUTH.info('Technical login succeeded', { userId: username, payload: { role: 'Admin' } })
            return res.json({ token });
        }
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


        res.status(401).json({ error: 'Invalid username or password' });
    });

    // Есть ли у текущего сотрудника уже привязанный googleId (для скрытия кнопки Connect).
    // app.get('/auth/google/status', async (req, res) => {
    //     const authHeader = req.headers.authorization;
    //     if (!authHeader || !authHeader.startsWith('Bearer ')) {
    //         return res.status(401).json({ error: 'Missing Bearer token' });
    //     }
    //     try {
    //         const email = await verifyKeycloakToken(authHeader.split(' ')[1]);
    //         const emp = await cds.db.run(
    //             SELECT.one.from('my.hrms.Employees').where({ email })
    //         );

    //         if (!emp) {
    //             return res.json({ connected: true });
    //         }

    //         res.json({ connected: !!(emp && emp.googleId) });
    //     } catch (e) {
    //         console.error('[Google OAuth status error]', e.message);
    //         res.status(401).json({ error: 'Invalid token' });
    //     }
    // });

    // // Шаг 1: аутентифицированный сотрудник просит ссылку на Google-консент.
    // app.get('/auth/google/connect', async (req, res) => {
    //     const authHeader = req.headers.authorization;
    //     if (!authHeader || !authHeader.startsWith('Bearer ')) {
    //         return res.status(401).json({ error: 'Missing Bearer token' });
    //     }
    //     try {
    //         const email = await verifyKeycloakToken(authHeader.split(' ')[1]);
    //         res.json({ url: googleOAuth.buildAuthUrl(email) });
    //     } catch (e) {
    //         console.error('[Google OAuth connect error]', e.message);
    //         res.status(401).json({ error: 'Invalid token' });
    //     }
    // });

    // // Шаг 2: Google возвращает браузер сюда после согласия пользователя.
    // app.get('/oauth2callback', async (req, res) => {
    //     const { code, state, error } = req.query;
    //     if (error) {
    //         return res.redirect(`/connect-google.html?status=error&reason=${encodeURIComponent(error)}`);
    //     }
    //     try {
    //         const { googleId, email } = await googleOAuth.handleCallback(code, state);
    //         const updatedRows = await cds.db.run(
    //             UPDATE('my.hrms.Employees').set({ googleId }).where({ email })
    //         );

    //         if (updatedRows === 0) {
    //             return res.redirect(`/connect-google.html?status=error&reason=${encodeURIComponent('Сотрудник не найден в базе данных. Сначала добавьте его в систему.')}`);
    //         }

    //         res.redirect('/connect-google.html?status=success');
    //     } catch (e) {
    //         console.error('[Google OAuth callback error]', e.message);
    //         res.redirect(`/connect-google.html?status=error&reason=${encodeURIComponent(e.message)}`);
    //     }
    // });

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