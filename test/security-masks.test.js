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

if (!cds.env.fiori) cds.env.fiori = {};
cds.env.fiori.bypass_draft = true;

if (!cds.env.requires) cds.env.requires = {};
cds.env.requires.db = { kind: 'sqlite' };
cds.env.requires.auth = {
  kind: 'mocked',
  users: {
    adminUser: { roles: ['authenticated-user', 'Admin'] },
    rmUser: { roles: ['authenticated-user', 'ResourceManager'] },
    pmUser: { roles: ['authenticated-user', 'ProjectManager'] },
    dmUser: { roles: ['authenticated-user', 'DeliveryManager'] }
  }
};

const { GET, POST, DELETE, PATCH } = cds.test(__dirname + '/..', '--in-memory');

describe('Security Gates, Filters & Data Obfuscation Tests', () => {
  const BASE_URL = '/odata/v4/hr';
  const headers = {
    admin: { auth: { username: 'adminUser', password: '' } },
    rm: { auth: { username: 'rmUser', password: '' } },
    pm: { auth: { username: 'pmUser', password: '' } },
    dm: { auth: { username: 'dmUser', password: '' } }
  };

  describe('1. In-Memory Object Data Masking (Unit Layer)', () => {
    const {
      maskSensitiveProjectDataForDM,
      maskSensitiveCandidateDataForDM,
      maskProjectControlFlagsForRM
    } = require('../srv/helpers/security-masks');

    test('1.1. maskSensitiveProjectDataForDM should strictly nullify corporate financial data for DM', () => {
      const mockReq = { user: { is: (role) => role === 'DeliveryManager' } };
      const mockProjects = [{
        ID: 'p1',
        name: 'ERP Core',
        budget: 50000,
        totalNetProfit: 12000,
        isSyncEnabled: true,
        candidatesList: [{ ID: 'c1', cost: 3500 }]
      }];

      maskSensitiveProjectDataForDM(mockProjects, mockReq);

      expect(mockProjects[0].budget).toBeNull();
      expect(mockProjects[0].totalNetProfit).toBeNull();
      expect(mockProjects[0].isSyncEnabled).toBe(false);
      expect(mockProjects[0].isDM).toBe(true);
      expect(mockProjects[0].name).toBe('ERP Core');
      expect(mockProjects[0].candidatesList[0].cost).toBeNull();
    });

    test('1.2. maskSensitiveCandidateDataForDM should only evaluate isDM flag without touching flat costs', () => {
      const mockReq = { user: { is: (role) => role === 'DeliveryManager' } };
      const mockCandidates = [{ ID: 'c1', name: 'John Doe', cost: 3500 }];

      maskSensitiveCandidateDataForDM(mockCandidates, mockReq);

      expect(mockCandidates[0].isDM).toBe(true);
      expect(mockCandidates[0].cost).toBe(3500);
    });

    test('1.3. maskProjectControlFlagsForRM should strictly drop execution switches for RM context', () => {
      const mockReq = { user: { is: (role) => role === 'ResourceManager' } };
      const mockProjects = [{ ID: 'p1', isStartProjectEnabled: true, isFinishProjectEnabled: true }];

      maskProjectControlFlagsForRM(mockProjects, mockReq);

      expect(mockProjects[0].isStartProjectEnabled).toBe(false);
      expect(mockProjects[0].isFinishProjectEnabled).toBe(false);
    });
  });

  describe('2. Role-Based Access Control & Scoping Filters (OData Integration Layer)', () => {

    test('2.1. Should block delete operations on active Projects for Resource Managers (403)', async () => {
      const targetProjectId = '22222222-2222-2222-2222-222222222222';
      await expect(DELETE(`${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`, headers.rm))
        .rejects.toMatchObject({ response: { status: 403 } });
    });

    test('2.2. Should deny position UPDATE for Resource Manager if modifying forbidden title fields', async () => {
      const activePositionId = '22222222-2222-2222-2222-222222222222';

      const sendRequestUrl = `${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=true)/HRService.sendRequest`;
      await POST(sendRequestUrl, {}, headers.admin);

      const positionUrl = `${BASE_URL}/Positions(ID=${activePositionId},IsActiveEntity=false)`;
      const forbiddenPayload = {
        title: 'Malicious Overridden Title State'
      };

      try {
        await PATCH(positionUrl, forbiddenPayload, headers.rm);
        throw new Error('Vulnerability: Security block allowed RM to modify position title!');
      } catch (error) {
        expect([403, 404]).toContain(error.response.status);
      }
    });

    test('2.3. Should prevent addPosition invocation for Resource Manager boundaries (403)', async () => {
      const targetProjectId = '22222222-2222-2222-2222-222222222222';
      const actionUrl = `${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)/HRService.addPosition`;
      const payload = { title: 'Security Test Dev', grade: 'Senior' };

      await expect(POST(actionUrl, payload, headers.rm))
        .rejects.toMatchObject({ response: { status: 403 } });
    });

    test('2.4. Resource Manager should be strictly isolated from viewing draft position structures', async () => {
      const response = await GET(`${BASE_URL}/Positions`, headers.rm);
      expect(response.status).toBe(200);

      const positions = response.data.value || response.data;
      expect(Array.isArray(positions)).toBe(true);

      const hasDraftPositions = positions.some(p => p.status === 'Draft' || p.positionStatus === 'Draft');
      expect(hasDraftPositions).toBe(false);
    });
  });

  afterAll(async () => {
    await cds.disconnect();
    setTimeout(() => process.exit(0), 100);
  });
});
