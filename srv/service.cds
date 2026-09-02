using {my.hrms as my} from '../db/schema';

type PnLPreview {
    parserCell : String;
    title      : String;
    grade      : String;
    department : String;
}

@requires: [
    'Admin',
    'ProjectManager',
    'ResourceManager'
]
service HRService {

    entity ProjectStatuses as projection on my.ProjectStatuses;
    entity PositionStatuses as projection on my.PositionStatuses;
    entity PositionAccesses as projection on my.PositionAccesses;

    @odata.draft.enabled
    @restrict: [
        { 
            grant: '*', 
            to: 'Admin' 
        },
        { 
            grant: 'READ', 
            to: ['ProjectManager', 'ResourceManager', 'Observer'] 
        }
    ]
    entity PositionDepartments as projection on my.PositionDepartments;

    @odata.draft.enabled
    @restrict: [
        { 
            grant: '*', 
            to: 'Admin' 
        },
        { 
            grant: 'READ', 
            to: ['ProjectManager', 'ResourceManager', 'Observer'] 
        }
    ]
    entity DepartmentStakeholders as projection on my.DepartmentStakeholders;

    @odata.draft.enabled
    @restrict: [
        {
            grant: '*',
            to   : 'Admin'
        }
    ]
    @UI.HeaderInfo: {
        TypeName: 'System Administrator',
        TypeNamePlural: 'System Administrators',
        Title: { Value: employee.lastName },
        Description: { Value: employee.firstName }
    }
    @UI.LineItem: [
        { $Type: 'UI.DataField', Value: employee.firstName, Label: 'First Name' },
        { $Type: 'UI.DataField', Value: employee.lastName, Label: 'Last Name' },
        { $Type: 'UI.DataField', Value: employee.email, Label: 'Email' },
        { $Type: 'UI.DataField', Value: employee.department, Label: 'Department' },
        { $Type: 'UI.DataField', Value: createdBy },
        { $Type: 'UI.DataField', Value: createdAt }
    ]
    @UI.Facets: [
        {
            $Type: 'UI.ReferenceFacet',
            Label: 'Employee Details',
            Target: '@UI.FieldGroup#EmployeeDetails'
        },
        {
            $Type: 'UI.ReferenceFacet',
            Label: 'Administrative Info',
            Target: '@UI.FieldGroup#AuditDetails'
        }
    ]
    @UI.FieldGroup #EmployeeDetails: {
        Data: [
            { $Type: 'UI.DataField', Value: employee_ID, Label: 'Employee / Email' },
            { $Type: 'UI.DataField', Value: employee.department, Label: 'Department' },
            { $Type: 'UI.DataField', Value: employee.location, Label: 'Location' },
            { $Type: 'UI.DataField', Value: employee.grade, Label: 'Grade' }
        ]
    }
    @UI.FieldGroup #AuditDetails: {
        Data: [
            { $Type: 'UI.DataField', Value: createdBy },
            { $Type: 'UI.DataField', Value: createdAt }
        ]
    }
    entity SystemAdmins as projection on my.SystemAdmins {
        *,
        employee : redirected to Employees
    };

    annotate SystemAdmins with {
        employee @(
            title: 'Employee / Email',
            Common.Text: employee.email,
            Common.TextArrangement: #TextOnly,
            Common.ValueList: {
                Label: 'Select Employee',
                CollectionPath: 'Employees',
                Parameters: [
                    {
                        $Type: 'Common.ValueListParameterInOut',
                        LocalDataProperty: employee_ID,
                        ValueListProperty: 'ID'
                    },
                    {
                        $Type: 'Common.ValueListParameterDisplayOnly',
                        ValueListProperty: 'email'
                    },
                    {
                        $Type: 'Common.ValueListParameterDisplayOnly',
                        ValueListProperty: 'department'
                    }
                ]
            }
        );
    };

    annotate HRService.Employees with {
        ID         @title: 'Full Name';
        email      @title: 'Email';
        department @title: 'Department';
    };

    @odata.draft.enabled
    @restrict: [
        {
            grant: '*',
            to   : 'Admin'
        },
        {
            grant: '*',
            to   : 'ProjectManager',
            where: 'ownerEmail = $user'
        },
        {
            grant: [ 'READ', 'UPDATE' ],
            to   : 'ResourceManager',
            where: '(exists positions[(responsible = $user or departmentConfig.rmEmail = $user or exists departmentConfig.stakeholders[email = $user]) and positionStatus <> ''Draft''] or exists accesses[employee.email = $user]) and status <> ''Draft'''
        }
    ]
    entity Projects               as
        projection on my.Projects {
            *,
            virtual null as positionStatus : String,
            case
                when status = 'Draft' then 0
                when status = 'OpenStaffing' then 2
                when status = 'ClosedStaffing' then 3
                when status = 'Active' then 3
                when status = 'Finished' then 5 
                else 1
            end as criticality : Integer,
            
            (status = 'Draft' or status = 'OpenStaffing') as isSendRequestEnabled : Boolean,
            (status = 'ClosedStaffing' or status = 'Finished') as isStartProjectEnabled : Boolean,
            (status = 'Active') as isFinishProjectEnabled : Boolean,
            cast(
                case
                    when googleSheetLink is not null
                         and googleSheetLink != ''
                         then true
                    else false
                end as Boolean
            )   as isSyncEnabled         : Boolean,
            (status <> 'Draft') as isGiveAccessEnabled : Boolean,

           // Прямая ассоциация на основную сущность
            candidatesList : Association to many Candidates on candidatesList.projectId = $self.ID,
            projectFinance               : Association to many ProjectMonthlyFinance
                                               on projectFinance.project_ID = $self.ID,
                                               
            virtual null as isRM : Boolean,
            virtual 1 as editControl : Integer,
        }
        actions {
            @Core.OperationAvailable        : in.isStartProjectEnabled
            @cds.odata.bindingparameter.name: 'in'
            action startProject();

            @Core.OperationAvailable        : in.isFinishProjectEnabled
            @cds.odata.bindingparameter.name: 'in'
            action finishProject();

            @Core.OperationAvailable        : true
            @cds.odata.bindingparameter.name: 'in'
            action addPosition(title: String @mandatory @title: 'Title' @(
                                    Common.ValueListWithFixedValues: true,
                                    Common.ValueList: {
                                        CollectionPath: 'PositionDepartments',
                                        Parameters: [
                                            {
                                                $Type: 'Common.ValueListParameterInOut',
                                                LocalDataProperty: title,
                                                ValueListProperty: 'positionTitle'
                                            }
                                        ]
                                    }
                                ),
                               tasks: LargeString        @title: 'Tasks'        @UI.MultiLineText: true,
                               requirements: LargeString @title: 'Requirements' @UI.MultiLineText: true,
                               notes: LargeString        @title: 'Notes'        @UI.MultiLineText: true,
                               location: String     @title: 'Location',
                               responsible: String  @mandatory @title: 'Responsible RM'  @(
                Common.Text: responsible,
                Common.ValueList: {
                    Label         : 'Select RM',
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
                }
            ),
                               stack: String        @title: 'Tech Stack',
                               grade: String        @title: 'Grade',
                               parserCell: String   @title: 'Positions Cell'
            );

            @Core.OperationAvailable        : in.isSyncEnabled
            function previewPnL() returns array of PnLPreview;

            @Core.OperationAvailable        : in.isSyncEnabled
            @cds.odata.bindingparameter.name: 'in'
            action syncPnL(selectedCells: array of String);

            @cds.odata.bindingparameter.name: 'in'
            action giveAccess(employee_ID: Integer, position_IDs: array of UUID);

            @cds.odata.bindingparameter.name: 'in'
            action revokeAccess(access_ID: UUID);
        };

    // --- ИСПРАВЛЕННЫЕ ПРАВА ДЛЯ ПОЗИЦИЙ ---
    @cds.redirection.target
    @restrict: [
        {
            grant: '*',
            to   : 'Admin'
        },
        {
            grant: '*',
            to   : 'ProjectManager',
            where: 'project.ownerEmail = $user'
        },
        {
            grant: [ 'READ', 'UPDATE', 'addCandidate' ],
            to   : 'ResourceManager',
            where: '(responsible = $user or exists accesses[employee.email = $user] or departmentConfig.rmEmail = $user or exists departmentConfig.stakeholders[email = $user]) and project.status <> ''Draft'''
        }
    ]
    entity Positions as projection on my.Positions {
        ID,
        title,
        tasks,
        requirements,
        notes,
        location,
        responsible,
        stack,
        startDate,
        endDate,
        grade,
        project,
        parserCell,
        plannedCost,
        candidates,
        monthlyFinance,
        totalPaid,
        totalWorked,
        totalNetProfit,
        accesses,
        departmentConfig,
        @readonly
        @Core.Computed
        @Common.FieldControl : #ReadOnly
        status as positionStatus : String,
        project.status as status : String,

       case
            when status = 'Draft'     then 0 
            when status = 'Open'      then 2 
            when status = 'In review' then 2 
            when status = 'Filled'    then 3 
            when status = 'Cancelled' then 0
            else 0                     
        end as criticality : Integer,
        // colours statuses 
        (status = 'Draft') as isSendRequestEnabled : Boolean,
        (status = 'Open' or status = 'In review')  as isCancelRequestEnabled : Boolean,
        virtual true as isActionEnabled : Boolean,
        virtual true as isDeletable : Boolean,
        virtual false as isCancelPositionEnabled : Boolean,
        virtual null as isRM : Boolean,
        virtual 1 as editControl : Integer
        }
        actions {
            @Core.OperationAvailable: in.isSendRequestEnabled
            @cds.odata.bindingparameter.name: 'in'
            action sendRequest();

            @Core.OperationAvailable: in.isCancelRequestEnabled
            @cds.odata.bindingparameter.name: 'in'
            action cancelRequest();

            @Core.OperationAvailable: in.isCancelPositionEnabled
            @cds.odata.bindingparameter.name: 'in'
            action cancelPosition();

            @cds.odata.bindingparameter.name: 'in'
            @Core.OperationAvailable        : isActionEnabled
            // --- ВСТАВЬ ЭТОТ БЛОК ---
            @Common.SideEffects : {
                TargetEntities : [
                    'in',                             
                    'in/project',                     
                    'in/project/projectCandidates'    // <--- СТАРОЕ ИМЯ
                ],
                TargetProperties : [
                    'in/status',
                    'in/criticality',
                    'in/isActionEnabled'
                ]
            }
            // ------------------------
            action addCandidate(employee_ID: Integer @mandatory @title: 'Candidate Name'  @(Common.ValueList: {
                CollectionPath: 'Employees',
                Parameters    : [
                    {
                        $Type            : 'Common.ValueListParameterInOut',
                        LocalDataProperty: employee_ID,
                        ValueListProperty: 'ID'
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
            }),
                                cost: Decimal(15, 2) @mandatory  @title: 'Cost',
                                startDate: Date       @title: 'Start Date',
                                endDate: Date         @title: 'End Date'
            );
        };

    function getUserInfo() returns {
        isRM: Boolean;
        canCreate: Boolean;
        isAdmin: Boolean;
    };
    
    // --- НАША НОВАЯ СУЩНОСТЬ В СЕРВИСЕ С ПРАВИЛЬНЫМИ ПУТЯМИ ПРАВ ---
    @cds.redirection.target
    @restrict: [
        {
            grant: '*',
            to   : 'Admin'
        },
        {
            grant: '*',
            to   : 'ProjectManager',
            where: 'position.project.ownerEmail = $user'
        },
        {
            grant: 'READ',
            to   : 'ResourceManager',
            where: 'position.responsible = $user or exists position.accesses[employee.email = $user] or position.departmentConfig.rmEmail = $user or exists position.departmentConfig.stakeholders[email = $user]'
        }
    ]
    entity PositionMonthlyFinance as projection on my.PositionMonthlyFinance
        actions {
            @Core.OperationAvailable        : true
            @cds.odata.bindingparameter.name: 'in'
            action quickEditFinance(
                @UI.ParameterDefaultValue : in.paid
                paid: Decimal(15, 2)      @title: 'Paid (Client Rate)',
                @UI.ParameterDefaultValue : in.worked
                worked: Decimal(15, 2)    @title: 'Worked (Internal Cost)',
                @UI.ParameterDefaultValue : in.netProfit
                netProfit: Decimal(15, 2) @title: 'Net Profit',
            ) returns PositionMonthlyFinance;
        };

    @cds.redirection.target
    @restrict: [
        {
            grant: '*',
            to   : 'Admin'
        },
        {
            grant: '*',
            to   : 'ProjectManager',
            where: 'position.project.ownerEmail = $user'
        },
        {
            grant: '*',
            to   : 'ResourceManager',
            where: '(position.responsible = $user or exists position.accesses[employee.email = $user] or position.departmentConfig.rmEmail = $user or exists position.departmentConfig.stakeholders[email = $user]) and position.positionStatus <> ''Draft'''
        }
    ]
    entity Candidates as projection on my.Candidates {
        *,
        case
            when status = 'Proposed'  then 2 
            when status = 'Approved'  then 3 
            when status = 'Rejected'  then 1 
            when status = 'Withdrawn' then 0 
            else 0
        end as criticality : Integer,

        cast(
            case
                when position.status != 'Filled' then true
                else false
            end as Boolean
        ) as isActionEnabled : Boolean,
        
        virtual null as isRM : Boolean,

        // --- НОВЫЕ ПОЛЯ (ПЕРЕНЕСЕНЫ ИЗ PROJECT CANDIDATES) ---
        position.project.ID as projectId : UUID,
        (employee.lastName || ' ' || employee.firstName) as employeeName : String,
        employee.grade      as grade      : String,
        employee.department as department : String,
        employee.location   as location   : String
    }
    actions {
        @cds.odata.bindingparameter.name: 'in'
        @Core.OperationAvailable: in.isActionEnabled
        @Common.SideEffects: {
            TargetEntities: [
                'in/position',
                'in/position/project'
            ],
            TargetProperties: [
                'in/status',
                'in/criticality',
                'in/isActionEnabled'
            ]
        }
        action approve() returns Candidates;

        @cds.odata.bindingparameter.name: 'in'
        @Core.OperationAvailable: in.isActionEnabled
        @Common.SideEffects: {
            TargetEntities: [
                'in/position',
                'in/position/project'
            ],
            TargetProperties: [
                'in/status',
                'in/criticality',
                'in/rejectReason',
                'in/isActionEnabled'
            ]
        }
        action rejectCandidate(reason: String @mandatory @title: 'Rejection reason' ) returns Candidates;
        
        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action quickEditCandidate(
            cost: Decimal(15, 2) @title: 'Cost',
            startDate: Date      @title: 'Start Date',
            endDate: Date        @title: 'End Date'
        ) returns Candidates;

        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action removeCandidate();
    };
    @cds.redirection.target
    @readonly
    entity Employees              as
        projection on my.Employees {
            *,
            lastName || ' ' || firstName as fullName : String
        }
        where
            lifecycleStatus = 'ACTUAL';

    @readonly
    entity ProjectManagers        as
        projection on my.Employees {
            *,
            lastName || ' ' || firstName as fullName : String
        }
        where
            isProjectManager = true;

    @readonly
    entity ResourceManagers       as
        projection on my.Employees {
            *,
            lastName || ' ' || firstName as fullName : String
        }
        where
            isResourceManager = true;

    @readonly
    entity Locations              as projection on my.Locations;

    @readonly
    entity ProjectCandidates      as
        select from my.Candidates {
            ID,
            modifiedAt,
            status,
            cost,
            startDate,
            endDate,
            case
                when status = 'Approved'
                     then 3
                when status = 'Rejected'
                     then 1
                else 2
            end                 as criticality  : Integer,
            position.ID         as positionId   : UUID,
            position.project.ID as projectId    : UUID,
            (
                employee.lastName || ' ' || employee.firstName
            )                   as employeeName : String,
            employee.grade      as grade        : String,
            employee.department as department   : String,
            employee.location   as location     : String
        };

    // --- АГРЕГАТ ФИНАНСОВ ПО ПРОЕКТУ (суммирует все позиции по месяцам) ---
    @readonly
    entity ProjectMonthlyFinance  as
        select from my.PositionMonthlyFinance {
            key position.project.ID as project_ID : UUID,
            key month,
                sum(paid)           as paid       : Decimal(15, 2),
                sum(worked)         as worked     : Decimal(15, 2),
                sum(netProfit)      as netProfit  : Decimal(15, 2)
        }
        group by
            position.project.ID,
            month;
            
    @readonly
    @restrict:[
        {
            grant: '*',
            to   : 'Admin'
        },
        {
            grant: '*',
            to   : 'ProjectManager',
            where: 'project.ownerEmail = $user'
        },
        {
            grant: [
                'READ',
                'UPDATE',
                'addCandidate'                
            ],
            to   : 'ResourceManager',
            where: 'responsible = $user'
        }
    ]


    entity OpenPositions          as
        select from my.Positions {
            ID,
            title,
            tasks,
            requirements,
            notes,
            location,
            stack,
            grade,
            responsible,
            status as positionStatus,
            project.ID        as project_ID       : UUID,
            project.name      as projectName      : String,
            project.status    as projectStatus    : String,
            project.startDate as projectStartDate : Date,
            project.endDate   as projectEndDate   : Date,
        }
        where
            status = 'Open' or status = 'In review';

    @readonly
    //@restrict: [{ grant: 'READ', to: ['Admin', 'ProjectManager', 'ResourceManager'] }]
    entity EmployeeAllocations as projection on my.EmployeeAllocations;

    @readonly
    entity AllocationWarnings as projection on my.AllocationWarnings;

    @readonly
    entity ProductionCalendar as projection on my.ProductionCalendar;
}
