const cds = require('@sap/cds')

// Extend the $fiori-preview for Projects to support 3-level navigation:
// Projects -> Positions -> Candidates
cds.on('bootstrap', app => {

    // ==========================================
    // 1. WEBHOOK ENDPOINT (Google Sheets -> ngrok)
    // ==========================================
    const express = require('express');
    app.use('/api/webhook', express.json());

    app.post('/api/webhook/google-sheets', async (req, res) => {
        const spreadsheetId = req.body.spreadsheetId;
        
        if (!spreadsheetId) {
            return res.status(400).send("No spreadsheetId provided");
        }

        try {
            console.log(`[Webhook] Получен сигнал от таблицы: ${spreadsheetId}`);
            
            // Ищем все проекты с этой ссылкой
            const projects = await cds.db.run(
                SELECT.from('my.hrms.Projects').where(`googleSheetLink like '%${spreadsheetId}%'`)
            );

            if (projects.length === 0) {
                console.log(`[Webhook] Проекты для таблицы ${spreadsheetId} не найдены.`);
                return res.status(404).send("No projects found");
            }

            // ИМПОРТИРУЕМ функцию синхронизации напрямую из нашего файла сервиса
            // (Если твой файл service.js лежит в корне, а не в srv/, поменяй путь на './service')
            const { executeGoogleSync } = require('./srv/service'); 

            // Запускаем прямую синхронизацию с БД для каждого найденного проекта
            for (const proj of projects) {
                console.log(`[Webhook] Запуск синхронизации базы данных для проекта: ${proj.ID}`);
                
                await executeGoogleSync(proj.ID);
                
                console.log(`[Webhook] Проект ${proj.ID} успешно обновлен новыми данными!`);
            }

            res.status(200).send("Sync completed successfully");
        } catch (error) {
            // Теперь если внутри парсера что-то пойдет не так, мы увидим нормальную ошибку в терминале
            console.error("[Webhook Error]:", error);
            res.status(500).send(error.message);
        }
    });

    const MANIFEST = {
        "_version": "1.8.0",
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
                                                "title": "All Candidates"
                                            },
                                            "ProjectFinanceChart": {
                                                "template": "projectmanager.ext.fragment.ProjectFinanceChart",
                                                "title": "Finance Chart"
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
                                                "title": "Finance Chart"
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

    const componentJs = `sap.ui.define(["sap/fe/core/AppComponent"], function(AppComponent) {
        "use strict";
        return AppComponent.extend("preview.Component", { metadata: { manifest: "json" } });
    });`

    const preloadContent = `//@ui5-bundle preview/Component-preload.js
// Register local app namespace so UI5 loads fragments/controllers from CAP server, not CDN
sap.ui.loader.config({ paths: { "projectmanager": "/projectmanager/webapp" } });
jQuery.sap.registerPreloadedModules({
"version":"2.0",
"modules":{
  "preview/Component.js": function(){${componentJs}
},
  "preview/manifest.json":'${JSON.stringify(MANIFEST)}'
}});`

    // Intercept BEFORE cds-fiori registers its router (which happens in 'served' event)
    app.get('/\\$fiori-preview/HRService/Projects/app/Component-preload.js', (req, res) => {
        res.setHeader('Content-Type', 'application/javascript')
        res.send(preloadContent)
    })

    app.get('/\\$fiori-preview/HRService/Projects/app/manifest.json', (req, res) => {
        res.json(MANIFEST)
    })
});

cds.on('listening', ({ server }) => { // <--- ДОБАВЛЕНЫ ФИГУРНЫЕ СКОБКИ
    const { Server } = require("socket.io");
    
    // Теперь мы передаем чистый http.Server
    global.io = new Server(server, { 
        cors: { origin: "*" } 
    });

    global.io.on('connection', (socket) => {
        console.log("[Socket.IO] Fiori клиент подключился к сокетам!");
    });
});