const { formatSheetLabel } = require('../srv/utils/sheet-link');

describe('formatSheetLabel', () => {
  test.each([
    ['https://docs.google.com/spreadsheets/d/1Fp1gTuq-9JGOx5BSXM4_xRk5LipXJEAuXTn9wTmsJh4/edit?gid=0#gid=0', 'spreadsheets/1Fp1gTuq…TmsJh4'],
    ['https://docs.google.com/spreadsheets/d/shortId123/edit', 'spreadsheets/shortId123'],
    ['not a sheet link', 'not a sheet link'],
    [null, null],
    ['', null]
  ])('%p -> %p', (input, expected) => {
    expect(formatSheetLabel(input)).toBe(expected);
  });
});
