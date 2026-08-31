using { HRService } from './service';
using { my.hrms as my } from '../db/schema';

// --- SYSTEM ADMINS UI ANNOTATIONS ---
annotate HRService.SystemAdmins with @(
    UI.HeaderInfo: {
        TypeName: 'System Administrator',
        TypeNamePlural: 'System Administrators',
        Title: { Value: employee.lastName },
        Description: { Value: employee.firstName }
    },
    UI.LineItem: [
        { $Type: 'UI.DataField', Value: employee.firstName, Label: 'First Name' },
        { $Type: 'UI.DataField', Value: employee.lastName, Label: 'Last Name' },
        { $Type: 'UI.DataField', Value: employee.email, Label: 'Email' },
        { $Type: 'UI.DataField', Value: employee.department, Label: 'Department' },
        { $Type: 'UI.DataField', Value: createdBy },
        { $Type: 'UI.DataField', Value: createdAt }
    ],
    UI.Facets: [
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
    ],
    UI.FieldGroup #EmployeeDetails: {
        Data: [
            { $Type: 'UI.DataField', Value: employee_ID, Label: 'Employee / Email' },
            { $Type: 'UI.DataField', Value: employee.department, Label: 'Department' },
            { $Type: 'UI.DataField', Value: employee.location, Label: 'Location' },
            { $Type: 'UI.DataField', Value: employee.grade, Label: 'Grade' }
        ]
    },
    UI.FieldGroup #AuditDetails: {
        Data: [
            { $Type: 'UI.DataField', Value: createdBy },
            { $Type: 'UI.DataField', Value: createdAt }
        ]
    }
);

annotate HRService.SystemAdmins with {
    employee @(
        title: 'Employee / Email',
        Common.Text: employee.email,
        Common.TextArrangement: #TextOnly
        // ValueList удален, так как он, скорее всего, уже есть в app/services.cds
    );
};

// --- ACTION PARAMETERS LABELS ---
annotate HRService.Projects actions {
    addPosition(
        title @title: 'Title',
        tasks @title: 'Tasks' @UI.MultiLineText: true,
        requirements @title: 'Requirements' @UI.MultiLineText: true,
        notes @title: 'Notes' @UI.MultiLineText: true,
        location @title: 'Location',
        responsible @title: 'Responsible RM',
        stack @title: 'Tech Stack',
        grade @title: 'Grade',
        parserCell @title: 'Positions Cell'
    );
};

annotate HRService.Positions actions {
    addCandidate(
        employee_ID @title: 'Candidate Name',
        cost @title: 'Cost',
        startDate @title: 'Start Date',
        endDate @title: 'End Date'
    );
};

annotate HRService.PositionMonthlyFinance actions {
    quickEditFinance(
        paid @title: 'Paid (Client Rate)' @UI.ParameterDefaultValue: in.paid,
        worked @title: 'Worked (Internal Cost)' @UI.ParameterDefaultValue: in.worked,
        netProfit @title: 'Net Profit' @UI.ParameterDefaultValue: in.netProfit
    );
};

annotate HRService.Candidates actions {
    rejectCandidate(reason @title: 'Rejection reason');
    quickEditCandidate(
        cost @title: 'Cost',
        startDate @title: 'Start Date',
        endDate @title: 'End Date'
    );
};

// --- EMPLOYEES LABELS ---
annotate HRService.Employees with {
    ID         @title: 'Full Name';
    email      @title: 'Email';
    department @title: 'Department';
};

// --- PROJECTS & POSITIONS LABELS & VALIDATIONS ---
annotate my.Projects with {
    startDate       @title: 'Start Date';
    endDate         @title: 'End Date';
    googleSheetLink @title: 'Google Sheet URL' @assert.format: '^https:\/\/docs\.google\.com\/spreadsheets\/d\/[a-zA-Z0-9-_]+.*$';
    googleChatWebhook @title: 'Google Chat Webhook';
    isAutoParser    @title: 'Automatic Parser';
};

annotate my.Positions with {
    tasks           @UI.MultiLineText: true;
    requirements    @UI.MultiLineText: true;
    notes           @UI.MultiLineText: true;
    location        @title: 'Location';
    stack           @title: 'Tech Stack';
    grade           @title: 'Grade';
    parserCell      @title: 'Parser Cell';
    plannedCost     @title: 'Planned Cost (Gross)';
    startDate       @title: 'Start Date';
    endDate         @title: 'End Date';
};

annotate my.PositionMonthlyFinance with {
    month           @title: 'Month';
    paid            @title: 'Paid';
    worked          @title: 'Worked';
    netProfit       @title: 'Net Profit';
};

annotate my.Candidates with {
    startDate       @title: 'Start Date';
    endDate         @title: 'End Date';
};