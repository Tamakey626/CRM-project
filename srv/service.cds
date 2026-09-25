using {my.hrms as my} from '../db/schema';

type PnLPreview {
    title      : String(255);
    grade      : String(50);
    department : String(100);
}

@requires: [
    'Admin',
    'ProjectManager',
    'ResourceManager',
    'DeliveryManager'
]
service HRService {

    @readonly
    entity RadarAssignments as projection on my.RadarAssignments;
    
    @readonly
    entity RadarAssignmentMonths as projection on my.RadarAssignmentMonths;

    @readonly
    entity RadarPeople as projection on my.RadarPeople;

    @readonly
    entity RadarChanges as projection on my.RadarChanges;

    @readonly
    entity RadarFindings as projection on my.RadarFindings;

    // Экшен для запуска парсера вручную
    @Core.OperationAvailable: true
    action syncRadar() returns String;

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
            to: ['ProjectManager', 'ResourceManager', 'DeliveryManager', 'Observer'] 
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
            to: ['ProjectManager', 'ResourceManager', 'DeliveryManager', 'Observer'] 
        }
    ]
    entity DepartmentStakeholders as projection on my.DepartmentStakeholders;

    @odata.draft.enabled
    @restrict: [{ grant: '*', to: 'Admin' }]
    entity SystemAdmins as projection on my.SystemAdmins {
        *,
        employee : redirected to Employees
    };

    @odata.draft.enabled
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: '*', to: 'ProjectManager', where: 'ownerEmail = $user' },
        { grant: [ 'READ', 'UPDATE' ], to: 'ResourceManager', where: '(exists positions[(responsible = $user or departmentConfig.rmEmail = $user or exists departmentConfig.stakeholders[email = $user]) and positionStatus <> ''Draft''] or exists accesses[employee.email = $user]) and status <> ''Draft''' },
        { grant: ['READ', 'UPDATE'], to: 'DeliveryManager', where: 'ownerEmail = $user or deliveryManagerEmail = $user or exists positions[exists accesses[employee.email = $user]]' }    ]
    entity Projects as projection on my.Projects {
        *,
        virtual null as isDM : Boolean,
        virtual null as positionStatus : String(50),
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
        cast(case when googleSheetLink is not null and googleSheetLink != '' then true else false end as Boolean) as isSyncEnabled : Boolean,
        candidatesList : Association to many ProjectCandidates on candidatesList.projectId = $self.ID,
        projectFinance : Association to many ProjectMonthlyFinance on projectFinance.project_ID = $self.ID,
        virtual null as isRM : Boolean,
        virtual 1 as editControl : Integer,
    } actions {
        @Core.OperationAvailable: in.isStartProjectEnabled
        @cds.odata.bindingparameter.name: 'in'
        action startProject();

        @Core.OperationAvailable: in.isFinishProjectEnabled
        @cds.odata.bindingparameter.name: 'in'
        action finishProject();

        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action addPosition(
            title: String(255) @mandatory,
            responsible: String(255) @mandatory,
            tasks: LargeString,
            requirements: LargeString,
            notes: LargeString,
            startDate: Date,
            endDate: Date,
            location: String(100),
            stack: String(255),
            grade: String(50),
        );

        @Core.OperationAvailable: in.isSyncEnabled
        function previewPnL() returns array of PnLPreview;

        @Core.OperationAvailable: in.isSyncEnabled
        @cds.odata.bindingparameter.name: 'in'
        action syncPnL(selectedPositions: array of String(255));

        @cds.odata.bindingparameter.name: 'in'
        action giveAccess(employee_ID: Integer, position_IDs: array of UUID, role: String(2));

        @cds.odata.bindingparameter.name: 'in'
        action revokeAccess(access_ID: UUID);
    };

    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: '*', to: 'ProjectManager', where: 'project.ownerEmail = $user' },
        { grant: [ 'READ', 'UPDATE', 'addCandidate' ], to: 'ResourceManager', where: '(responsible = $user or exists accesses[employee.email = $user] or departmentConfig.rmEmail = $user or exists departmentConfig.stakeholders[email = $user]) and project.status <> ''Draft''' },
        { grant: ['READ', 'UPDATE'], to: 'DeliveryManager', where: 'project.ownerEmail = $user or project.deliveryManagerEmail = $user or exists accesses[employee.email = $user]' }    ]
    entity Positions as projection on my.Positions {
        ID, title, tasks, requirements, notes, location, responsible, stack, startDate, endDate, grade, project, plannedCost, candidates, monthlyFinance, totalPaid, totalWorked, totalNetProfit, accesses, departmentConfig,
        @readonly @Core.Computed @Common.FieldControl: #ReadOnly
        status as positionStatus : String(50),
        project.status as status : String(50),
        case
            when status = 'Draft' then 0 
            when status = 'Open' then 2 
            when status = 'In review' then 2 
            when status = 'Filled' then 3 
            when status = 'Cancelled' then 0
            else 0                     
        end as criticality : Integer,
        (status = 'Draft') as isSendRequestEnabled : Boolean,
        (status = 'Open' or status = 'In review') as isCancelRequestEnabled : Boolean,
        virtual true as isActionEnabled : Boolean,
        virtual true as isDeletable : Boolean,
        virtual false as isCancelPositionEnabled : Boolean,
        virtual null as isRM : Boolean,
        virtual null as isDM : Boolean,
        virtual 1 as editControl : Integer
    } actions {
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
        @Core.OperationAvailable: isActionEnabled
        @Common.SideEffects: {
            TargetEntities: [
                'in/candidates',
                'in/project',
                'in/project/candidatesList'
            ],
            TargetProperties: [
                'in/positionStatus',
                'in/criticality',
                'in/isActionEnabled'
            ]
        }
        action addCandidate(
            employee_ID: Integer @mandatory,
            cost: Decimal(15, 2) @mandatory,
            startDate: Date,
            endDate: Date
        );
    };

    function getUserInfo() returns {
        isRM: Boolean;
        canCreate: Boolean;
        isAdmin: Boolean;
        isDM: Boolean;
    };
    
    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: '*', to: 'ProjectManager', where: 'position.project.ownerEmail = $user' },
        { grant: 'READ', to: 'ResourceManager', where: 'position.responsible = $user or exists position.accesses[employee.email = $user] or position.departmentConfig.rmEmail = $user or exists position.departmentConfig.stakeholders[email = $user]' },
        { grant: 'READ', to: 'DeliveryManager', where: 'position.project.ownerEmail = $user or exists position[exists accesses[employee.email = $user]]' }
    ]
    entity PositionMonthlyFinance as projection on my.PositionMonthlyFinance actions {
        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action quickEditFinance(paid: Decimal(15, 2), worked: Decimal(15, 2), netProfit: Decimal(15, 2)) returns PositionMonthlyFinance;
    };

    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: '*', to: 'ProjectManager', where: 'position.project.ownerEmail = $user' },
        { grant: '*', to: 'ResourceManager', where: '(position.responsible = $user or exists position.accesses[employee.email = $user] or position.departmentConfig.rmEmail = $user or exists position.departmentConfig.stakeholders[email = $user]) and position.positionStatus <> ''Draft''' },
        { grant: ['READ', 'UPDATE', 'approve', 'rejectCandidate'], to: 'DeliveryManager', where: 'position.project.ownerEmail = $user or exists position[exists accesses[employee.email = $user]]' }    ]
    entity Candidates as projection on my.Candidates {
        *,
        employee : redirected to Employees,
        employee.profileLink as profileLink : String(1000),
        case
            when status = 'Proposed' then 2 
            when status = 'Approved' then 3 
            when status = 'Rejected' then 1 
            when status = 'Withdrawn' then 0 
            else 0
        end as criticality : Integer,
        cast(case when position.status != 'Filled' then true else false end as Boolean) as isActionEnabled : Boolean,
        cast(case when status != 'Approved' then true else false end as Boolean) as isApproveEnabled : Boolean,
        cast(case when status != 'Rejected' then true else false end as Boolean) as isRejectEnabled : Boolean,
        cast(case when status != 'Approved' then true else false end as Boolean) as isEditEnabled : Boolean,
        virtual null as isRM : Boolean,
        virtual null as isDM : Boolean,
        position.project.ID as projectId : UUID,
        (employee.lastName || ' ' || employee.firstName) as employeeName : String(200),
        employee.grade as grade : String(50),
        employee.department as department : String(100),
        employee.location as location : String(100)
    } actions {
        @cds.odata.bindingparameter.name: 'in'
        action openHrmProfile();
        
        @cds.odata.bindingparameter.name: 'in'
        @Core.OperationAvailable: in.isApproveEnabled
        @Common.SideEffects: {
            TargetEntities: [
                '',
                'in/position',
                'in/position/project'
            ],
            TargetProperties: [
                'in/status',
                'in/criticality',
                'in/rejectReason',
                'in/isActionEnabled',
                'in/isApproveEnabled',
                'in/isRejectEnabled',
                'in/isEditEnabled'
            ]
        }
        action approve() returns Candidates;

        @cds.odata.bindingparameter.name: 'in'
        @Core.OperationAvailable: in.isRejectEnabled
        @Common.SideEffects: {
            TargetEntities: [
                '',
                'in/position',
                'in/position/project'
            ],
            TargetProperties: [
                'in/status',
                'in/criticality',
                'in/rejectReason',
                'in/isActionEnabled',
                'in/isApproveEnabled',
                'in/isRejectEnabled',
                'in/isEditEnabled'
            ]
        }
        action rejectCandidate(reason: String(1000) @mandatory) returns Candidates;
        
        @Core.OperationAvailable: in.isEditEnabled
        @cds.odata.bindingparameter.name: 'in'
        @Common.SideEffects: {
            TargetProperties: [
                'in/cost',
                'in/startDate',
                'in/endDate',
                'in/position/project/usedBudget'
            ]
        }
        action quickEditCandidate(cost: Decimal(15, 2), startDate: Date, endDate: Date) returns Candidates;

        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        @Common.SideEffects: {
            TargetEntities: [
                'in/position/candidates',
                'in/position/project',
                'in/position'
            ]
        }
        action removeCandidate();
    };

    @cds.redirection.target
    @readonly
    entity Employees as projection on my.Employees {
        *,
        lastName || ' ' || firstName as fullName : String(200)
    } where lifecycleStatus = 'ACTUAL';

    @readonly
    entity ProjectManagers as projection on my.Employees {
        *,
        lastName || ' ' || firstName as fullName : String(200)
    } where isProjectManager = true;

    @readonly
    entity ResourceManagers as projection on my.Employees {
        *,
        lastName || ' ' || firstName as fullName : String(200)
    } where isResourceManager = true;

    @readonly
    entity Locations as projection on my.Locations;

    @readonly
    entity ProjectCandidates as select from my.Candidates {
        ID, modifiedAt, status, cost, startDate, endDate,
        case
            when status = 'Approved' then 3
            when status = 'Rejected' then 1
            else 2
        end as criticality : Integer,
        position.ID as positionId : UUID,
        position.title as positionTitle : String(255),
        position.project.ID as projectId : UUID,
        (employee.lastName || ' ' || employee.firstName) as employeeName : String(200),
        employee.grade as grade : String(50),
        employee.department as department : String(100),
        employee.location as location : String(100)
    };

    @readonly
    entity ProjectMonthlyFinance as select from my.PositionMonthlyFinance {
        key position.project.ID as project_ID : UUID,
        key month,
        sum(paid) as paid : Decimal(15, 2),
        sum(worked) as worked : Decimal(15, 2),
        sum(netProfit) as netProfit : Decimal(15, 2)
    } group by position.project.ID, month;
            
    @readonly
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: '*', to: 'ProjectManager', where: 'project.ownerEmail = $user' },
        { grant: ['READ', 'UPDATE', 'addCandidate'], to: 'ResourceManager', where: 'responsible = $user' }
    ]
    entity OpenPositions as select from my.Positions {
        ID, title, tasks, requirements, notes, location, stack, grade, responsible,
        status as positionStatus : String(50),
        project.ID as project_ID : UUID,
        project.name as projectName : String(255),
        project.status as projectStatus : String(50),
        project.startDate as projectStartDate : Date,
        project.endDate as projectEndDate : Date
    } where status = 'Open' or status = 'In review';

    @readonly
    entity EmployeeAllocations as projection on my.EmployeeAllocations;

    @readonly
    entity AllocationWarnings as projection on my.AllocationWarnings;

    @readonly
    entity ProductionCalendar as projection on my.ProductionCalendar;
}
