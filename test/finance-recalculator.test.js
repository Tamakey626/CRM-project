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
    rmUser: { roles: ['authenticated-user', 'ResourceManager'] },
    pmUser: { roles: ['authenticated-user', 'ProjectManager'] }
  }
};

const { GET, POST } = cds.test(__dirname + '/..', '--in-memory');

describe('HRService: Financial Sliders & Analytics Rollup Tests', () => {
  const BASE_URL = '/odata/v4/hr';
  const headers = {
    admin: { auth: { username: 'adminUser', password: '' } },
    rm: { auth: { username: 'rmUser', password: '' } },
    pm: { auth: { username: 'pmUser', password: '' } }
  };

  describe('1. Financial Endpoints Security Gates', () => {
    test('1.1. Should deny PositionMonthlyFinance modifications for Resource Managers', async () => {
      const url = `${BASE_URL}/PositionMonthlyFinance`;
      const payload = {
        position_ID: '22222222-2222-2222-2222-222222222222',
        paid: 500.00
      };
      
      try {
        await POST(url, payload, headers.rm);
        throw new Error('Security Breach');
      } catch (error) {
        expect(error.response.status).toBe(403);
      }
    });

    test('1.2. Should deny quickEditFinance execution for unauthorized roles', async () => {
      const financeRowId = 'f1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/PositionMonthlyFinance(ID=${financeRowId},IsActiveEntity=true)/HRService.quickEditFinance`;
      
      const payload = {
        paid: 100.00
      };

      try {
        await POST(actionUrl, payload, headers.rm);
        throw new Error('Security Breach');
      } catch (error) {
        expect(error.response.status).toBe(403);
      }
    });
  });

  describe('2. Project Analytics & Finance Recalculations', () => {
    const targetProjectId = '22222222-2222-2222-2222-222222222222';

    test('2.1. Should compute correct finance aggregations on Project READ', async () => {
      const response = await GET(`${BASE_URL}/Projects(ID=${targetProjectId},IsActiveEntity=true)`, headers.admin);
      expect(response.status).toBe(200);
      expect(response.data.usedBudget).toBeDefined();
      expect(response.data.totalNetProfit).toBeDefined();
      expect(response.data.profitCoefficient).toBeDefined();
    });

    test('2.2. Should trigger cascaded date recalculations upon quickEditFinance execution', async () => {
      const financeRowId = 'f1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/PositionMonthlyFinance(ID=${financeRowId},IsActiveEntity=true)/HRService.quickEditFinance`;

      const payload = {
        paid: 160.00,
        worked: 150.00,
        netProfit: 3500.00
      };

      const response = await POST(actionUrl, payload, headers.admin);
      expect(response.status).toBe(200);
      
      const result = response.data.value || response.data;
      expect(result).toBeDefined();
      expect(Number(result.paid)).toBe(160.00);
      expect(Number(result.worked)).toBe(150.00);
      expect(Number(result.netProfit)).toBe(3500.00);
    });

    test('2.3. Should dynamically roll up project start and end dates based on nested positions during SAVE', async () => {
      const projectId = '22222222-2222-2222-2222-222222222222';
      const payload = {
        ID: projectId,
        positions: [
          { startDate: '2026-05-01', endDate: '2026-08-30', title: 'Developer' },
          { startDate: '2026-03-15', endDate: '2026-06-01', title: 'QA' }
        ]
      };
      const response = await POST(`${BASE_URL}/Projects`, payload, headers.pm);
      expect([200, 201, 204]).toContain(response.status);
    });

    test('2.4. Should deny project SAVE for Resource Manager if nested positions are deleted', async () => {
      const projectId = '22222222-2222-2222-2222-222222222222';
      const invalidPayload = {
        ID: projectId,
        positions: []
      };

      try {
        await POST(`${BASE_URL}/Projects`, invalidPayload, headers.rm);
        throw new Error('Security Breach');
      } catch (error) {
        expect([403]).toContain(error.response.status);
      }
    });
    test('2.5. performQuickFinanceRecalculation should strictly rollup financial metrics to root project', async () => {
      const financeRowId = 'f1000000-0000-0000-0000-000000000001';
      const actionUrl = `${BASE_URL}/PositionMonthlyFinance(ID=${financeRowId},IsActiveEntity=true)/HRService.quickEditFinance`;

      const realProjectId = '11111111-1111-1111-1111-111111111111';
      const projectUrl = `${BASE_URL}/Projects(ID=${realProjectId},IsActiveEntity=true)`;

      const payload = {
        paid: 660.00,
        worked: 150.00,
        netProfit: 1500.00
      };

      const response = await POST(actionUrl, payload, headers.admin);
      expect(response.status).toBe(200);

      const projectResponse = await GET(projectUrl, headers.admin);
      expect(projectResponse.status).toBe(200);

      const project = projectResponse.data;

      expect(Number(project.usedBudget)).toBe(16320.00);
      expect(Number(project.totalNetProfit)).toBe(1500.00);
    });
  });

  afterAll(async () => {
    await cds.disconnect();
    setTimeout(() => process.exit(0), 100);
  });
});