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

const mockSyncEmployees = jest.fn().mockResolvedValue();
jest.mock('../srv/hrm-sync', () => ({
  syncEmployees: () => mockSyncEmployees()
}));

const cds = require('@sap/cds');
const hrServiceHandler = require('../srv/service');

describe('Background HRM Synchronization Lifecycle', () => {
  let originalNodeEnv;
  let originalEnableSync;
  let capturedServedHandler;

  beforeAll(() => {
    originalNodeEnv = process.env.NODE_ENV;
    originalEnableSync = process.env.ENABLE_HRM_SYNC;
    global.setInterval = jest.fn();

    cds.once = jest.fn().mockImplementation((event, handler) => {
      if (event === 'served') {
        capturedServedHandler = handler;
      }
    });

    const mockSrv = {
      entities: { Candidates: {}, Projects: {}, Positions: {}, Employees: {}, PositionMonthlyFinance: {} },
      on: jest.fn(), before: jest.fn(), after: jest.fn()
    };
    hrServiceHandler(mockSrv);
  });

  beforeEach(() => {
    mockSyncEmployees.mockClear();
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
    process.env.ENABLE_HRM_SYNC = originalEnableSync;
    jest.restoreAllMocks();
  });

  test('1.1. Should skip HRM sync execution if environment variables do not satisfy production or sync criteria', async () => {
    process.env.NODE_ENV = 'development';
    process.env.ENABLE_HRM_SYNC = 'false';

    await capturedServedHandler();

    expect(mockSyncEmployees).not.toHaveBeenCalled();
  });

  test('1.2. Should successfully invoke syncEmployees background process when ENABLE_HRM_SYNC is explicitly enabled', async () => {
    process.env.NODE_ENV = 'development';
    process.env.ENABLE_HRM_SYNC = 'true';

    await capturedServedHandler();

    expect(mockSyncEmployees).toHaveBeenCalledTimes(1);
  });
});