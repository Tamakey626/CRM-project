using { HRService as service } from '../srv/service';

// --- НАСТРОЙКИ ПРОЕКТОВ ---
annotate service.Projects with @(
    UI.LineItem : [
        { Value : name, Label : 'Project Name' },
        { Value : ownerEmail, Label : 'Owner Email' },
        { Value : createdBy, Label : 'Created By' },
        { Value : status, Label : 'Status', Criticality: criticality},
        {
            $Type  : 'UI.DataFieldForAction',
            Action : 'HRService.sendRequest',
            Label  : 'Send Request'
        }
    ],
    
    UI.HeaderInfo : {
        TypeName : 'Project',
        TypeNamePlural : 'Projects',
        Title : { Value : name },
        Description : { Value: description }
    },

    UI.HeaderFacets : [
        {
            $Type  : 'UI.ReferenceFacet',
            Target : '@UI.DataPoint#Status'
        }
    ],

    UI.DataPoint #Status : {
        Value       : status,
        Title       : 'Current Status',
        Criticality : criticality
    },

    UI.Facets : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Project Details',
            Target : '@UI.FieldGroup#Main'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Positions',
            Target : 'positions/@UI.LineItem'
        }
    ],
    UI.FieldGroup #Main : {
        Data : [
            { Value : name, Label : 'Project Name' },
            { Value : description, Label : 'Description' },
            { Value : ownerEmail, Label : 'Owner Email' }
        ]
    }
);

// --- НАСТРОЙКИ ПОЗИЦИЙ ---
annotate service.Positions with @(
    UI.LineItem : [
        { Value : title, Label : 'Role Title' },
        { Value : responsible, Label : 'Responsible (Login)' }
    ],
    UI.HeaderInfo : {
        TypeName : 'Position',
        TypeNamePlural : 'Positions',
        Title : { Value : title }
    },
    UI.Facets : [
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Position Details',
            Target : '@UI.FieldGroup#Details'
        },
        {
            $Type : 'UI.ReferenceFacet',
            Label : 'Proposed Candidates',
            Target : 'candidates/@UI.LineItem'
        }
    ],
    UI.FieldGroup #Details : {
        Data : [
            { Value : title, Label : 'Role Title' },
            { Value : description, Label : 'Description' },
            { Value : responsible, Label : 'Responsible User ID' }
        ]
    }
);

// --- НАСТРОЙКИ КАНДИДАТОВ ---
annotate service.Candidates with @(
    UI.LineItem : [
        { Value : employee_ID, Label : 'Candidate Name' },
        { Value : status, Label : 'Status', Criticality: criticality},
        { Value : rejectReason, Label : 'Reason for Rejection' },
        {
            $Type  : 'UI.DataFieldForAction',
            Action : 'HRService.approve',
            Label  : 'Approve'
        },
        {
            $Type  : 'UI.DataFieldForAction',
            Action : 'HRService.rejectCandidate',
            Label  : 'Reject'
        }
    ]
);

// --- ВЫПАДАЮЩИЙ СПИСОК (VALUE HELP) ДЛЯ КАНДИДАТОВ ---
annotate HRService.Candidates with {
    employee @(
        Common.Text : employee.fullName,
        Common.TextArrangement : #TextOnly,
        Common.ValueList : {
            Label : 'Choose an employee',
            CollectionPath : 'Employees',
            Parameters : [
                { 
                    $Type : 'Common.ValueListParameterInOut', 
                    LocalDataProperty : employee_ID, 
                    ValueListProperty : 'ID' 
                },
                { 
                    $Type : 'Common.ValueListParameterDisplayOnly', 
                    ValueListProperty : 'surname' 
                },
                { 
                    $Type : 'Common.ValueListParameterDisplayOnly', 
                    ValueListProperty : 'name' 
                }
            ]
        }
    );
};

// Когда нажимаем sendRequest, обновляем статус проекта и прячем кнопку
annotate HRService.Projects with actions {
    sendRequest @(
        Common.SideEffects : {
            TargetProperties : [
                'in/status', 
                'in/criticality', 
                'in/isSendRequestEnabled'
            ]
        }
    );
};

// Когда одобряем или отклоняем кандидата, обновляем его статус, прячем кнопки, 
// а также обновляем статус родительской позиции (чтобы она стала Filled)
annotate HRService.Candidates with actions {
    approve @(
        Common.SideEffects : {
            TargetProperties : [
                'in/status',
                'in/criticality',
                'in/isActionEnabled',
                'in/position_ID' // Заставляет обновиться родительскую таблицу
            ]
        }
    );
    
    rejectCandidate @(
        Common.SideEffects : {
            TargetProperties : [
                'in/status',
                'in/criticality',
                'in/isActionEnabled',
                'in/rejectReason'
            ]
        }
    );
};

