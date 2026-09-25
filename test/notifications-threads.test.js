jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), critical: jest.fn() })
}));

const mockCreateMessage = jest.fn();
jest.mock('googleapis', () => ({
  google: {
    auth: { GoogleAuth: jest.fn() },
    chat: () => ({
      spaces: {
        messages: { create: mockCreateMessage },
        members: { get: jest.fn().mockRejectedValue(Object.assign(new Error('nf'), { response: { status: 404 } })) }
      }
    })
  }
}));

const mockThreads = new Set();
jest.mock('@sap/cds', () => ({
  entities: () => ({ ChatThreads: 'ChatThreads', Employees: 'Employees' }),
  db: { tx: fn => fn({ run: async q => q() }) }
}));
global.SELECT = {
  one: { from: entity => ({
    where: w => () => (entity === 'ChatThreads' && mockThreads.has(`${w.spaceId}|${w.threadKey}`) ? w : null),
    columns: () => ({ where: () => () => null })
  }) }
};
global.UPSERT = { into: () => ({ entries: e => () => mockThreads.add(`${e.spaceId}|${e.threadKey}`) }) };
global.UPDATE = () => ({ set: () => ({ where: () => () => null }) });

process.env.GOOGLE_CREDENTIALS = '{}';
jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });

const { sendProjectChatNotification } = require('../srv/notifications');

const project = { ID: 'p1', name: 'T4D', googleChatWebhook: 'spaces/AAQArUhsi5M' };
const rmGroups = [{
  rmEmail: 'rm@innowise.com',
  rmGoogleId: '111',
  positions: [{ title: 'Python Developer', grade: 'Senior', responsible: 'rm@innowise.com' }]
}];

async function send() {
  const promise = sendProjectChatNotification(project, rmGroups);
  await jest.runAllTimersAsync();
  await promise;
}

const sentTexts = () => mockCreateMessage.mock.calls.map(([args]) => args.requestBody.text);

beforeEach(() => {
  mockThreads.clear();
  mockCreateMessage.mockReset().mockResolvedValue({ data: {} });
});

test('first send creates the department thread with a header, then posts positions into it', async () => {
  await send();

  const texts = sentTexts();
  expect(texts).toHaveLength(2);
  expect(texts[0]).toMatch(/^🚀 \*T4D\* - Staffing updates for/);
  expect(texts[1]).toMatch(/Attention <users\/111>/);
  expect(mockCreateMessage.mock.calls.every(([a]) => a.threadKey === mockCreateMessage.mock.calls[0][0].threadKey)).toBe(true);
});

test('next send into the same thread posts only the positions, without repeating the header', async () => {
  await send();
  mockCreateMessage.mockClear();

  await send();

  const texts = sentTexts();
  expect(texts).toHaveLength(1);
  expect(texts[0]).toMatch(/Attention/);
  expect(texts[0]).not.toMatch(/Staffing updates for/);
});

test('header failure does not mark the thread as created', async () => {
  mockCreateMessage.mockRejectedValueOnce(new Error('boom'));
  await send();
  expect(mockThreads.size).toBe(0);
});
