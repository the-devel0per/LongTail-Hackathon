export const config = {
  runtime: 'edge',
};

export default async function handler(request) {
  const backendUrl = (process.env.BACKEND_URL || '').replace(/\/+$/, '');
  const proxyToken = process.env.AFTERHOURS_PROXY_TOKEN || '';

  if (!backendUrl || !proxyToken) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Vercel proxy not configured (missing BACKEND_URL or AFTERHOURS_PROXY_TOKEN).',
      }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${backendUrl}${incomingUrl.pathname}${incomingUrl.search}`;

  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('authorization');
  headers.set('authorization', `Bearer ${proxyToken}`);

  const init = {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
  };
  if (init.body) {
    init.duplex = 'half';
  }

  const upstream = await fetch(targetUrl, init);
  const resHeaders = new Headers(upstream.headers);
  resHeaders.delete('content-encoding');

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: resHeaders,
  });
}
