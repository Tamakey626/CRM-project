namespace my.hrms;
using { managed } from '@sap/cds/common';

entity Projects : managed {
    key ID          : UUID;
    name            : String;
    description     : String;
    ownerEmail      : String;
    budget          : Decimal(15,2);
    duration        : Integer;
    startDate       : Date @title : 'Start Date';
    endDate         : Date @title : 'End Date';
    status          : String enum { Draft; OpenStaffing; ClosedStaffing; Active; Finished } default 'Draft';
    isStarted       : Boolean default false;
    googleSheetLink : String @title : 'Google Sheet URL' @assert.format: '^https:\/\/docs\.google\.com\/spreadsheets\/d\/[a-zA-Z0-9-_]+.*$';   
    googleChatWebhook : String(500) @title : 'Google Chat Webhook' @mandatory;
    isAutoParser    : Boolean default true @title : 'Automatic Parser';
    positions       : Composition of  many Positions on positions.project = $self;
    accesses : Composition of many PositionAccesses on accesses.project = $self;
    virtual usedBudget     : Decimal(15,2);
    virtual totalPaid      : Decimal(15,2);
    virtual totalWorked    : Decimal(15,2);
    virtual totalNetProfit : Decimal(15,2);
    virtual profitCoefficient : Decimal(5,2);

}
entity ProjectStatuses {
    key code : String;
        name : String;
        sortOrder : Integer;
}
entity Positions : managed {
    key ID          : UUID;
    title           : String;
    departmentConfig : Association to DepartmentStakeholders;
    tasks        : LargeString @UI.MultiLineText: true;
    requirements : LargeString @UI.MultiLineText: true;
    notes        : LargeString @UI.MultiLineText: true;
    location        : String @title : 'Location'; 
    responsible     : String;
    stack           : String @title : 'Tech Stack';
    grade           : String @title : 'Grade';
    @Core.Computed
    status          : String enum { Draft; Open; In_review = 'In review'; Filled; Cancelled } default 'Draft';
    project         : Association to Projects;
    parserCell      : String @title : 'Parser Cell';
    plannedCost     : Decimal(15,2) @title : 'Planned Cost (Gross)';
    startDate       : Date @title : 'Start Date';
    endDate         : Date @title : 'End Date';
    candidates      : Composition of many Candidates on candidates.position = $self;
    monthlyFinance  : Composition of many PositionMonthlyFinance on monthlyFinance.position = $self;
    accesses : Association to many PositionAccesses on accesses.position = $self;
    virtual totalPaid      : Decimal(15,2);
    virtual totalWorked    : Decimal(15,2);
    virtual totalNetProfit : Decimal(15,2);
}
entity PositionStatuses {
    key code : String;
        name : String;
        sortOrder : Integer;
}

entity PositionMonthlyFinance : managed {
    key ID        : UUID;
    position      : Association to Positions;
    month         : String @title : 'Month'; // Сюда будем писать 'January', 'February' или '2026-05'
    paid          : Decimal(15,2) @title : 'Paid';
    worked        : Decimal(15,2) @title : 'Worked';
    netProfit     : Decimal(15,2) @title : 'Net Profit';
}

entity Candidates : managed {
    key ID          : UUID;
    @Core.Computed
    status          : String enum { Proposed; Approved; Rejected; Withdrawn } default 'Proposed';
    rejectReason    : String;
    position        : Association to Positions;
    employee        : Association to Employees;
    cost            : Decimal(15,2);
    startDate       : Date @title : 'Start Date';
    endDate         : Date @title : 'End Date';
}

entity Employees : managed {
    key ID          : Integer;
    firstName            : String;
    lastName         : String;
    email           : String;
    lifecycleStatus : String;
    cost            : Decimal(15, 2);
    location        : String;
    isProjectManager  : Boolean default false;
    isResourceManager : Boolean default false;
    department       : String;
    grade           : String;
    profileLink       : String;
}

entity Locations {
    key name: String;
}

entity Departments {
    key name : String;
}

entity Grades {
    key name : String;
}

entity PositionAccesses : managed {
    key ID       : UUID;
    project      : Association to Projects;
    position     : Association to Positions;
    employee     : Association to Employees;
}

entity PositionDepartments : managed {
    key ID : UUID;
    positionTitle : String;
    defaultDepartment : Association to DepartmentStakeholders;
}

entity DepartmentStakeholders : managed {
    key ID : UUID;
    department : String;
    rmEmail : String;
    stakeholders : Composition of many StakeholdersList on stakeholders.parent = $self;
}

entity StakeholdersList : managed {
    key ID : UUID;
    parent : Association to DepartmentStakeholders;
    email : String;
}

entity SystemAdmins : managed {
    key ID       : UUID;
    employee     : Association to Employees @mandatory;
}

entity EmployeeAllocations : managed {
    key ID : UUID;
    employee : Association to Employees;
    project : Association to Projects;
    position : Association to Positions;
    yearMonth : String; // Формат 'YYYY-MM'
    bookedHours : Decimal(10,2);
    fte : Decimal(5,2);
    startDate : Date;
    endDate : Date;
    hasNoEndDate : Boolean;
    parserRawName : String; // Для сохранения алиасов из Google Sheets
}

entity AllocationWarnings : managed {
    key ID : UUID;
    allocation : Association to EmployeeAllocations;
    message : String;
}

entity ProductionCalendar : managed {
    key yearMonth : String; // Формат 'YYYY-MM'
    normHours : Decimal(5,2);
}

entity AppLogs {
  key ID          : UUID;
  timestamp       : Timestamp @cds.on.insert: $now;
  level           : String(10); 
  tag             : String(30);  
  uiPage          : String(100);
  correlationId   : String(50);
  userId          : String(100);
  message         : String(1000); 
  entity_         : String(100);
  payload         : LargeString; 
  errorReason     : String(2000);
  stack           : LargeString;
}