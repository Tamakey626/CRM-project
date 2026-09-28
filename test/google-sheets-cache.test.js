jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), critical: jest.fn() })
}));

const mockValuesGet = jest.fn(async () => ({ data: { values: [['cell']] } }));
jest.mock('googleapis', () => ({
  google: {
    auth: { GoogleAuth: jest.fn() },
    sheets: () => ({ spreadsheets: { get: jest.fn(async () => ({ data: { sheets: [] } })), values: { get: mockValuesGet } } })
  }
}));

let mockParseCalls = 0;
jest.mock('../srv/pnl-parser', () => ({
  parsePnLData: () => ({ positions: [{ position: 'Dev', version: ++mockParseCalls }] })
}));

process.env.GOOGLE_CREDENTIALS = '{}';
const { fetchGoogleSheetData } = require('../srv/utils/google-sheets');

const project = { ID: 'p1', googleSheetLink: 'https://docs.google.com/spreadsheets/d/abc123/edit' };

test('cached P&L is reused, fresh read bypasses the cache', async () => {
  const first = await fetchGoogleSheetData(project);
  const cached = await fetchGoogleSheetData(project, null);
  expect(cached).toEqual(first);
  expect(mockValuesGet).toHaveBeenCalledTimes(2);

  const fresh = await fetchGoogleSheetData(project, null, { fresh: true });
  expect(fresh.positions[0].version).toBe(2);
  expect(mockValuesGet).toHaveBeenCalledTimes(4);

  const afterFresh = await fetchGoogleSheetData(project, null);
  expect(afterFresh).toEqual(fresh);
  expect(mockValuesGet).toHaveBeenCalledTimes(4);
});
