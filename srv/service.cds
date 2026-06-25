using { my.hrms as my } from '../db/schema';

@requires: ['Admin', 'Observer', 'ProjectManager', 'ResourceManager']
service HRService {
    
    @odata.draft.enabled
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: 'READ', to: 'Observer' },
        { grant: '*', to: 'ProjectManager', where: 'createdBy = $user' },
        { 
            grant: [ 'READ', 'UPDATE' ], 
            to: 'ResourceManager', 
            where: 'exists positions[responsible = $user] and status <> ''Draft'''
        }
    ]
    entity Projects as projection on my.Projects{
        *,
        case
            when status = 'Draft' then 0
            when status = 'RequestSent' then 2
            when status = 'TeamFormed' then 2
            when status = 'Active' then 3
            else 1
        end as criticality : Integer,
        virtual 0 as usedBudget        : Decimal(15,2),
        virtual null as totalPaid       : Decimal(15,2),
        virtual null as totalWorked     : Decimal(15,2),
        virtual null as totalNetProfit  : Decimal(15,2),
        (status = 'Draft') as isSendRequestEnabled : Boolean,
        (status = 'TeamFormed') as isStartProjectEnabled : Boolean,
        (googleSheetLink is not null and googleSheetLink != '') as isSyncEnabled : Boolean,
        projectCandidates: Association to many ProjectCandidates
            on projectCandidates.projectId = $self.ID,
        projectFinance: Association to many ProjectMonthlyFinance
            on projectFinance.project_ID = $self.ID
    } actions{
        @Core.OperationAvailable: in.isSendRequestEnabled
        @cds.odata.bindingparameter.name: 'in'
        action sendRequest();

        @Core.OperationAvailable: in.isStartProjectEnabled
        @cds.odata.bindingparameter.name: 'in'
        action startProject();

        @Core.OperationAvailable: in.isSyncEnabled
        @cds.odata.bindingparameter.name: 'in'
        action syncFinanceFromGoogle();

        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action addPosition(
            title: String @title: 'Title',
            description: String @title: 'Description',
            responsible: String @title: 'Responsible RM' @(
                Common.Text: responsible,
                Common.ValueList: {
                    Label: 'Select RM',
                    CollectionPath: 'Managers',
                    Parameters: [
                        { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: responsible, ValueListProperty: 'email' },
                        { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'fullName' },
                        { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'location'}
                    ]
                }
            ),
            stack: String @title: 'Tech Stack',
            grade: String @title: 'Grade',
            parserCell: String @title: 'Positions Cell'
        );
    };

    // --- ИСПРАВЛЕННЫЕ ПРАВА ДЛЯ ПОЗИЦИЙ ---
    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: 'READ', to: 'Observer' },
        { grant: '*', to: 'ProjectManager', where: 'project.createdBy = $user' },
        { grant: [ 'READ', 'UPDATE' ], to: 'ResourceManager', where: 'responsible = $user' }
    ]
    entity Positions as projection on my.Positions {
        *,
        virtual null as totalPaid       : Decimal(15,2),
        virtual null as totalWorked     : Decimal(15,2),
        virtual null as totalNetProfit  : Decimal(15,2)
    } actions {
        @cds.odata.bindingparameter.name: 'in'
        @Core.OperationAvailable: true
        action addCandidate(
            employee_ID: Integer @title: 'Candidate Name' @(
                Common.ValueList: {
                    Label: 'Select Employee',
                    CollectionPath: 'Employees',
                    Parameters: [
                        { $Type: 'Common.ValueListParameterInOut', LocalDataProperty: employee_ID, ValueListProperty: 'ID' },
                        { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'fullName' },
                        { $Type: 'Common.ValueListParameterDisplayOnly', ValueListProperty: 'location' }
                    ]
                }
            ),
            cost: Decimal(15,2) @title: 'Cost',
            startDate: Date @title: 'Start Date',
            endDate: Date @title: 'End Date'
        );
    };

    // --- НАША НОВАЯ СУЩНОСТЬ В СЕРВИСЕ С ПРАВИЛЬНЫМИ ПУТЯМИ ПРАВ ---
    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: 'READ', to: 'Observer' },
        { grant: '*', to: 'ProjectManager', where: 'position.project.createdBy = $user' },
        { grant: 'READ', to: 'ResourceManager', where: 'position.responsible = $user' }
    ]
    entity PositionMonthlyFinance as projection on my.PositionMonthlyFinance actions{
        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action quickEditFinance(
            paid: Decimal(15,2) @title: 'Paid (Client Rate)',
            worked: Decimal(15,2) @title: 'Worked (Internal Cost)',
            netProfit: Decimal(15, 2) @title: 'Net Profit',
        ) returns PositionMonthlyFinance;
    };

    @cds.redirection.target
    @restrict: [
        { grant: '*', to: 'Admin' },
        { grant: 'READ', to: 'Observer' },
        { grant: '*', to: 'ProjectManager', where: 'position.project.createdBy = $user' },
        { grant: '*', to: 'ResourceManager', where: 'position.responsible = $user' }
    ]
    entity Candidates as projection on my.Candidates{
        *,
        case
            when status = 'Approved' then 3
            when status = 'Rejected' then 1
            else 2
        end as criticality : Integer,

        (status = 'Proposed') as isActionEnabled : Boolean
    } actions {
        @Core.OperationAvailable: in.isActionEnabled
        @cds.odata.bindingparameter.name: 'in'
        action approve();

        @Core.OperationAvailable: in.isActionEnabled
        @cds.odata.bindingparameter.name: 'in'
        action rejectCandidate(reason: String @title: 'Rejection reason');
    };

    @cds.redirection.target
    @readonly entity Employees as projection on my.Employees{
        *,
        lastName || ' ' || firstName as fullName : String
    }where lifecycleStatus = 'ACTUAL';

    @readonly entity Managers as projection on my.Employees{
        *, 
        lastName || ' ' || firstName as fullName : String
    }where isManager = true;

    @readonly entity Locations as projection on my.Locations;

    @readonly entity ProjectCandidates as select from my.Candidates {
        ID,
        status,
        cost,
        startDate,
        endDate,
        case
            when status = 'Approved' then 3
            when status = 'Rejected' then 1
            else 2
        end as criticality  : Integer,
        position.ID         as positionId    : UUID,
        position.project.ID                                            as projectId     : UUID,
        (employee.lastName || ' ' || employee.firstName)               as employeeName  : String,
        employee.grade      as grade         : String,
        employee.department as department    : String,
        employee.location   as location      : String
    };

    // --- АГРЕГАТ ФИНАНСОВ ПО ПРОЕКТУ (суммирует все позиции по месяцам) ---
    @readonly entity ProjectMonthlyFinance as select from my.PositionMonthlyFinance {
        key position.project.ID as project_ID : UUID,
        key month,
        sum(paid)      as paid      : Decimal(15,2),
        sum(worked)    as worked    : Decimal(15,2),
        sum(netProfit) as netProfit : Decimal(15,2)
    } group by position.project.ID, month;

    @readonly entity OpenPositions as select from my.Positions {
        ID,
        title,
        description,
        stack,
        grade,
        responsible,
        status,
        project.ID        as project_ID       : UUID,
        project.name      as projectName      : String,
        project.status    as projectStatus    : String,
        project.startDate as projectStartDate : Date,
        project.endDate   as projectEndDate   : Date,
        project.location  as projectLocation  : String
    } where status = 'Open';
}