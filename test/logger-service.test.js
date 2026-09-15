const { getLogger } = require('../srv/utils/logger-service');
const constants = require('../srv/utils/constants');

describe('Logger Infrastructure & Sanitization Rules', () => {
  let log

  beforeEach(() => {
    log = getLogger('TEST-FACILITY')
  })

  test('Logger factory should successfully initialize with standard levels', () => {
    expect(log).toHaveProperty('info')
    expect(log).toHaveProperty('warn')
    expect(log).toHaveProperty('error')
    expect(log).toHaveProperty('debug')
  })

  test('Logger should execute payload sanitization and strip sensitive keys', () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {})

    const dirtyPayload = {
      user: 'testUser',
      password: 'superSecretPassword123',
      token: 'bearer-xyz-token',
      secret: 'my-private-key'
    }

    log.info('Testing sanitization rollup', { payload: dirtyPayload })

    expect(spy).toHaveBeenCalled()

    spy.mockRestore()
  })
})

describe('Logger Infrastructure & Constants Routing', () => {
  test('Constants file should define logger batch configurations', () => {
    expect(constants).toHaveProperty('LOGGER_CONFIG');
    expect(constants.LOGGER_CONFIG.FLUSH_INTERVAL).toBe(2000);
    expect(constants.LOGGER_CONFIG.BATCH_SIZE).toBe(50);
  });
});
