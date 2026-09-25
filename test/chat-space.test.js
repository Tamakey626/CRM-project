const { parseChatSpaceId, chatSpaceUrl } = require('../srv/utils/chat-space');

describe('parseChatSpaceId', () => {
  test.each([
    ['spaces/AAQArUhsi5M', 'spaces/AAQArUhsi5M'],
    ['  AAQArUhsi5M  ', 'spaces/AAQArUhsi5M'],
    ['https://chat.google.com/room/AAQArUhsi5M?cls=7', 'spaces/AAQArUhsi5M'],
    ['https://chat.google.com/app/chat/AAQArUhsi5M', 'spaces/AAQArUhsi5M'],
    ['https://chat.google.com/u/0/app/chat/AAQArUhsi5M?cls=11', 'spaces/AAQArUhsi5M'],
    ['https://mail.google.com/chat/u/0/#chat/space/AAQArUhsi5M', 'spaces/AAQArUhsi5M'],
    ['https://chat.googleapis.com/v1/spaces/AAQArUhsi5M/messages?key=k&token=t', 'spaces/AAQArUhsi5M']
  ])('%s -> %s', (input, expected) => {
    expect(parseChatSpaceId(input)).toBe(expected);
  });

  test.each([null, '', '   ', 'https://malicious-domain.com', 'not a space id'])('rejects %p', input => {
    expect(parseChatSpaceId(input)).toBeNull();
  });
});

describe('chatSpaceUrl', () => {
  test('builds a Google Chat link from a stored space id', () => {
    expect(chatSpaceUrl('spaces/AAQAry0rUkA')).toBe('https://chat.google.com/room/AAQAry0rUkA');
  });

  test('returns null when there is no valid space', () => {
    expect(chatSpaceUrl(null)).toBeNull();
    expect(chatSpaceUrl('https://malicious-domain.com')).toBeNull();
  });
});
