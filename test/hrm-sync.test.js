const mockLog = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), critical: jest.fn() };
jest.mock('../srv/utils/logger-service', () => ({ getLogger: () => mockLog }));

const mockQueries = [];
let mockLocalEmployees = [];
let mockReferences = {};
const mockTx = {
  run: jest.fn(async q => {
    mockQueries.push(q);
    if (q.kind === 'SELECT') return mockLocalEmployees;
    if (q.kind === 'SELECT_REFS') return (mockReferences[q.entity] || []).filter(id => q.ids.includes(id)).map(id => ({ employee_ID: id }));
    return undefined;
  }),
  commit: jest.fn(),
  rollback: jest.fn()
};
const mockEntities = {
  Employees: 'Employees', Locations: 'Locations', Grades: 'Grades',
  Candidates: 'Candidates', EmployeeAllocations: 'EmployeeAllocations', PositionAccesses: 'PositionAccesses', SystemAdmins: 'SystemAdmins'
};
jest.mock('@sap/cds', () => ({
  connect: { to: async () => ({ entities: () => mockEntities, tx: () => mockTx }) }
}));
global.SELECT = {
  from: e => ({ columns: () => ({ kind: 'SELECT', entity: e }) }),
  distinct: { from: e => ({ columns: () => ({ where: w => ({ kind: 'SELECT_REFS', entity: e, ids: w.employee_ID.in }) }) }) }
};
global.UPDATE = e => ({ set: data => ({ where: w => ({ kind: 'UPDATE', entity: e, data, where: w }) }) });
global.UPSERT = { into: e => ({ entries: rows => ({ kind: 'UPSERT', entity: e, rows }) }) };
global.DELETE = { from: e => ({ where: w => ({ kind: 'DELETE', entity: e, where: w }) }) };

const { syncEmployees } = require('../srv/hrm-sync');

const emp = id => ({ id, lifecycleStatus: 'ACTUAL', email: `e${id}@innowise.com`, firstNameEn: 'F', lastNameEn: 'L' });
const json = body => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) });

let inFlight = 0;
let maxInFlight = 0;
const searchCalls = [];
const dictionaryUrls = [];

function mockHrm(employees, { failPage } = {}) {
  global.fetch = jest.fn(async (url, opts) => {
    if (url.includes('/token')) return json({ access_token: 't' });
    if (url.includes('/offices')) return json([]);
    if (url.includes('/dictionaries')) {
      dictionaryUrls.push(url);
      return json([]);
    }

    const page = Number(new URL(url).searchParams.get('page'));
    searchCalls.push({ status: JSON.parse(opts.body).dismissalStatus.equals, page });
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(r => setTimeout(r, 5));
    inFlight--;
    if (page === failPage) return { ok: false, status: 500, text: async () => 'boom' };

    return json({
      content: employees.slice(page * 100, page * 100 + 100),
      totalPages: Math.ceil(employees.length / 100) || 1,
      totalElements: employees.length
    });
  });
}

const employeeQuery = kind => mockQueries.find(q => q.kind === kind && q.entity === 'Employees');
const actualEmployees = n => Array.from({ length: n }, (_, i) => emp(i + 1));

beforeEach(() => {
  mockQueries.length = 0;
  searchCalls.length = 0;
  dictionaryUrls.length = 0;
  mockReferences = {};
  inFlight = 0;
  maxInFlight = 0;
  delete process.env.HRM_SYNC_CONCURRENCY;
  jest.clearAllMocks();
});

test('only ACTUAL employees are requested from HRM', async () => {
  mockLocalEmployees = [];
  mockHrm(actualEmployees(250));

  await syncEmployees();

  expect(searchCalls.map(c => `${c.status}:${c.page}`).sort()).toEqual(['ACTUAL:0', 'ACTUAL:1', 'ACTUAL:2']);
  expect(employeeQuery('UPSERT').rows).toHaveLength(250);
});

test('requests only the jobTitle and professionalLevel dictionaries', async () => {
  mockLocalEmployees = [];
  mockHrm([emp(1)]);

  await syncEmployees();

  const filter = JSON.parse(new URL(dictionaryUrls[0]).searchParams.get('filter'));
  expect(filter).toEqual({ name: ['jobTitle', 'professionalLevel'] });
});

test('fired employee without references is removed from the database', async () => {
  mockLocalEmployees = [{ ID: 1, lifecycleStatus: 'ACTUAL' }, { ID: 3, lifecycleStatus: 'ACTUAL' }];
  mockHrm([emp(1)]);

  await syncEmployees();

  expect(employeeQuery('DELETE')).toMatchObject({ where: { ID: { in: [3] } } });
  expect(employeeQuery('UPDATE')).toBeUndefined();
});

test('fired employee referenced by a candidate is kept as DELETED', async () => {
  mockLocalEmployees = [{ ID: 1, lifecycleStatus: 'ACTUAL' }, { ID: 3, lifecycleStatus: 'ACTUAL' }, { ID: 4, lifecycleStatus: 'ACTUAL' }];
  mockReferences = { Candidates: [3] };
  mockHrm([emp(1)]);

  await syncEmployees();

  expect(employeeQuery('UPDATE')).toMatchObject({ data: { lifecycleStatus: 'DELETED' }, where: { ID: { in: [3] } } });
  expect(employeeQuery('DELETE')).toMatchObject({ where: { ID: { in: [4] } } });
});

test('previously deactivated employee is removed once nothing references it', async () => {
  mockLocalEmployees = [{ ID: 1, lifecycleStatus: 'ACTUAL' }, { ID: 5, lifecycleStatus: 'DELETED' }];
  mockHrm([emp(1)]);

  await syncEmployees();

  expect(employeeQuery('DELETE')).toMatchObject({ where: { ID: { in: [5] } } });
});

test('every page is logged', async () => {
  mockLocalEmployees = [];
  process.env.HRM_SYNC_CONCURRENCY = '1';
  mockHrm(actualEmployees(250));

  await syncEmployees();

  const pageLogs = mockLog.info.mock.calls.map(([m]) => m).filter(m => /^ACTUAL: page/.test(m));
  expect(pageLogs).toEqual([
    'ACTUAL: page 1/3, 100/250 employees',
    'ACTUAL: page 2/3, 200/250 employees',
    'ACTUAL: page 3/3, 250/250 employees'
  ]);
  expect(mockLog.info).toHaveBeenCalledWith('ACTUAL: 250 employees fetched in 3 pages');
});

test('pages are loaded in parallel up to HRM_SYNC_CONCURRENCY', async () => {
  process.env.HRM_SYNC_CONCURRENCY = '3';
  mockLocalEmployees = [];
  mockHrm(actualEmployees(1000));

  await syncEmployees();

  expect(searchCalls).toHaveLength(10);
  expect(maxInFlight).toBe(3);
});

test('a failed page stops the sync without touching employees', async () => {
  mockLocalEmployees = [{ ID: 1, lifecycleStatus: 'ACTUAL' }];
  mockHrm(actualEmployees(1000), { failPage: 2 });

  await syncEmployees();

  expect(mockLog.error).toHaveBeenCalledWith('HRM synchronization failed', expect.anything());
  expect(employeeQuery('UPSERT')).toBeUndefined();
  expect(employeeQuery('DELETE')).toBeUndefined();
});
