export const issueApi = 'https://api.github.com/repos/Wenshuishi0528/StarOrbit/issues';
export async function receive(request, allowed, rateLimit, save) {
  const origin = request.headers.get('Origin');
  const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' };
  if (!allowed(origin)) return new Response(null, { status: 403 });
  headers['Access-Control-Allow-Origin'] = origin;
  const reply = (status, data) => Response.json(data, { status, headers });
  if (new URL(request.url).pathname !== '/messages') return reply(404, {});
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, POST',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  if (request.method === 'GET') return reply(200, { ready: true });
  if (request.method !== 'POST') return reply(405, {});
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
    return reply(415, {});
  if (!request.body || Number(request.headers.get('Content-Length')) > 8192) return reply(413, {});
  const reader = request.body.getReader(),
    bytes = new Uint8Array(8192);
  let size = 0,
    data;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return reply(413, {});
      }
      bytes.set(value, size);
      size += value.length;
    }
    data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
  } catch {
    return reply(400, {});
  }
  const nickname = typeof data?.nickname === 'string' && data.nickname.trim();
  const message = typeof data?.message === 'string' && data.message.trim();
  if (
    !nickname ||
    nickname.length > 32 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(nickname) ||
    !message ||
    message.length > 600
  )
    return reply(400, {});
  try {
    if (!(await rateLimit())) return reply(429, {});
    // Indented plain text keeps guest input out of Markdown links, images and mentions.
    const body = [nickname, '', ...message.split(/\r\n?|\n/)]
      .map((line) => '    ' + line)
      .join('\n');
    const number = await save({
      title: '访客留言 · ' + nickname.replaceAll('@', '＠'),
      body,
      labels: ['starorbit-guestbook'],
    });
    if (!Number.isSafeInteger(number)) throw Error('Missing GitHub receipt');
    return reply(201, { number });
  } catch {
    return reply(503, {});
  }
}

export default {
  fetch(request, env) {
    if (!env.GITHUB_ISSUES_TOKEN) return new Response(null, { status: 503 });
    return receive(
      request,
      (origin) =>
        [
          'https://wenshuishi0528.github.io',
          'http://127.0.0.1:8771',
          'http://localhost:8771',
          'null',
        ].includes(origin),
      async () =>
        (await env.POST_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'guest' }))
          .success && (await env.TOTAL_LIMIT.limit({ key: 'guestbook' })).success,
      async (issue) => {
        const res = await fetch(issueApi, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + env.GITHUB_ISSUES_TOKEN,
            'User-Agent': 'StarOrbit-Guestbook',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(issue),
          redirect: 'error',
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) throw Error('GitHub unavailable');
        return (await res.json()).number;
      }
    );
  },
};
