namespace my.hrms;
using { managed } from '@sap/cds/common';

entity Projects : managed {
    key ID                : UUID;
    name                  : String(255);
    description           : String(1000);
    ownerEmail            : String(255);
    deliveryManagerEmail  : String(255);
    budget                : Decimal(15,2);
    duration              : Integer;
    startDate             : Date;
    endDate               : Date;
    status                : String enum { Draft; OpenStaffing; ClosedStaffing; Active; Finished } default 'Draft';
    isStarted             : Boolean default false;
    googleSheetLink       : String(1000);   
    googleChatWebhook     : String(500);
    isAutoParser          : Boolean default true;
    positions             : Composition of many Positions on positions.project = $self;
    accesses              : Composition of many PositionAccesses on accesses.project = $self;
    virtual usedBudget    : Decimal(15,2);
    virtual totalPaid     : Decimal(15,2);
    virtual totalWorked   : Decimal(15,2);
    virtual totalNetProfit: Decimal(15,2);
    virtual profitCoefficient : Decimal(5,2);
}

entity ProjectStatuses {
    key code      : String(100);
    name          : String(100);
    sortOrder     : Integer;
}

entity Positions : managed {
    key ID              : UUID;
    title               : String(255);
    department          : Association to PositionDepartments;
    departmentConfig    : Association to DepartmentStakeholders;
    tasks               : LargeString;
    requirements        : LargeString;
    notes               : LargeString;
    location            : String(100); 
    responsible         : String(255);
    stack               : String(255);
    grade               : String(50);
    @Core.Computed
    status              : String enum { Draft; Open; In_review = 'In review'; Filled; Cancelled } default 'Draft';
    project             : Association to Projects;
    plannedCost         : Decimal(15,2);
    startDate           : Date;
    endDate             : Date;
    candidates          : Composition of many Candidates on candidates.position = $self;
    monthlyFinance      : Composition of many PositionMonthlyFinance on monthlyFinance.position = $self;
    accesses            : Association to many PositionAccesses on accesses.position = $self;
    virtual totalPaid   : Decimal(15,2);
    virtual totalWorked : Decimal(15,2);
    virtual totalNetProfit: Decimal(15,2);
}

entity PositionStatuses {
    key code      : String(50);
    name          : String(100);
    sortOrder     : Integer;
}

entity PositionMonthlyFinance : managed {
    key ID        : UUID;
    position      : Association to Positions;
    month         : String(20);
    paid          : Decimal(15,2);
    worked        : Decimal(15,2);
    netProfit     : Decimal(15,2);
}

entity Candidates : managed {
    key ID          : UUID;
    @Core.Computed
    status          : String enum { Proposed; Approved; Rejected; Withdrawn } default 'Proposed';
    rejectReason    : String(1000);
    position        : Association to Positions;
    employee        : Association to Employees;
    cost            : Decimal(15,2);
    startDate       : Date;
    endDate         : Date;
}

entity Employees : managed {
    key ID                : Integer;
    firstName             : String(100);
    lastName              : String(100);
    email                 : String(255);
    lifecycleStatus       : String(50);
    cost                  : Decimal(15, 2);
    location              : String(100);
    isProjectManager      : Boolean default false;
    isResourceManager     : Boolean default false;
    grade                 : String(50);
    profileLink           : String(1000);
    googleId              : String(100);
    photoFile             : String(500);
}

entity Locations {
    key name : String(100);
}

entity Departments {
    key name : String(100);
}

entity Grades {
    key name : String(50);
}

entity PositionAccesses : managed {
    key ID       : UUID;
    project      : Association to Projects;
    position     : Association to Positions;
    employee     : Association to Employees;
    role         : String(2) enum { RM; DM };
}

entity PositionDepartments : managed {
    key ID               : UUID;
    positionTitle        : String(255);
    defaultDepartment    : Association to DepartmentStakeholders;
}

entity DepartmentStakeholders : managed {
    key ID          : UUID;
    department      : String(100);
    rmEmail         : String(255);
    stakeholders    : Composition of many StakeholdersList on stakeholders.parent = $self;
}

entity StakeholdersList : managed {
    key ID          : UUID;
    parent          : Association to DepartmentStakeholders;
    email           : String(255);
}

entity SystemAdmins : managed {
    key ID       : UUID;
    employee     : Association to Employees;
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

entity ChatThreads {
    key spaceId     : String(100);
    key threadKey   : String(200);
    createdAt       : Timestamp @cds.on.insert: $now;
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
