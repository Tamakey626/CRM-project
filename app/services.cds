using {HRService as service} from '../srv/service';

// --- НАСТРОЙКИ ПРОЕКТОВ ---
annotate service.Projects with @(
    UI.SelectionFields : [
        status,    
        positionStatus
    ]
);
annotate service.Projects with {
    
    @Common.ValueListWithFixedValues : true
    status @(
        Common.Label : 'Filter Projects By Status',
        Common.ValueList : {
            CollectionPath : 'ProjectStatuses',
            PresentationVariantQualifier : 'SortByOrder',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : status,      // Maps directly to String status
                    ValueListProperty : 'code'      // Compares with 'code' in CSV
                }
            ]
        }
    );
};
annotate service.Projects with {
    @Common.ValueListWithFixedValues : true
    positionStatus @(
        Common.Label :'Filter Positions By Status',
        Common.ValueList : {
            CollectionPath : 'PositionStatuses',
            PresentationVariantQualifier : 'SortByOrder',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : positionStatus,
                    ValueListProperty : 'code'
                }
            ]
        }
    );
};
annotate service.ProjectStatuses with @(
    UI.PresentationVariant #SortByOrder : {
        SortOrder : [
            {
                $Type     : 'Common.SortOrderType',
                Property  : sortOrder,
                Descending: false
            }
        ]
    }
);
annotate service.PositionStatuses with @(
    UI.PresentationVariant #SortByOrder : {
        SortOrder : [
            {
                $Type     : 'Common.SortOrderType',
                Property  : sortOrder,
                Descending: false
            }
        ]
    }
);
annotate service.Projects with @(
    UI.LineItem                  : [
        {
            Value: name,
            Label: 'Project Name',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value: ownerEmail,
            Label: 'Project Manager Email',
            @HTML5.CssDefaults : {width : '16%'}
        },
        {
            Value: budget,
            Label: 'Total Budget',
            @HTML5.CssDefaults : {width : '8%'}
        },
        {
            Value: usedBudget,
            Label: 'Used Budget',
            @HTML5.CssDefaults : {width : '8%'}
        },
        {
            Value: duration,
            Label: 'Duration',
            @HTML5.CssDefaults : {width : '6%'}
        },
        {
            Value: startDate,
            Label: 'Start Date',
            @HTML5.CssDefaults : {width : '7%'}
        },
        {
            Value: endDate,
            Label: 'End Date',
            @HTML5.CssDefaults : {width : '7%'}
        },
        {
            Value: createdBy,
            Label: 'Created By',
            @HTML5.CssDefaults : {width : '17%'}
        },
        {
            Value      : status,
            Label      : 'Status',
            Criticality: criticality,
            @HTML5.CssDefaults : {width : '11%'},
            ![@UI.Importance] : #High
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.startProject',
            Label : 'Start Project',
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.finishProject',
            Label : 'Finish Project',
        },
        { Value: isDM, ![@UI.Hidden] : true },
        { Value: isRM, ![@UI.Hidden] : true }
    ],

    UI.HeaderInfo                : {
        TypeName      : 'Project',
        TypeNamePlural: 'Projects',
        Title         : {Value: name},
        Description   : {Value: description}
        
    },

    UI.Identification            : [
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.startProject',
            Label : 'Start Project',
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'isRM'}, true]}, 
                {$Eq: [{$Path: 'isDM'}, true]},
                {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                {$Eq: [{$Path: 'status'}, 'Active']}
            ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.finishProject',
            Label : 'Finish Project',
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'isRM'}, true]}, 
                {$Eq: [{$Path: 'isDM'}, true]},
                {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                {$Ne: [{$Path: 'status'}, 'Active']}
            ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.addPosition',
            Label : 'Add Position',
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'isRM'}, true]},
                {$Eq: [{$Path: 'isDM'}, true]},
                {$And: [
                    {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                    {$Eq: [{$Path: 'HasActiveEntity'}, false]}
                ]}
            ]}}
        }
    ],

    UI.HeaderFacets : [
        {
            $Type     : 'UI.ReferenceFacet',
            Target    : '@UI.DataPoint#Status',
            @UI.Hidden: {$edmJson: {$And: [
                {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                {$Eq: [{$Path: 'HasActiveEntity'}, false]}
            ]}}
        },
        {
            $Type     : 'UI.ReferenceFacet',
            Target    : '@UI.DataPoint#Profitability',
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'isRM'}, true]},
                {$Eq: [{$Path: 'isDM'}, true]},
                {$And: [
                    {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                    {$Eq: [{$Path: 'HasActiveEntity'}, false]}
                ]}
            ]}}
        }
    ],

    UI.DataPoint #Status         : {
        Value      : status,
        Title      : 'Current Status',
        Criticality: criticality,
    },

    UI.Facets                    : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Project Details',
            Target: '@UI.FieldGroup#Main'
        },
        {
            $Type     : 'UI.ReferenceFacet',
            Label     : 'Additional Details',
            Target    : '@UI.FieldGroup#Extra',
            @UI.Hidden: {$edmJson: {$And: [
                {$Eq: [
                    {$Path: 'IsActiveEntity'},
                    false
                ]},
                {$Eq: [
                    {$Path: 'HasActiveEntity'},
                    false
                ]}
            ]}}
        },
        {
            $Type     : 'UI.ReferenceFacet',
            Label     : 'Financial Overview',
            Target    : '@UI.FieldGroup#ProjectFinance',
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'isRM'}, true]},
                {$Eq: [{$Path: 'isDM'}, true]},
                {$And: [
                    {$Eq: [{$Path: 'IsActiveEntity'}, false]},
                    {$Eq: [{$Path: 'HasActiveEntity'}, false]}
                ]}
            ]}}
        },
        {
            $Type     : 'UI.ReferenceFacet',
            Label     : 'Positions',
            Target    : 'positions/@UI.LineItem#PosObjPage', 
            @UI.Hidden: {$edmJson: {$And: [
                {$Eq: [
                    {$Path: 'IsActiveEntity'},
                    false
                ]},
                {$Eq: [
                    {$Path: 'HasActiveEntity'},
                    false
                ]}
            ]}}
        }
    ],

    UI.FieldGroup #Main          : {Data: [
        { Value: isDM, ![@UI.Hidden] : true },
        { Value: isRM, ![@UI.Hidden] : true },
        { Value: isSyncEnabled, ![@UI.Hidden] : true },
        { Value: isGiveAccessEnabled, ![@UI.Hidden] : true },
        {
            Value: name,
            Label: 'Project Name'
        },
        {
            Value: googleSheetLink,
            Label: 'Google Sheet URL',
            @UI.Hidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } }
        },
        {
            Value: googleChatWebhook,
            Label: 'Google Chat Webhook URL',
            @UI.Hidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } }
        }
    ]},

    UI.FieldGroup #Extra         : {Data: [
        {
            Value: description,
            Label: 'Description'
        },
        {
            Value: ownerEmail,
            Label: 'Project Manager Email'
        },
        {
            Value: startDate,
            Label: 'Start Date'
        },
        {
            Value: endDate,
            Label: 'End Date'
        },
        {
            Value: budget,
            Label: 'Total Budget',
            @UI.Hidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } }
        },
        {
            Value: usedBudget,
            Label: 'Currently Used Budget',
            @UI.Hidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } }
        },
        {
            Value: duration,
            Label: 'Duration (months)'
        }
    ]},

    UI.FieldGroup #ProjectFinance: {Data: [
        {
            Value: totalPaid,
            Label: 'Total Paid (Hours)'
        },
        {
            Value: totalWorked,
            Label: 'Total Worked (Hours)'
        },
        {
            Value: totalNetProfit,
            Label: 'Total Net Profit (USD)'
        }
    ]}
);
annotate HRService.Projects with @(
    UI.SelectionVariant #AllProjects:{
        Text:'All Projects'
    }
);

annotate service.Projects with actions {
    startProject @(Common.SideEffects: {TargetProperties: [
        'in/status',
        'in/criticality',
        'in/isStartProjectEnabled',
        'in/isFinishProjectEnabled' // Добавили, чтобы переключать кнопки
    ]});

    // --- ДОБАВЛЯЕМ СЮДА ---
    finishProject @(Common.SideEffects: {TargetProperties: [
        'in/status',
        'in/criticality',
        'in/isStartProjectEnabled',
        'in/isFinishProjectEnabled'
    ]});
    // ----------------------

    syncPnL      @(Common.SideEffects: {
        TargetEntities  : [
            'in/positions'
        ],
        TargetProperties: [
            'in/usedBudget',
            'in/totalPaid',
            'in/totalWorked',
            'in/totalNetProfit',
            'in/profitCoefficient'
        ]
    });
};

// --- НАСТРОЙКИ ПОЗИЦИЙ ---
annotate service.Positions with @(
    Capabilities.DeleteRestrictions : { Deletable : true },
    UI.DeleteHidden: { $edmJson: { $Or: [
        { $Eq: [ { $Path: 'isRM' }, true ] },
        { $Eq: [ { $Path: 'isDM' }, true ] },
        { $Eq: [ { $Path: 'isDeletable' }, false ] }
    ]}},
    UI.UpdateHidden: { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } } 
);

annotate service.Positions with {
    @Common.ValueListWithFixedValues : true
    positionStatus @(
        Common.ValueList : {
            CollectionPath : 'PositionStatuses',
            Parameters     : [
                {
                    $Type             : 'Common.ValueListParameterInOut',
                    LocalDataProperty : positionStatus,
                    ValueListProperty : 'code'
                },
                {
                    $Type             : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty : 'name'
                }
            ]
        },
        Common.Label : 'Position Status'
    );
};


annotate service.Positions with @(
    UI.SelectionVariant #AllOpenPositions : {
        Text : 'Open Positions'
    },
    UI.CreateHidden                : true,
    UI.LineItem  #PosObjPage                  : [
        {
            Value: title,
            Label: 'Role Title',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value: stack,
            Label: 'Tech Stack',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value: grade,
            Label: 'Grade',
            @HTML5.CssDefaults : {width : '15%'}
        },
        {
            Value: responsible,
            Label: 'Responsible RM',
            @HTML5.CssDefaults : {width : '25%'}
        },
        {
            Value: location,
            Label: 'Location',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: startDate,
            Label: 'Start Date',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: endDate,
            Label: 'End Date',
            @HTML5.CssDefaults : {width : '10%'}
        },
        // {
        //     Value: parserCell,
        //     Label: 'Positions Cell'
        // },
        // {
        //     Value: plannedCost,
        //     Label: 'Planned Cost (Gross)'
        // },
        {
            Value      : positionStatus,
            Label      : 'Status',
            Criticality: criticality,
            @HTML5.CssDefaults : {width : '10%'},
            ![@UI.Importance] : #High,
        },
        { Value: isRM, ![@UI.Hidden] : true },
        { Value: isDM, ![@UI.Hidden] : true },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.sendRequest',
            Label : 'Send Request',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
            {$Eq: [{$Path: 'project/isRM'}, true]}, 
            {$Eq: [{$Path: 'project/isDM'}, true]}
        ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.cancelRequest',
            Label : 'Cancel Request',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'project/isRM'}, true]}, 
                {$Eq: [{$Path: 'project/isDM'}, true]}
            ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.cancelPosition',
            Label : 'Cancel Position',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'project/isRM'}, true]}, 
                {$Eq: [{$Path: 'project/isDM'}, true]}
            ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.cancelPosition',
            Label : 'Cancel Position',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'project/isRM'}, true]}, 
                {$Eq: [{$Path: 'project/isDM'}, true]}
            ]}}
        }
    ],
    UI.LineItem                    : [
        {
            Value: title,
            Label: 'Role Title',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value:project.name,
            Label:'Project Name',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value: stack,
            Label: 'Tech Stack',
            @HTML5.CssDefaults : {width : '9%'}
        },
        {
            Value: grade,
            Label: 'Grade',
            @HTML5.CssDefaults : {width : '6%'}
        },
        {
            Value: responsible,
            Label: 'Responsible RM',
            @HTML5.CssDefaults : {width : '15%'}
        },
        {
            Value: startDate,
            Label: 'Start Date',
            @HTML5.CssDefaults : {width : '7%'}
        },
        {
            Value: endDate,
            Label: 'End Date',
            @HTML5.CssDefaults : {width : '7%'}
        },
        {
            Value: location,
            Label: 'Location',
            @HTML5.CssDefaults : {width : '7%'}
        },
        // {
        //     Value: parserCell,
        //     Label: 'Positions Cell'
        // },
        {
            Value: plannedCost,
            Label: 'Planned Cost (Gross)',
            @HTML5.CssDefaults : {width : '12%'},
            @UI.Hidden: { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } }
        },
        { Value: isRM, ![@UI.Hidden] : true },
        { Value: isDM, ![@UI.Hidden] : true },
        {
            Value      : positionStatus,
            Label      : 'Status',
            Criticality: criticality,
            ![@UI.Importance] : #High,
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.sendRequest',
            Label : 'Send Request',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
            {$Eq: [{$Path: 'project/isRM'}, true]}, 
            {$Eq: [{$Path: 'project/isDM'}, true]}
        ]}}
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.cancelRequest',
            Label : 'Cancel Request',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: {$edmJson: {$Or: [
                {$Eq: [{$Path: 'project/isRM'}, true]}, 
                {$Eq: [{$Path: 'project/isDM'}, true]}
            ]}}
        }
    ],
    UI.HeaderInfo                  : {
        TypeName      : 'Position',
        TypeNamePlural: 'Positions',
        Title         : {Value: title},
    },
    UI.HeaderFacets                : [{
        $Type : 'UI.ReferenceFacet',
        Target: '@UI.DataPoint#PositionStatus'
    }],
    UI.DataPoint #PositionStatus   : {
        Value      : positionStatus,
        Title      : 'Status',
        Criticality: criticality
    },
    UI.Facets                      : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Position Details',
            Target: '@UI.FieldGroup#Details'
        },
        {
            $Type : 'UI.CollectionFacet',
            Label : 'Role Description & Requirements',
            ID    : 'JobDescriptionCollection',
            Facets: [
                {
                    $Type : 'UI.ReferenceFacet',
                    Label : 'Tasks',
                    Target: '@UI.FieldGroup#Tasks'
                },
                {
                    $Type : 'UI.ReferenceFacet',
                    Label : 'Requirements',
                    Target: '@UI.FieldGroup#Reqs'
                },
                {
                    $Type : 'UI.ReferenceFacet',
                    Label : 'Notes',
                    Target: '@UI.FieldGroup#Notes'
                }
            ]
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Proposed Candidates',
            Target: 'candidates/@UI.LineItem'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Financial Allocation Map',
            Target: 'monthlyFinance/@UI.PresentationVariant',
            @UI.Hidden: isDM
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Financial Summary',
            Target: '@UI.FieldGroup#FinancialSummary',
            @UI.Hidden: isDM
        }
    ],
    UI.Identification              : [{
        $Type : 'UI.DataFieldForAction',
        Action: 'HRService.addCandidate',
        Label : 'Add Candidate',
        @UI.Hidden: isDM
    }],
    UI.FieldGroup #Details         : {Data: [
        { Value: isDM, ![@UI.Hidden] : true },
        { Value: isRM, ![@UI.Hidden] : true },
        {
            Value: title,
            Label: 'Role Title'
        },
        {
            Value: stack,
            Label: 'Tech Stack'
        },
        {
            Value: grade,
            Label: 'Grade'
        },
        {
            Value: responsible,
            Label: 'Responsible RM'
        },
        {
            Value: location,
            Label: 'Location'
        },
        // {
        //     Value: parserCell,
        //     Label: 'Positions Cell',
        //     @UI.Hidden : isRM
        // },
        {
            Value: plannedCost,
            Label: 'Planned Cost (Gross)',
            @UI.Hidden: isDM
        },
        {
            Value: startDate,
            Label: 'Start Date'
        },
        {
            Value: endDate,
            Label: 'End Date'
        }
    ]},
    UI.FieldGroup #Tasks : {Data: [
        { Value: tasks }
    ]},

    UI.FieldGroup #Reqs : {Data: [
        { Value: requirements }
    ]},

    UI.FieldGroup #Notes : {Data: [
        { Value: notes }
    ]},
    UI.FieldGroup #FinancialSummary: {Data: [
        {
            Value: totalPaid,
            Label: 'Total Paid (Hours)'
        },
        {
            Value: totalWorked,
            Label: 'Total Worked (Hours)'
        },
        {
            Value: totalNetProfit,
            Label: 'Total Net Profit (USD)'
        }
    ]}
);

annotate service.Candidates with actions {
    approve         @(Common.SideEffects: {
        TargetEntities  : [
            'in/position',                           // Обновляет Позицию
            'in/position/project',                   // Обновляет Проект
            'in/position/project/candidatesList'  // Обновляет таблицу "All Candidates"
        ],
        // Добавляем обновление самого кандидата!
        TargetProperties: [
            'in/status',
            'in/criticality',
            'in/isActionEnabled'
        ]
    });

    rejectCandidate @(Common.SideEffects: {
        TargetEntities  : [
            'in/position',
            'in/position/project',
            'in/position/project/candidatesList'
        ],
        // Добавляем обновление самого кандидата!
        TargetProperties: [
            'in/status',
            'in/criticality',
            'in/rejectReason',
            'in/isActionEnabled'
        ]
    });

    quickEditCandidate @Common.SideEffects: {
        TargetProperties: [
            'in/cost',
            'in/startDate',
            'in/endDate',
            'in/position/project/usedBudget'
        ]
    };

    removeCandidate @Common.SideEffects: {
        TargetEntities: [
            'in/position/candidates',
            'in/position/project',
            'in/position'
        ]
    };
};

annotate service.Positions with @(Common.SideEffects #RefreshCandidatesList: {
    SourceEntities: [candidates],
    TargetEntities: [
        candidates,
        project
    ]
});


annotate service.Candidates with @(
    UI.CreateHidden              : true,
    UI.DeleteHidden              : { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } },
    UI.UpdateHidden              : { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } },
    UI.LineItem                  : [
        {
            Value: employee.fullName,
            Label: 'Candidate Name',
            @HTML5.CssDefaults : {width : '20%'}
        },
        {
            Value: employee.location,
            Label: 'Location',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: cost,
            Label: 'Cost',
            @HTML5.CssDefaults : {width : '10%'},
            @UI.Hidden: { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } }
        },
        {
            Value: startDate,
            Label: 'Start Date',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: endDate,
            Label: 'End Date',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: employee.grade,
            Label: 'Grade',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value: employee.department,
            Label: 'Department',
            @HTML5.CssDefaults : {width : '10%'}
        },
        {
            Value      : status,
            Label      : 'Status',
            Criticality: criticality,
            @HTML5.CssDefaults : {width : '10%'}

        },
        // {
        //     Value: rejectReason,
        //     Label: 'Reason for Rejection'
        // },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.approve',
            Label : 'Approve',
            @UI.Hidden: position.isRM
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.rejectCandidate',
            Label : 'Reject',
            @UI.Hidden: position.isRM
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.quickEditCandidate',
            Label : 'Edit',
            Inline: true,
            ![@UI.Importance] : #High,
            @UI.Hidden: isDM
        },

        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.removeCandidate',
            Label : 'Delete',
            InvocationGrouping: #ChangeSet,
            @UI.Hidden: isDM
        },
        { Value: isDM, ![@UI.Hidden] : true },
        { Value: isRM, ![@UI.Hidden] : true }
    ],

    UI.HeaderInfo                : {
        TypeName      : 'Candidate',
        TypeNamePlural: 'Candidates',
        Title         : {Value: employee.fullName},
        Description   : {Value: status}
    },

    UI.HeaderFacets              : [{
        $Type : 'UI.ReferenceFacet',
        Target: '@UI.DataPoint#CandidateStatus'
    }],
    UI.DataPoint #CandidateStatus: {
        Value      : status,
        Title      : 'Status',
        Criticality: criticality
    },

    UI.Identification            : [
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.approve',
            Label : 'Approve',
            @UI.Hidden : isRM
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.rejectCandidate',
            Label : 'Reject',
            @UI.Hidden : isRM
        }
    ],

    UI.Facets                    : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Candidate Details',
            Target: '@UI.FieldGroup#CandidateMain'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Employee Profile',
            Target: '@UI.FieldGroup#EmployeeInfo'
        }
    ],

    UI.FieldGroup #CandidateMain : {Data: [

        {
            Value: cost,
            Label: 'Cost',
            @UI.Hidden: { $edmJson: { $Eq: [ { $Path: 'isDM' }, true ] } }
        },
        {
            Value: startDate,
            Label: 'Start Date'
        },
        {
            Value: endDate,
            Label: 'End Date'
        },
        {
            Value: rejectReason,
            Label: 'Reason for Rejection'
        }
    ]},

    UI.FieldGroup #EmployeeInfo  : {Data: [
        {
            Value: employee.fullName,
            Label: 'Full Name'
        },
        {
            Value: employee.email,
            Label: 'Email'
        },
        {
            Value: employee.grade,
            Label: 'Grade'
        },
        {
            Value: employee.department,
            Label: 'Department'
        },
        {
            Value: employee.location,
            Label: 'Location'
        },
        {
            $Type : 'UI.DataFieldWithUrl',
            Value : 'Open in HRM System',
            Url   :  employee.profileLink,
            Label : 'HRM Link'
        }
    ]}
);

// --- ВЫПАДАЮЩИЙ СПИСОК (VALUE HELP) ДЛЯ КАНДИДАТОВ ---
annotate service.Candidates with {
    employee @(
        Common.Text           : employee.fullName,
        Common.TextArrangement: #TextOnly,
        Common.ValueList      : {
            CollectionPath: 'Employees',
            Parameters    : [
                {
                    $Type            : 'Common.ValueListParameterInOut',
                    LocalDataProperty: employee_ID,
                    ValueListProperty: 'ID',
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'grade',
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'department',
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'location',
                }
            ]
        }
    );
};

// --- НАСТРОЙКИ КОЛОНОК ДЛЯ ТАБЛИЦЫ ФИНАНСОВ ---
annotate service.PositionMonthlyFinance with @(UI.LineItem: [
    {
        Value: month,
        Label: 'Month / Period',
        @HTML5.CssDefaults : {width : '23%'}
    },
    {
        Value: paid,
        Label: 'Paid (Hours)',
        @HTML5.CssDefaults : {width : '23%'}
    },
    {
        Value: worked,
        Label: 'Worked (Hours)',
        @HTML5.CssDefaults : {width : '23%'}
    },
    {
        Value: netProfit,
        Label: 'Net Profit (USD)',
        @HTML5.CssDefaults : {width : '23%'}
    },
    {
        $Type : 'UI.DataFieldForAction',
        Action: 'HRService.quickEditFinance',
        Label : 'Quick Edit',
        Inline: true,
        @UI.Hidden: {$edmJson: {$Or: [
            {$Eq: [{$Path: 'position/isRM'}, true]}, 
            {$Eq: [{$Path: 'position/isDM'}, true]}
        ]}},
        @HTML5.CssDefaults : {width : '8%'}
    }
],
);

annotate service.PositionMonthlyFinance with @(
    Capabilities.InsertRestrictions: {Insertable: false},
    Capabilities.DeleteRestrictions: {Deletable: false},
    UI.PresentationVariant         : {
        MaxItems      : 12,
        SortOrder     : [{
            $Type     : 'Common.SortOrderType',
            Property  : month,
            Descending: false
        }],
        Visualizations: ['@UI.LineItem']
    }
);

// --- ЭКШЕНЫ И ПОБОЧНЫЕ ЭФФЕКТЫ ---
// 1. Глобальный сброс кэша: если изменились кандидаты, Проект обязан обновиться
annotate service.Positions with @(
    Common.SideEffects #ForceProjectRefresh: {
        SourceEntities: [ candidates ],
        TargetEntities: [ project, project.candidatesList, project.positions ]
    }
);

// 2. Блок самого экшена (строго в таком синтаксисе!)
annotate service.Positions with actions {
    addCandidate @(
        Common.SideEffects: {
            TargetEntities: [
                'in/candidates',                // обновляет кандидатов на Позиции
                'in/project',                   // обновляет шапку Проекта
                'in/project/candidatesList'    // обновляет таблицу кандидатов на Проекте
            ],
            TargetProperties: [
                'in/status',
                'in/criticality',
                'in/isActionEnabled'
            ]
        }
    );
};

annotate service.Positions with {
    responsible @(Common.ValueList: {
        Label         : 'Select Resource Manager',
        CollectionPath: 'ResourceManagers',
        Parameters    : [
            {
                $Type            : 'Common.ValueListParameterInOut',
                LocalDataProperty: responsible,
                ValueListProperty: 'email'
            },
            {
                $Type            : 'Common.ValueListParameterDisplayOnly',
                ValueListProperty: 'fullName'
            },
            {
                $Type            : 'Common.ValueListParameterDisplayOnly',
                ValueListProperty: 'location'
            }
        ]
    })
};

annotate service.Positions with {
    location @(Common.ValueList: {
        Label         : 'Select Location',
        CollectionPath: 'Locations',
        Parameters    : [{
            $Type            : 'Common.ValueListParameterInOut',
            LocalDataProperty: location,
            ValueListProperty: 'name'
        }]
    })
};

annotate service.Projects with actions {
    addPosition(location @(Common.ValueList: {
        Label: 'Select Location',
        CollectionPath: 'Locations',
        Parameters: [{ $Type: 'Common.ValueListParameterInOut', LocalDataProperty: location, ValueListProperty: 'name' }]
    }));
};

annotate service.Projects with @(UI.DataPoint #Profitability: {
    Value                 : profitCoefficient,
    Title                 : 'ROI (Profit / Cost)',
    TargetValue           : 1.00,
    // Benchmark target (100% return)
    CriticalityCalculation: {
        $Type                 : 'UI.CriticalityCalculationType',
        ImprovementDirection  : #Maximize,
        DeviationRangeLowValue: 0.20,
        // Anything below 0.20 turns Yellow
        ToleranceRangeLowValue: 0.00 // Anything below 0.00 turns Red (Loss)
    }
});

annotate service.Candidates with @(Common.SideEffects #CandidateChanged: {
    SourceProperties: [
        employee.fullName,
        cost
    ],
    TargetProperties: ['status']
});

annotate service.Employees with {
    ID @(
        Common.Text           : fullName,
        Common.TextArrangement: #TextOnly
    );
};

annotate service.Projects with actions {
    addPosition @(Common.SideEffects: {
        TargetEntities: ['in/positions'],
        TargetProperties: [
            'in/status', 
            'in/criticality', 
            'in/isStartProjectEnabled', 
            'in/isSendRequestEnabled'
        ]
    });
};

// --- ДАШБОРД ОТКРЫТЫХ ПОЗИЦИЙ ---
annotate service.OpenPositions with @(
    Capabilities.InsertRestrictions: {Insertable: false},
    Capabilities.UpdateRestrictions: {Updatable: false},
    Capabilities.DeleteRestrictions: {Deletable: false},
    UI.LineItem                    : [
        {
            Value: title,
            Label: 'Position Title'
        },
        {
            Value: projectName,
            Label: 'Project'
        },
        {
            Value: stack,
            Label: 'Tech Stack'
        },
        {
            Value: grade,
            Label: 'Grade'
        },
        {
            Value: responsible,
            Label: 'Responsible RM'
        },
        {
            Value: location,
            Label: 'Location'
        },
        {
            Value: projectStartDate,
            Label: 'Project Start'
        },
        {
            Value: projectEndDate,
            Label: 'Project End'
        },
        {
            Value: projectStatus,
            Label: 'Project Status'
        },
        {
            $Type : 'UI.DataField',
            Value : project_ID,
            ![@UI.Hidden] : true  
        }
    ],
    UI.HeaderInfo                  : {
        TypeName      : 'Open Position',
        TypeNamePlural: 'Open Positions',
        Title         : {Value: title},
        Description   : {Value: projectName}
    },
    UI.SelectionFields             : [
        stack,
        grade,
        responsible,
        location
    ]
);

annotate service.PositionMonthlyFinance with actions {
    quickEditFinance @Common.SideEffects: {
        TargetProperties: [
            'in/paid',
            'in/worked',
            'in/netProfit',
            'in/position/totalPaid',
            'in/position/totalWorked',
            'in/position/totalNetProfit',
            'in/position/startDate',
            'in/position/endDate',
            'in/position/project/startDate',
            'in/position/project/endDate',
            'in/position/project/duration'
        ],
        TargetEntities  : ['in/position/monthlyFinance']
    }
};

annotate service.Projects with {
    ownerEmail @(Common.ValueList: {
        Label         : 'Select Project Manager',
        CollectionPath: 'ProjectManagers',
        // <--- ИДЕТ В СПИСОК ПМов
        Parameters    : [
            {
                $Type            : 'Common.ValueListParameterInOut',
                LocalDataProperty: ownerEmail,
                ValueListProperty: 'email'
            },
            {
                $Type            : 'Common.ValueListParameterDisplayOnly',
                ValueListProperty: 'lastName'
            },
            {
                $Type            : 'Common.ValueListParameterDisplayOnly',
                ValueListProperty: 'firstName'
            },
            {
                $Type            : 'Common.ValueListParameterDisplayOnly',
                ValueListProperty: 'location'
            }
        ]
    })
};

annotate service.Projects with {
    usedBudget     @Core.Computed;
    totalPaid      @Core.Computed;
    totalWorked    @Core.Computed;
    totalNetProfit @Core.Computed;
};

annotate service.Positions with {
    totalPaid      @Core.Computed;
    totalWorked    @Core.Computed;
    totalNetProfit @Core.Computed;
};

annotate service.Projects with {
    name            @title: 'Project Name'  @Common.FieldControl: #Mandatory;
    googleSheetLink @Common.FieldControl: #Mandatory;
    googleChatWebhook @Common.FieldControl: #Mandatory;
    duration        @Common.FieldControl: #ReadOnly;
};

annotate service.Positions with actions {
    sendRequest @(Common.SideEffects: {
        TargetEntities: [
            'in',
            'in/project'
        ],
        TargetProperties: [
                'in/positionStatus',
                'in/criticality',
                'in/isSendRequestEnabled',
                'in/isCancelRequestEnabled'
            ]
        }
    );
    
    cancelRequest @(Common.SideEffects: {
        TargetEntities: [
            'in',
            'in/project'
        ],
        TargetProperties: [
                'in/positionStatus',
                'in/criticality',
                'in/isSendRequestEnabled',
                'in/isCancelRequestEnabled'
            ]
        }
    );
};

annotate service.Projects with @(   
    UI.DeleteHidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } },
    UI.UpdateHidden : { $edmJson: { $Or: [ { $Eq: [ { $Path: 'isRM' }, true ] }, { $Eq: [ { $Path: 'isDM' }, true ] } ] } }
);

annotate service.Projects with {
    description     @(Common.FieldControl: editControl);
    ownerEmail      @(Common.FieldControl: editControl);
    budget          @(Common.FieldControl: editControl);
    startDate       @(Common.FieldControl: editControl);
    endDate         @(Common.FieldControl: editControl);
};

annotate service.Positions with {
    title           @(
        Common.FieldControl: editControl,
        Common.ValueListWithFixedValues: true,
        Common.ValueList: {
            Label: 'Select Position',
            CollectionPath: 'PositionDepartments',
            Parameters: [
                {
                    $Type: 'Common.ValueListParameterInOut',
                    LocalDataProperty: title,
                    ValueListProperty: 'positionTitle'
                }
            ]
        }
    );
    stack           @(Common.FieldControl: editControl);
    grade           @(Common.FieldControl: editControl);
    tasks           @(Common.FieldControl: editControl);
    requirements    @(Common.FieldControl: editControl);
    notes           @(Common.FieldControl: editControl);
    responsible     @(Common.FieldControl: editControl);
    location        @(Common.FieldControl: editControl);
    parserCell      @(Common.FieldControl: editControl);
    plannedCost     @(Common.FieldControl: editControl);
    startDate       @(Common.FieldControl: editControl);
    endDate         @(Common.FieldControl: editControl);
};


annotate service.Positions with actions {
    cancelPosition @(Common.SideEffects: {
        TargetEntities: [
            'in/candidates',                 // Обновляет таблицу кандидатов внутри позиции
            'in/monthlyFinance',             // Обновляет таблицу финансов
            'in/project',                    // Обновляет шапку проекта
            'in/project/candidatesList',     // Обновляет кастомную таблицу всех кандидатов в проекте
            'in/project/positions'           // Обновляет список позиций в проекте
        ],
        TargetProperties: [
            'in/status',
            'in/criticality',
            'in/isDeletable',
            'in/isCancelPositionEnabled',
            'in/isActionEnabled'
        ]
    });
};

annotate service.Positions with {
    status @(
        Core.Computed,
        Common.FieldControl : #ReadOnly
    );
};

annotate service.Candidates with {
    status @(
        Core.Computed,
        Common.FieldControl : #ReadOnly
    );
};

annotate service.PositionDepartments with @(
    UI.HeaderInfo : {
        TypeName : 'Position to Department',
        TypeNamePlural : 'Positions to Departments',
        Title : { Value : positionTitle }
    },
    UI.SelectionVariant #AllPositions : {
        Text : 'All Default Positions'
    },
    UI.LineItem : [
        { Value : positionTitle, Label : 'Position Title', @HTML5.CssDefaults : {width : '50%'} },
        { Value : defaultDepartment.department, Label : 'Default Department', @HTML5.CssDefaults : {width : '50%'} }
    ],
    UI.SelectionFields : [ positionTitle ],

    Capabilities.InsertRestrictions : { Insertable : true },
    Capabilities.UpdateRestrictions : { Updatable : true },
    Capabilities.DeleteRestrictions : { Deletable : true },

    UI.Facets : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'General Information',
            Target: '@UI.FieldGroup#PositionDeptDetails'
        }
    ],
    UI.FieldGroup #PositionDeptDetails : {
        Data : [
            { Value : defaultDepartment_ID, Label : 'Department' }
        ]
    }
);

annotate service.PositionDepartments with {
    positionTitle @Common.FieldControl: #Mandatory;

    // 1. Аннотируем саму ассоциацию (без _ID)
    defaultDepartment @(
        Common.FieldControl: #Mandatory,
        Common.Label: 'Department',
        Common.Text: defaultDepartment.department,
        Common.TextArrangement: #TextOnly,
        Common.ValueListWithFixedValues: true,
        Common.ValueList: {
            Label: 'Select Department',
            CollectionPath: 'DepartmentStakeholders',
            Parameters: [
                {
                    $Type: 'Common.ValueListParameterInOut',
                    LocalDataProperty: defaultDepartment_ID, 
                    ValueListProperty: 'ID'
                },
                {
                    $Type: 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'department'
                }
            ]
        }
    );
};

annotate service.DepartmentStakeholders with {
    ID @(
        UI.Hidden : true,
        Common.Text : department,
        Common.TextArrangement : #TextOnly
    );
};
// ==========================================
// 2. DEPARTMENT STAKEHOLDERS
// ==========================================
annotate service.DepartmentStakeholders with @(
    UI.HeaderInfo : {
        TypeName : 'Department Configuration',
        TypeNamePlural : 'Departments Configurations',
        Title : { Value : department }
    },
    UI.SelectionVariant #AllDepartments : {
        Text : 'All Departments'
    },
    UI.LineItem : [
        { Value : department, Label : 'Department', @HTML5.CssDefaults : {width : '50%'} },
        { Value : rmEmail, Label : 'RM Email', @HTML5.CssDefaults : {width : '50%'} }
    ],
    UI.SelectionFields : [ department, rmEmail ],

    Capabilities.InsertRestrictions : { Insertable : true },
    Capabilities.UpdateRestrictions : { Updatable : true },
    Capabilities.DeleteRestrictions : { Deletable : true },

    UI.Facets : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Stakeholder Information',
            Target: '@UI.FieldGroup#DeptStakeDetails'
        },
        // Добавляем новую таблицу со стейхолдерами на страницу департамента
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Stakeholders',
            Target: 'stakeholders/@UI.LineItem'
        }
    ],
    UI.FieldGroup #DeptStakeDetails : {
        Data : [
            { Value : rmEmail, Label : 'RM Email' }
        ]
    }
);

annotate service.DepartmentStakeholders with {
    department          @Common.FieldControl: #Mandatory;
    rmEmail             @Common.FieldControl: #Mandatory;
};

// ==========================================
// 3. STAKEHOLDERS LIST (Новые аннотации)
// ==========================================
annotate service.StakeholdersList with @(
    UI.HeaderInfo : {
        TypeName : 'Stakeholder',
        TypeNamePlural : 'Stakeholders',
        Title : { Value : email }
    },
    UI.LineItem : [
        { Value : email, Label : 'Stakeholder Email', @HTML5.CssDefaults: {width: '100%'}}
    ]
);

annotate service.StakeholdersList with {
    email @Common.FieldControl: #Mandatory ;
};

annotate service.Projects actions {
    syncPnL @UI.Hidden: in.isDM;
    giveAccess @UI.Hidden: in.isDM;
};