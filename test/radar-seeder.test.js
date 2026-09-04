const cds = require('@sap/cds');
const { seedResourceRadarMockData } = require('../srv/utils/radar-seeder');

describe('Resource Radar MVP Mock Seeder Tests', () => {
  test('Should skip seeding completely if NODE_ENV is set to test', async () => {
    const txSpy = jest.spyOn(cds, 'tx');
    await seedResourceRadarMockData();
    expect(txSpy).not.toHaveBeenCalled();
    txSpy.mockRestore();
  });
});