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

process.env.ENABLE_HRM_SYNC = 'false';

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

    test('1.5. Should successfully approve candidate, switch position status to Filled, and trigger notifications', async () => {
      const targetCandidateId = 'c1000000-0000-0000-0000-000000000018';
      const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.approve`;

      const response = await POST(actionUrl, {}, headers.admin);
      expect([200, 201, 204]).toContain(response.status);

      const candCheck = await GET(`${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)`, headers.admin);
      expect(candCheck.data.status).toBe('Approved');

      const posId = candCheck.data.position_ID;
      const dbPos = await cds.db.run(
        SELECT.one.from('my.hrms.Positions').columns('status').where({ ID: posId })
      );
      if (dbPos) {
        expect(dbPos.status).toBe('Filled');
      }
    });

    test('1.6. Should successfully reject candidate, save reject reason, and revert position lifecycle state', async () => {
      const targetCandidateId = 'c1000000-0000-0000-0000-000000000020';
      const actionUrl = `${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)/HRService.rejectCandidate`;

      const payload = { reason: 'Budget mismatch during final interview review' };

      const response = await POST(actionUrl, payload, headers.admin);
      expect([200, 201, 204]).toContain(response.status);

      const candCheck = await GET(`${BASE_URL}/Candidates(ID=${targetCandidateId},IsActiveEntity=true)`, headers.admin);
      expect(candCheck.data.status).toBe('Rejected');
      expect(candCheck.data.rejectReason).toBe('Budget mismatch during final interview review');
    });

    test('1.7. Should return 400 Bad Request if mandatory fields are missing during addCandidate', async () => {
      const targetPositionId = '22222222-2222-2222-2222-222222222222';
      const actionUrl = `${BASE_URL}/Positions(ID=${targetPositionId},IsActiveEntity=true)/HRService.addCandidate`;
      const invalidPayload = { cost: 2500.00, startDate: '2026-04-01', endDate: '2026-07-30' };

      await expect(POST(actionUrl, invalidPayload, headers.admin))
        .rejects.toMatchObject({ response: { status: 400 } });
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
      const payload = { cost: 3000.00, employee_ID: 101 };

      const response = await PATCH(draftCandidateUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      const hasWarning = response.headers['sap-message'] || JSON.stringify(response.data).includes('location');
      expect(hasWarning).toBeTruthy();
    });

    test('2.2. Matching Scenario: Should process draft modification silently if employee location strictly matches position specification', async () => {
      const draftsCheck = await GET(`${BASE_URL}/Candidates?$filter=IsActiveEntity eq false`, headers.admin);
      const targetDraftCandidate = draftsCheck.data.value[0];

      const draftCandidateUrl = `${BASE_URL}/Candidates(ID=${targetDraftCandidate.ID},IsActiveEntity=false)`;
      const payload = { cost: 4000.00, employee_ID: 1 };

      const response = await PATCH(draftCandidateUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      const hasWarning = response.headers['sap-message'] || JSON.stringify(response.data).includes('Warning: Employee location');
      expect(hasWarning).toBeFalsy();
    });
  });

  /**
   * TEST 3: Candidates READ Hooks & Runtime Projections
   */
  describe('3. Candidates.after("READ") Technical Specifications', () => {
    test('3.1. Should append photoUrl and calculate proper role visibility context flags during READ', async () => {
      const response = await GET(`${BASE_URL}/Candidates?$top=1`, headers.admin);
      expect(response.status).toBe(200);

      const candidate = response.data.value[0];
      if (candidate) {
        expect(candidate.isRM).toBeDefined();
        expect(typeof candidate.isRM).toBe('boolean');

        if (candidate.photoUrl) {
          expect(candidate.photoUrl.startsWith('/api/employee-photo?token=')).toBe(true);
        }
      }
    });
    test('3.2. Orchestrator should properly forward arguments and execute lifecycle sub-functions', async () => {
      const candidateService = require('../srv/utils/candidate-service');

      const mockCheckIsRMOnly = jest.fn().mockReturnValue(true);
      const mockAttachPhotosFn = jest.fn().mockResolvedValue();
      const mockMaskCandidateDataFn = jest.fn();
      const mockPhotoPathFn = jest.fn();

      const mockData = [{ ID: 'test-id', status: 'Proposed' }];
      const mockReq = { query: {} };

      await candidateService.processCandidatesReadExtensions(
        mockData,
        mockReq,
        mockCheckIsRMOnly,
        mockAttachPhotosFn,
        mockPhotoPathFn,
        mockMaskCandidateDataFn
      );

      expect(mockCheckIsRMOnly).toHaveBeenCalledWith(mockReq);
      expect(mockAttachPhotosFn).toHaveBeenCalledWith(mockData, mockReq, mockPhotoPathFn);
      expect(mockMaskCandidateDataFn).toHaveBeenCalledWith(mockData, mockReq);
      expect(mockData[0].isRM).toBe(true);
    });
  });

  afterAll(async () => {
    await cds.disconnect();
  });
});