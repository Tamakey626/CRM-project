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
    department            : String(100);
    grade                 : String(50);
    profileLink           : String(1000);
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

// ==========================================
// РАДАР РЕСУРСОВ (Resource Radar)
// ==========================================

entity RadarAssignments {
    key ID              : UUID;
    personProjectKey    : String(255); // Уникальный ключ (person||project)
    department          : String(100);
    departmentAsPlanned : String(100);
    rmEmail             : String(255);
    person              : String(255);
    employee            : String(255);
    project             : String(255);
    pm                  : String(255);
    role                : String(100);
    level               : String(50);
    startDate           : Date;
    endDate             : Date;
    untilSource         : String(50);  // declared, estimated-from-load и т.д.
    pmEndDate           : Date;
    state               : String(50);  // OK, LOAD_AFTER_END, END_DATE_PAST
    says                : String(1000); // Человекочитаемое объяснение статуса
    lastBookedMonth     : String(20);
    filePlannedTo       : String(20);
    planFormat          : String(20);
    fileId              : String(255);
    planName            : String(255);
    months              : Composition of many RadarAssignmentMonths on months.assignment = $self;
}

entity RadarAssignmentMonths {
    key ID          : UUID;
    assignment      : Association to RadarAssignments;
    monthLabel      : String(20); // '2026-09'
    fte             : Decimal(5,2);
    workedPlanH     : Decimal(10,2);
    paidPlanH       : Decimal(10,2);
}

entity RadarPeople {
    key personKey           : String(255);
    person                  : String(255);
    alsoWrittenAs           : String(255);
    role                    : String(100);
    level                   : String(50);
    department              : String(255);
    planUpdated             : DateTime;
    projectsOnRecord        : Integer;
    earliestEndOnRecord     : Date;
    months                  : Composition of many RadarPeopleMonths on months.person = $self;
}

entity RadarPeopleMonths {
    key ID          : UUID;
    person          : Association to RadarPeople;
    monthLabel      : String(20);
    fte             : Decimal(5,2);
    workedPlanH     : Decimal(10,2);
    paidPlanH       : Decimal(10,2);
}

entity RadarChanges {
    key changeId        : Integer;
    changedAt           : Timestamp;
    personProjectKey    : String(255);
    person              : String(255);
    project             : String(255);
    department          : String(100);
    pm                  : String(255);
    type                : String(50); // hours_changed, assignment_added
    metric              : String(50); // workedPlanH, paidPlanH
    month               : String(20);
    prevVal             : Decimal(10,2);
    nextVal             : Decimal(10,2);
    delta               : Decimal(10,2);
    material            : Boolean;
}

entity RadarFindings {
    key ID          : UUID;
    type            : String(50);
    severity        : String(50);
    fixOwner        : String(50);
    pmName          : String(255);
    subject         : String(255);
    detail          : LargeString;
    planName        : String(255);
    fileId          : String(255);
}