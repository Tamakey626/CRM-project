using { my.hrms as my } from '../db/schema';

@requires: ['ProjectManager', 'ResourceManager']
service HRService {
    
    @odata.draft.enabled
    @restrict: [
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
        (status = 'TeamFormed') as isStartProjectEnabled : Boolean
    } actions{
        @Core.OperationAvailable: in.isSendRequestEnabled
        @cds.odata.bindingparameter.name: 'in'
        action sendRequest();

        @Core.OperationAvailable: in.isStartProjectEnabled
        @cds.odata.bindingparameter.name: 'in'
        action startProject();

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
            grade: String @title: 'Grade'
        );
    };

    // --- ИСПРАВЛЕННЫЕ ПРАВА ДЛЯ ПОЗИЦИЙ ---
    @restrict: [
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
    @restrict: [
        { grant: '*', to: 'ProjectManager', where: 'position.project.createdBy = $user' },
        { grant: '*', to: 'ResourceManager', where: 'position.responsible = $user' }
    ]
    entity PositionMonthlyFinance as projection on my.PositionMonthlyFinance order by month asc actions{
        @Core.OperationAvailable: true
        @cds.odata.bindingparameter.name: 'in'
        action quickEditFinance(
            paid: Decimal(15,2) @title: 'Paid (Client Rate)',
            worked: Decimal(15,2) @title: 'Worked (Internal Cost)',
            netProfit: Decimal(15, 2) @title: 'Net Profit',
        ) returns PositionMonthlyFinance;
    };

    @restrict: [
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
}