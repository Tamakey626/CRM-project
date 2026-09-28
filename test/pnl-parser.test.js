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
const { parsePnLData } = require('../srv/pnl-parser');
const hrServiceHandler = require('../srv/service');

/**
 * TEST 1: PnL Data Parser Core Unit Tests
 */
describe('1. PnL Data Parser Unit Tests', () => {
  const mockYear = 2026;
  let mockValues, mockFormulas;

  beforeEach(() => {
    mockValues = Array(100).fill(null).map(() => Array(50).fill(''));
    mockFormulas = Array(100).fill(null).map(() => Array(50).fill(''));

    // FIX: Restored original index [12] for norm hours configuration row
    for (let col = 4; col < 4 + 12; col++) {
      mockValues[12][col] = 168;
    }
  });

  test('1.1. Should return empty positions array if sheet contains no roles data', () => {
    const result = parsePnLData(mockValues, mockFormulas, mockYear);
    expect(result.positions).toEqual([]);
    expect(result.projectDates.startDate).toBeNull();
  });

  test('1.2. Should successfully parse active role block, map dates and extract maximum gross salary from formula', () => {
    const rowOffset = 24;

    mockValues[rowOffset][0] = 'Middle';
    mockValues[rowOffset][1] = 'Java Developer';

    mockValues[rowOffset + 3][5] = 168;
    mockValues[rowOffset + 3][6] = 168;

    mockValues[rowOffset + 4][5] = 150;
    mockValues[rowOffset + 4][6] = 160;

    mockFormulas[rowOffset + 8][5] = '=168 * 25.5';

    const result = parsePnLData(mockValues, mockFormulas, mockYear);

    expect(result.positions.length).toBe(1);

    // FIX: Restored array index zero access for positional evaluations
    const javaPos = result.positions[0];
    expect(javaPos.position).toBe('Java Developer');
    expect(javaPos.grade).toBe('Middle');
    expect(javaPos.department).toBe('Java');
    expect(javaPos.responsibleRM).toBe('marina.gritskova@innowise.com');
    expect(javaPos.salaryGross).toBe(25.5);
    expect(javaPos.startDate).toBe('2026-03-01');
    expect(javaPos.endDate).toBe('2026-04-30');
  });
});

/**
 * TEST 2: Custom Action previewPnL Core Handler Unit Validation
 */
describe('2. HRService: previewPnL Action Unit Validation', () => {
  let originalCdsQlSelect;

  beforeAll(() => {
    originalCdsQlSelect = cds.ql.SELECT;
  });

  afterAll(() => {
    cds.ql.SELECT = originalCdsQlSelect;
    jest.restoreAllMocks();
  });

  test('2.1. Should queue 400 error via req.error if project data lacks googleSheetLink', async () => {
    let capturedHandler;

    const mockSrv = {
      entities: { Candidates: {}, Projects: 'my.hrms.Projects', Positions: {}, Employees: {}, PositionMonthlyFinance: {} },
      on: jest.fn().mockImplementation((event, entity, handler) => {
        if (event === 'previewPnL') capturedHandler = handler;
      }),
      before: jest.fn(),
      after: jest.fn()
    };

    hrServiceHandler(mockSrv);

    const mockReq = {
      params: [{ ID: 'test-project-111' }],
      error: jest.fn()
    };

    cds.ql.SELECT = {
      one: {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockResolvedValue({
          ID: 'test-project-111',
          googleSheetLink: null
        })
      }
    };

    await capturedHandler(mockReq);

    expect(mockReq.error).toHaveBeenCalledWith(
      400,
      "Please add a Google Sheet link to the project and save it first."
    );
  });

  test('2.2. Should return a lightweight mapped array of positions if Google Sheet link exists', async () => {
    jest.resetModules();
    const googleSheetsModule = require('../srv/utils/google-sheets');

    const mockFetch = jest.fn().mockResolvedValue({
      positions: [
        { position: 'Senior JS Developer', grade: 'B3', department: 'Frontend' },
        { position: 'QA Engineer', grade: 'A2', department: 'QA' }
      ]
    });
    googleSheetsModule.fetchGoogleSheetData = mockFetch;

    const freshHrServiceHandler = require('../srv/service');
    const freshCds = require('@sap/cds');

    let capturedHandler;
    const mockSrv = {
      entities: { Candidates: {}, Projects: 'my.hrms.Projects', Positions: {}, Employees: {}, PositionMonthlyFinance: {} },
      on: jest.fn().mockImplementation((event, entity, handler) => {
        if (event === 'previewPnL') capturedHandler = handler;
      }),
      before: jest.fn(),
      after: jest.fn()
    };

    freshHrServiceHandler(mockSrv);

    const mockReq = {
      params: [{ ID: 'test-project-222' }],
      error: jest.fn()
    };

    freshCds.ql.SELECT = {
      one: {
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockResolvedValue({
          ID: 'test-project-222',
          googleSheetLink: 'https://docs.google.com/spreadsheets/d/1Fp1gTuq-9JGOx5BSXM4_xRk5LipXJEAuXTn9wTmsJh4/edit?pli=1&gid=1556678959#gid=1556678959'
        })
      }
    };

    const originalCdsTx = freshCds.tx;
    freshCds.tx = jest.fn().mockReturnValue({});

    const result = await capturedHandler(mockReq);

    freshCds.tx = originalCdsTx;

    expect(result).toEqual([
      { title: 'Senior JS Developer', grade: 'B3', department: 'Frontend' },
      { title: 'QA Engineer', grade: 'A2', department: 'QA' }
    ]);
  });

});