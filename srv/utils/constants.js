/**
 * DIRECTORY - Mapping project roles to organizational departments and Resource Managers (RM)
 * Sourced from Appendix A of business specifications.
 */
const DIRECTORY = {
    'Java Developer': { department: 'Java', rm: 'marina.gritskova@innowise.com' },
    '.NET Developer': { department: '.NET', rm: 'siarhei.shalkouski@innowise.com' },
    'Python Developer': { department: 'Python', rm: 'aliaksandr.cherazau@innowise.com' },
    'PHP Developer': { department: 'PHP', rm: 'maryia.varabyova@innowise.com' },
    'Go Developer': { department: 'Go', rm: 'maryia.varabyova@innowise.com' },
    'Node.js Developer': { department: 'NodeJs', rm: 'kirill.drinevskiy@innowise.com' },
    'React Developer': { department: 'React', rm: 'victoria.tikhonova@innowise.com' },
    'Angular Developer': { department: 'Angular', rm: 'victoria.tikhonova@innowise.com' },
    'Vue Developer': { department: 'Vue', rm: 'victoria.tikhonova@innowise.com' },
    'iOS Developer': { department: 'iOS', rm: 'yuliya.anikina@innowise.com' },
    'Android Developer': { department: 'Android', rm: 'yuliya.anikina@innowise.com' },
    'Flutter Developer': { department: 'Flutter', rm: 'yuliya.anikina@innowise.com' },
    'Big Data Engineer': { department: 'Big data', rm: 'eugene.smolsky@innowise.com' },
    'Data Engineer': { department: 'Big data', rm: 'eugene.smolsky@innowise.com' },
    'Embedded Developer': { department: 'Embedded & C++', rm: 'mikita.shyrayeu@innowise.com' },
    'Blockchain Developer': { department: 'Blockchain', rm: 'yana.hotuleva@innowise.com' },
    'QA Engineer': { department: 'QA', rm: 'evgeny.kaidashov@innowise.com' },
    'QA Automation Engineer': { department: 'QA', rm: 'evgeny.kaidashov@innowise.com' },
    'DevOps Engineer': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'Cloud Engineer': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'SRE': { department: 'DevOps', rm: 'mikita.shyrayeu@innowise.com' },
    'Business Analyst': { department: 'BA', rm: 'yana.hotuleva@innowise.com' },
    'System Analyst': { department: 'BA', rm: 'yana.hotuleva@innowise.com' },
    'UI/UX Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    '2D Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    '3D Designer': { department: 'Design', rm: 'siarhei.malchanau@innowise.com' },
    'Solution Architect': { department: 'Architecture', rm: 'viktoryia.krautsova@innowise.com' },
    'ML Engineer': { department: 'ML/DS', rm: 'maryan.matskevich@innowise.com' },
    'Data Scientist': { department: 'ML/DS', rm: 'maryan.matskevich@innowise.com' }
};

/**
 * LAYOUT - Google Sheet P&L spreadsheet grid coordinate schema
 * Inherited from legacy Google Apps Script (GAS) macros.
 */
const LAYOUT = {
    BLOCK_START_ROW: 25,
    BLOCK_STRIDE: 11,
    MONTH_COL_START: 4,
    MONTH_COL_COUNT: 12,
    NORM_HOURS_ROW: 13,
    NORM_HOURS_COL_START: 23,
    OFFSET_NET_PROFIT: 0,
    OFFSET_PAID: 3,
    OFFSET_WORKED: 4,
    OFFSET_SALARY: 8,
    MONTH_LAST_DAY: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
};

/**
 * RADAR_MOCK_EMPLOYEES - Static baseline staff data schema for Resource Radar MVP seeding
 */
const RADAR_MOCK_EMPLOYEES = [
    { ID: 9901, firstName: "Siarhei", lastName: "Kleshchyk", email: "skles@test.com", grade: "Project Manager Middle", location: "Minsk", lifecycleStatus: "ACTUAL" },
    { ID: 9902, firstName: "Hanna", lastName: "Voranava", email: "hvor@test.com", grade: "Project Manager Junior", location: "Warsaw", lifecycleStatus: "ACTUAL" },
    { ID: 9903, firstName: "Aliaksei", lastName: "Semianchuk", email: "asem@test.com", grade: "PM Junior", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9904, firstName: "Anna", lastName: "Shastakova", email: "asha@test.com", grade: "PM Junior +", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9905, firstName: "Katsiaryna", lastName: "Trubkina", email: "ktru@test.com", grade: "Project Manager Junior+", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9906, firstName: "Yuliya", lastName: "Lashkevich", email: "ylash@test.com", grade: "PM Middle", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9907, firstName: "Mariia", lastName: "Gorinova", email: "mgor@test.com", grade: "Project Manager Middle", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9908, firstName: "Volha", lastName: "Nikishkina", email: "vnik@test.com", grade: "Project Manager Junior", location: "Any", lifecycleStatus: "ACTUAL" },
    { ID: 9909, firstName: "Mark", lastName: "Zucarello", email: "markz@test.com", grade: "Frontend Middle", location: "Warsaw", lifecycleStatus: "ACTUAL" },
    { ID: 9910, firstName: "Andrushkevich", lastName: "M.", email: "am@test.com", grade: "Backend Senior", location: "Minsk", lifecycleStatus: "ACTUAL" }
];

/**
 * RADAR_MOCK_PROJECTS - Seed blueprints for foundational operational business dimensions
 */
const RADAR_MOCK_PROJECTS = [
    { name: "UHCloud 2.0", ownerEmail: "pm.uhcloud@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
    { name: "fastIEP", ownerEmail: "pm.fastiep@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
    { name: "GirlTREK", ownerEmail: "anna.s@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
    { name: "Proleven Project", ownerEmail: "julia.l@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true },
    { name: "Mottour", ownerEmail: "anna.s@test.com", status: "Active", googleChatWebhook: "test", IsActiveEntity: true }
];

/**
 * LOGGER_CONFIG - Infrastructure settings for background asynchronous log aggregation
 * Manages buffering thresholds and database write sync intervals.
 */
const LOGGER_CONFIG = {
    FLUSH_INTERVAL: 2000,
    BATCH_SIZE: 50
};



module.exports = {
    DIRECTORY,
    LAYOUT,
    RADAR_MOCK_EMPLOYEES,
    RADAR_MOCK_PROJECTS,
    LOGGER_CONFIG
};
