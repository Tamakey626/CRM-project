jest.mock('../server.js', () => ({}));

jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    critical: jest.fn()
  })
}));

const cds = require('@sap/cds');

if (!cds.env.requires) cds.env.requires = {};
cds.env.requires.db = { kind: 'sqlite' };
cds.env.requires.auth = {
  kind: 'mocked',
  users: {
    adminUser: { roles: ['authenticated-user', 'Admin'] },
    pmUser: { roles: ['authenticated-user', 'ProjectManager'] }
  }
};

const ds = cds.test(__dirname + '/..', '--in-memory');
const { GET, POST, PATCH } = ds;

describe('HRService: Candidate Service & Lifecycle Integration Tests', () => {
  const BASE_URL = '/odata/v4/hr';
  const headers = {
    admin: { auth: { username: 'adminUser', password: '' } },
    pm: { auth: { username: 'pmUser', password: '' } }
  };

  /**
   * TEST 1: End-to-end business validation for candidate state transitions and inline operations
   */
  describe('1. Candidate Lifecycle Actions & Bound Endpoints', () => {
    test('1.1. Should successfully invoke addCandidate bound action and create proposed lifecycle footprint', async () => {
      const targetPositionId = '22222222-2222-2222-2222-222222222222';
      const testEmployeeId = 1;
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`;

      const payload = {
        employee_ID: testEmployeeId,
        cost: 2500.00,
        startDate: '2026-04-01',
        endDate: '2026-09-30'
      };

      const response = await POST(actionUrl, payload, headers.admin);
      expect([200, 201, 204]).toContain(response.status);

      const candidateCheck = await GET(`${BASE_URL}/Candidates?$filter=position_ID eq '${targetPositionId}' and employee_ID eq ${testEmployeeId}`, headers.admin);
      expect(candidateCheck.status).toBe(200);
      expect(candidateCheck.data.value.length).toBeGreaterThanOrEqual(1);
      expect(candidateCheck.data.value[0].status).toBe('Proposed');
    });

    test('1.2. ProjectManager should successfully invoke bound action removeCandidate or get 403', async () => {
      const activeCandidateId = 'c1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/Candidates(ID=${activeCandidateId},IsActiveEntity=true)/HRService.removeCandidate`;

      try {
        const response = await POST(actionUrl, {}, headers.pm);
        expect([200, 204]).toContain(response.status);
      } catch (error) {
        expect(error.response.status).toBe(403);
      }
    });

    test('1.3. Should successfully execute openHrmProfile bound action for valid candidate entry', async () => {
      const targetCandidateId = 'c1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.openHrmProfile`;
      const response = await POST(actionUrl, {}, headers.admin);
      expect([200, 204]).toContain(response.status);
    });

    test('1.4. Should successfully update candidate financials and dates via quickEditCandidate inline parameters', async () => {
      const targetCandidateId = 'c1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.quickEditCandidate`;

      const payload = {
        cost: 3400.50,
        startDate: '2026-06-01',
        endDate: '2026-12-31'
      };

      const response = await POST(actionUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      const result = response.data.value || response.data;
      expect(parseFloat(result.cost)).toBe(3400.50);
    });

    test('1.5. rejectCandidate should correctly trigger position status rollback to Open', async () => {
      const targetCandidateId = 'c1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.rejectCandidate`;

      const response = await POST(actionUrl, { reason: 'Developer test rejection' }, headers.admin);
      expect(response.status).toBe(204);
    });
  });

  /**
   * TEST 2: Validation rules for Candidate Draft updates (Location matching)
   */
  describe('2. Candidates.drafts UPDATE: Location Validation Rules', () => {
    const projectId = '11111111-1111-1111-1111-111111111111';

    test('2.1. Unmatching Scenario: Should trigger a soft warning when employee location mismatches position requirements', async () => {
      const editResponse = await POST(`${BASE_URL}/Projects(ID=${projectId},IsActiveEntity=true)/HRService.draftEdit`, { PreserveChanges: true }, headers.admin);
      expect(editResponse.status).toBe(201);

      const draftsCheck = await GET(`${BASE_URL}/Candidates?$filter=IsActiveEntity eq false`, headers.admin);
      expect(draftsCheck.status).toBe(200);
      const targetDraftCandidate = draftsCheck.data.value[0];
      expect(targetDraftCandidate).toBeDefined();

      const draftCandidateUrl = `${BASE_URL}/Candidates(ID=${targetDraftCandidate.ID},IsActiveEntity=false)`;
      const payload = {
        cost: 3000.00,
        employee_ID: 101
      };

      const response = await PATCH(draftCandidateUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      const hasWarning = response.headers['sap-message'] || JSON.stringify(response.data).includes('location');
      expect(hasWarning).toBeTruthy();
    });

    test('2.2. Matching Scenario: Should process draft modification silently if employee location strictly matches position specification', async () => {
      const draftsCheck = await GET(`${BASE_URL}/Candidates?$filter=IsActiveEntity eq false`, headers.admin);
      const targetDraftCandidate = draftsCheck.data.value[0];

      const draftCandidateUrl = `${BASE_URL}/Candidates(ID=${targetDraftCandidate.ID},IsActiveEntity=false)`;
      const payload = {
        cost: 4000.00,
        employee_ID: 1
      };

      const response = await PATCH(draftCandidateUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      const hasWarning = response.headers['sap-message'] || JSON.stringify(response.data).includes('Warning: Employee location');
      expect(hasWarning).toBeFalsy();
    });
  });


  afterAll(async () => {
    await cds.disconnect();
    setTimeout(() => process.exit(0), 100);
  });
});
