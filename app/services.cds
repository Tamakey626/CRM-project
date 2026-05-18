using {HRService as service} from '../srv/service';

// --- НАСТРОЙКИ ПРОЕКТОВ ---
annotate service.Projects with @(
    UI.LineItem         : [
        {
            Value: name,
            Label: 'Project Name'
        },
        {
            Value: ownerEmail,
            Label: 'Project Manager Email'
        },
        {
            Value: location,
            Label: 'Location'
        },
        {
            Value: budget,
            Label: 'Total Budget'
        },
        {
            Value: usedBudget,
            Label: 'Used Budget'
        },
        {
            Value: duration,
            Label: 'Duration (months)'
        },
        {
            Value: startDate,
            Lavel: 'Start Date'
        },
        {
            Value: endDate,
            Lavel: 'End Date'
        },
        {
            Value: createdBy,
            Label: 'Created By'
        },
        {
            Value      : status,
            Label      : 'Status',
            Criticality: criticality
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.sendRequest',
            Label : 'Send Request'
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.startProject',
            Label : 'Start Project'
        }
    ],

    UI.HeaderInfo       : {
        TypeName      : 'Project',
        TypeNamePlural: 'Projects',
        Title         : {Value: name},
        Description   : {Value: description}
    },

    UI.Identification   : [
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.sendRequest',
            Label : 'Send Request'
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.startProject',
            Label : 'Start Project'
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.addPosition',
            Label : 'Add Position'
        }
    ],

    UI.HeaderFacets     : [{
        $Type : 'UI.ReferenceFacet',
        Target: '@UI.DataPoint#Status'
    }],

    UI.DataPoint #Status: {
        Value      : status,
        Title      : 'Current Status',
        Criticality: criticality
    },

    UI.Facets           : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Project Details',
            Target: '@UI.FieldGroup#Main'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Positions',
            Target: 'positions/@UI.LineItem'
        }
    ],
    UI.FieldGroup #Main : {Data: [
        {
            Value: name,
            Label: 'Project Name'
        },
        {
            Value: description,
            Label: 'Description'
        },
        {
            Value: ownerEmail,
            Label: 'Project Manager Email'
        },
        {
            Value: location,
            Label: 'Required Location'
        },
        {
            Value: budget,
            Label: 'Total Budget'
        },
        {
            Value: usedBudget,
            Label: 'Currently Used Budget'
        },
        {
            Value: duration,
            Label: 'Duration (months)'
        },
        {
            Value: startDate,
            Lavel: 'Start Date'
        },
        {
            Value: endDate,
            Lavel: 'End Date'
        },
    ]}
);

// --- НАСТРОЙКИ ПОЗИЦИЙ ---
annotate service.Positions with @(
    UI.CreateHidden       : true,
    UI.LineItem           : [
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
            Label: 'Responsible (Login)'
        }
    ],
    UI.HeaderInfo         : {
        TypeName      : 'Position',
        TypeNamePlural: 'Positions',
        Title         : {Value: title}
    },
    UI.Facets             : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Position Details',
            Target: '@UI.FieldGroup#Details'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Proposed Candidates',
            Target: 'candidates/@UI.LineItem'
        }
    ],
    UI.Identification     : [{
        $Type : 'UI.DataFieldForAction',
        Action: 'HRService.addCandidate',
        Label : 'Add Candidate'
    }],
    UI.FieldGroup #Details: {Data: [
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
            Value: description,
            Label: 'Description'
        },
        {
            Value: responsible,
            Label: 'Responsible User ID'
        }
    ]},

);

// --- НАСТРОЙКИ КАНДИДАТОВ ---
annotate service.Candidates with @(
    UI.CreateHidden: true,
    UI.LineItem    : [
        {
            Value: employee.fullName,
            Label: 'Candidate Name'
        },
        {
            Value: employee.location,
            Label: 'Location'
        },
        {
            Value: cost,
            Label: 'Cost'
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
            Value      : status,
            Label      : 'Status',
            Criticality: criticality
        },
        {
            Value       : employee.grade,
            Label       : 'Grade'
        },
        {
            Value       : employee.department,
            Label       : 'Department'
        },
        {
            Value: rejectReason,
            Label: 'Reason for Rejection'
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.approve',
            Label : 'Approve'
        },
        {
            $Type : 'UI.DataFieldForAction',
            Action: 'HRService.rejectCandidate',
            Label : 'Reject'
        }
    ]
);

// --- ВЫПАДАЮЩИЙ СПИСОК (VALUE HELP) ДЛЯ КАНДИДАТОВ ---
annotate service.Candidates with {
    employee @(
        Common.Text           : employee.fullName,
        Common.TextArrangement: #TextOnly,
        Common.ValueList      : {
            Label         : 'Choose an employee',
            CollectionPath: 'Employees',
            Parameters    : [
                {
                    $Type            : 'Common.ValueListParameterInOut',
                    LocalDataProperty: employee_ID,
                    ValueListProperty: 'ID',
                    Label            : 'Name' // Здесь будет отображаться Full Name
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'grade',
                    Label            : 'Grade'
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'department',
                    Label            : 'Department'
                },
                {
                    $Type            : 'Common.ValueListParameterDisplayOnly',
                    ValueListProperty: 'location',
                    Label            : 'Location'
                }
            ]
        }
    );
};

// Когда нажимаем sendRequest, обновляем статус проекта и прячем кнопку
annotate service.Projects with actions {
    sendRequest @(Common.SideEffects: {TargetProperties: [
        'in/status',
        'in/criticality',
        'in/isSendRequestEnabled'
    ]});
};


annotate service.Candidates with actions {
    approve         @(Common.SideEffects: {TargetProperties: [
        'in/status',
        'in/criticality',
        'in/isActionEnabled',
        'in/position_ID' // Заставляет обновиться родительскую таблицу
    ]});

    rejectCandidate @(Common.SideEffects: {TargetProperties: [
        'in/status',
        'in/criticality',
        'in/isActionEnabled',
        'in/rejectReason'
    ]});
};

// --- ВЫПАДАЮЩИЙ СПИСОК (VALUE HELP) ДЛЯ RESOURCE MANAGER ---
annotate service.Positions with {
    responsible @(Common.ValueList: {
        Label         : 'Select Resource Manager',
        CollectionPath: 'Managers',
        // Берем данные из нашей новой отфильтрованной сущности
        Parameters    : [
            {
                $Type            : 'Common.ValueListParameterInOut',
                LocalDataProperty: responsible,
                // Предполагается, что в поле email хранится логин (например, bob)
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

annotate service.Candidates actions {
    approve         @Common.SideEffects: {TargetEntities: [position.project]};
    rejectCandidate @Common.SideEffects: {TargetEntities: [position.project]};
};

annotate service.Projects with {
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

annotate service.Candidates with @(Common.SideEffects #CandidateChanged: {
    SourceProperties: [
        employee.fullName,
        cost
    ],
    TargetProperties: ['status'] // Это заставит систему выполнить проверку PATCH
});


annotate service.Positions with {
    addCandidate @(
        Common.SideEffects: {
            TargetEntities: ['in/candidates']
        }
    );
};

annotate service.Positions with actions {
    addCandidate(
        employee_ID @(
            Common.ValueList: {
                Label         : 'Choose an employee',
                CollectionPath: 'Employees',
                Parameters    : [
                    {
                        $Type            : 'Common.ValueListParameterInOut',
                        LocalDataProperty: employee_ID,
                        ValueListProperty: 'ID',
                        Label            : 'Name'
                    },
                    {
                        $Type            : 'Common.ValueListParameterDisplayOnly',
                        ValueListProperty: 'grade',
                        Label            : 'Grade'
                    },
                    {
                        $Type            : 'Common.ValueListParameterDisplayOnly',
                        ValueListProperty: 'department',
                        Label            : 'Department'
                    },
                    {
                        $Type            : 'Common.ValueListParameterDisplayOnly',
                        ValueListProperty: 'location',
                        Label            : 'Location'
                    }
                ]
            }
        )
    );
};

annotate service.Employees with {
    ID @(
        Common.Text           : fullName,
        Common.TextArrangement: #TextOnly
    );
};


annotate service.Projects with actions {
    addPosition @(Common.SideEffects : {
        TargetEntities : [
            'in/positions'
        ]
    });
};