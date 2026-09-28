jest.mock('../srv/utils/logger-service', () => ({
  getLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), critical: jest.fn() })
}));

const mockCreateMember = jest.fn();
const mockGetToken = jest.fn();
const mockAuthUrlOptions = [];
jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        generateCodeVerifierAsync: async () => ({ codeVerifier: 'verifier', codeChallenge: 'challenge' }),
        generateAuthUrl: opts => { mockAuthUrlOptions.push(opts); return `https://accounts.google.com/o/oauth2/v2/auth?state=${opts.state}`; },
        getToken: mockGetToken,
        setCredentials: jest.fn()
      }))
    },
    chat: () => ({ spaces: { members: { create: mockCreateMember } } })
  }
}));

const mockResolveGoogleId = jest.fn();
const mockCacheGoogleId = jest.fn();
jest.mock('../srv/notifications', () => ({
  resolveGoogleId: (...args) => mockResolveGoogleId(...args),
  cacheGoogleId: (...args) => mockCacheGoogleId(...args),
  extractNumericId: name => (name ? name.replace('users/', '') : null)
}));

const mockRows = {};
jest.mock('@sap/cds', () => ({
  entities: () => ({
    Positions: { name: 'Positions', drafts: { name: 'Positions.drafts' } },
    Projects: { name: 'Projects', drafts: { name: 'Projects.drafts' } }
  }),
  db: { run: async query => query }
}));
global.SELECT = {
  one: { from: entity => ({ where: ({ ID }) => (mockRows[entity.name] || []).find(r => r.ID === ID) || null }) }
};

const oauth = require('../srv/utils/chat-members-oauth');

const PM = 'pm@innowise.com';
const stateOf = url => new URL(url).searchParams.get('state');

beforeEach(() => {
  process.env.GOOGLE_OAUTH_CLIENT_ID = 'client-id';
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = 'client-secret';
  process.env.GOOGLE_OAUTH_REDIRECT_URI = 'https://dev.example.com/oauth2/chat-callback';
  mockRows.Projects = [{ ID: 'proj1', ownerEmail: PM, googleChatWebhook: 'https://chat.google.com/room/AAQArUhsi5M' }];
  mockRows.Positions = [
    { ID: 'pos1', project_ID: 'proj1', responsible: 'RM.One@innowise.com' },
    { ID: 'pos2', project_ID: 'proj1', responsible: 'rm.one@innowise.com' },
    { ID: 'pos3', project_ID: 'proj1', responsible: 'rm.two@innowise.com' }
  ];
  mockRows['Positions.drafts'] = [];
  mockRows['Projects.drafts'] = [];
  mockAuthUrlOptions.length = 0;
  oauth._pendingAuthorizations.clear();
  jest.clearAllMocks();
  mockGetToken.mockResolvedValue({ tokens: { access_token: 'pm-token' } });
});

describe('startAuthorization', () => {
  test('skips when OAuth client is not configured', async () => {
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    await expect(oauth.startAuthorization(PM, ['pos1'])).resolves.toMatchObject({ skip: true });
  });

  test('works for a user who is not the project owner', async () => {
    const result = await oauth.startAuthorization('someone@innowise.com', ['pos1', 'pos3']);
    expect(result.url).toContain('accounts.google.com');
    const pending = oauth._pendingAuthorizations.get(stateOf(result.url));
    expect(pending.emails).toEqual(['rm.one@innowise.com', 'rm.two@innowise.com']);
  });

  test('skips when the project has no chat space', async () => {
    mockRows.Projects[0].googleChatWebhook = null;
    await expect(oauth.startAuthorization(PM, ['pos1'])).resolves.toMatchObject({ skip: true });
  });

  test('builds a consent URL with PKCE, online access and login hint', async () => {
    const result = await oauth.startAuthorization(PM, ['pos1', 'pos2', 'pos3']);

    expect(result.url).toContain('accounts.google.com');
    expect(result.ticket).toMatch(/^[0-9a-f]{32}$/);
    expect(mockAuthUrlOptions[0]).toMatchObject({
      access_type: 'online',
      scope: ['https://www.googleapis.com/auth/chat.memberships'],
      login_hint: PM,
      code_challenge_method: 'S256',
      code_challenge: 'challenge'
    });

    const pending = oauth._pendingAuthorizations.get(stateOf(result.url));
    expect(pending.spaceId).toBe('spaces/AAQArUhsi5M');
    expect(pending.emails).toEqual(['rm.one@innowise.com', 'rm.two@innowise.com']);
    expect(pending.ticket).toBe(result.ticket);
  });
});

describe('completeAuthorization', () => {
  async function start() {
    const { url, ticket } = await oauth.startAuthorization(PM, ['pos1', 'pos3']);
    return { state: stateOf(url), ticket };
  }

  test('rejects an unknown state without leaking a ticket', async () => {
    const result = await oauth.completeAuthorization({ code: 'c', state: 'forged' });
    expect(result.error).toMatch(/invalid or expired/);
    expect(result.ticket).toBeUndefined();
  });

  test('state can be used only once', async () => {
    const { state } = await start();
    mockCreateMember.mockResolvedValue({ data: { member: { name: 'users/1' }, state: 'JOINED' } });
    await oauth.completeAuthorization({ code: 'c', state });
    await expect(oauth.completeAuthorization({ code: 'c', state })).resolves.toMatchObject({ error: expect.any(String) });
  });

  test('reports access_denied with the ticket and does not exchange the code', async () => {
    const { state, ticket } = await start();
    const result = await oauth.completeAuthorization({ state, error: 'access_denied' });
    expect(result).toEqual({ ticket, error: 'access_denied' });
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  test('adds RMs with the PM token and caches their numeric IDs', async () => {
    const { state, ticket } = await start();
    mockCreateMember
      .mockResolvedValueOnce({ data: { member: { name: 'users/111' }, state: 'JOINED' } })
      .mockResolvedValueOnce({ data: { member: { name: 'users/222' }, state: 'INVITED' } });

    const result = await oauth.completeAuthorization({ code: 'auth-code', state });

    expect(mockGetToken).toHaveBeenCalledWith({ code: 'auth-code', codeVerifier: 'verifier' });
    expect(mockCreateMember).toHaveBeenCalledWith({
      parent: 'spaces/AAQArUhsi5M',
      requestBody: { member: { name: 'users/rm.one@innowise.com', type: 'HUMAN' } }
    });
    expect(result).toEqual({
      ticket,
      results: [
        { email: 'rm.one@innowise.com', status: 'added' },
        { email: 'rm.two@innowise.com', status: 'invited' }
      ]
    });
    expect(mockCacheGoogleId).toHaveBeenCalledWith('rm.one@innowise.com', '111');
    expect(mockCacheGoogleId).toHaveBeenCalledWith('rm.two@innowise.com', '222');
  });

  test('falls back to the bot lookup when the RM is already in the space (409)', async () => {
    const { state } = await start();
    mockCreateMember
      .mockRejectedValueOnce(Object.assign(new Error('ALREADY_EXISTS'), { response: { status: 409 } }))
      .mockRejectedValueOnce(Object.assign(new Error('forbidden'), { response: { status: 403 } }));

    const { results } = await oauth.completeAuthorization({ code: 'c', state });

    expect(results[0]).toEqual({ email: 'rm.one@innowise.com', status: 'already' });
    expect(mockResolveGoogleId).toHaveBeenCalledWith('spaces/AAQArUhsi5M', 'rm.one@innowise.com');
    expect(results[1]).toMatchObject({ email: 'rm.two@innowise.com', status: 'error', reason: expect.stringMatching(/not a member/) });
  });

  test('returns a generic error when the token exchange fails', async () => {
    const { state, ticket } = await start();
    mockGetToken.mockRejectedValueOnce(new Error('invalid_grant'));
    await expect(oauth.completeAuthorization({ code: 'c', state }))
      .resolves.toEqual({ ticket, error: 'Google authorization failed. Please try again.' });
  });
});
