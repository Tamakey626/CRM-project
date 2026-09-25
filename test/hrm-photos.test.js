jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), critical: jest.fn() })
}));

let mockEmployees = {};
jest.mock('@sap/cds', () => ({ db: { run: async q => q() } }));
global.SELECT = { one: { from: () => ({ columns: () => ({ where: ({ ID }) => () => mockEmployees[ID] || null }) }) } };

jest.mock('../srv/hrm-sync', () => ({ getAccessToken: jest.fn(async () => 'access'), HRM_HOST: 'https://hrm.example' }));

process.env.TECH_JWT_SECRET = 'test-secret';
const jwt = require('jsonwebtoken');
const hrmPhotos = require('../srv/utils/hrm-photos');

const fileToken = 'h.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.s';
const tokenOf = path => decodeURIComponent(path.split('token=')[1]);

function mockFetch() {
  global.fetch = jest.fn(async url => {
    if (url.includes('/file-token')) return { ok: true, text: async () => JSON.stringify({ fileToken }) };
    return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer };
  });
}

beforeEach(() => {
  mockEmployees = { 7: { photoFile: 'photos/attachment-1.png' } };
  hrmPhotos._photoCache.clear();
  mockFetch();
});

describe('extractPhotoFile', () => {
  test.each([
    ['https://hrm-assets-bucket.s3.eu-north-1.amazonaws.com/photos/attachment-1.png?X-Amz-Date=1', 'photos/attachment-1.png'],
    ['photos%2Fattachment-1.png', 'photos/attachment-1.png'],
    ['photos/attachment-1.png', 'photos/attachment-1.png'],
    [null, null],
    ['https://example.com/other.png', null]
  ])('%p -> %p', (input, expected) => {
    expect(hrmPhotos.extractPhotoFile(input)).toBe(expected);
  });
});

test('photoPath signs the employee id', () => {
  const path = hrmPhotos.photoPath(7);
  expect(path).toMatch(/^\/api\/employee-photo\?token=/);
  expect(jwt.verify(tokenOf(path), 'test-secret').e).toBe(7);
});

test('loadPhoto fetches the image through the HRM pre-signed link and caches it', async () => {
  const photo = await hrmPhotos.loadPhoto(tokenOf(hrmPhotos.photoPath(7)));

  expect(photo.contentType).toBe('image/png');
  expect([...photo.body]).toEqual([1, 2, 3]);
  const photoCall = global.fetch.mock.calls.map(([u]) => u).find(u => u.includes('pre-signed-link'));
  expect(photoCall).toBe('https://hrm.example/api/file-management/api/v1/employee-photos/pre-signed-link'
    + `?fileName=photos%2Fattachment-1.png&fileToken=${encodeURIComponent('Bearer ' + fileToken)}`);

  global.fetch.mockClear();
  await hrmPhotos.loadPhoto(tokenOf(hrmPhotos.photoPath(7)));
  expect(global.fetch).not.toHaveBeenCalled();
});

test('loadPhoto rejects forged tokens and employees without a photo', async () => {
  expect(await hrmPhotos.loadPhoto(jwt.sign({ e: 7 }, 'other-secret'))).toBeNull();
  mockEmployees = { 8: { photoFile: null } };
  expect(await hrmPhotos.loadPhoto(tokenOf(hrmPhotos.photoPath(8)))).toBeNull();
});
