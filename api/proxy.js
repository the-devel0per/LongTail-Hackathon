export const config = {
  runtime: 'edge',
};

export default async function handler(request) {
  let backendUrl = (process.env.BACKEND_URL || '').trim().replace(/\/+$/, '');
  const proxyToken = (process.env.AFTERHOURS_PROXY_TOKEN || '').trim();

  if (!backendUrl || !proxyToken) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: 'Vercel proxy not configured (missing BACKEND_URL or AFTERHOURS_PROXY_TOKEN).',
      }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }

  if (!/^https?:\/\//i.test(backendUrl)) {
    backendUrl = `https://${backendUrl}`;
  }

  const incomingUrl = new URL(request.url);
  const rewrittenPath = incomingUrl.searchParams.get('__path');
  if (rewrittenPath !== null) {
    incomingUrl.searchParams.delete('__path');
  }
  const pathname = rewrittenPath !== null ? `/api/${rewrittenPath}` : incomingUrl.pathname;
  const search = incomingUrl.searchParams.toString();
  const targetUrl = `${backendUrl}${pathname}${search ? `?${search}` : ''}`;

  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'cache-control', 'last-event-id', 'origin']) {
    const val = request.headers.get(name);
    if (val) headers.set(name, val);
  }
  const clientIp =
    request.headers.get('x-real-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (clientIp) {
    headers.set('x-afterhours-client-ip', clientIp);
  }
  headers.set('authorization', `Bearer ${proxyToken}`);

  const init = {
    method: request.method,
    headers,
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const resHeaders = new Headers(upstream.headers);
    resHeaders.delete('content-encoding');
    resHeaders.delete('transfer-encoding');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Upstream fetch failed',
      }),
      { status: 502, headers: { 'content-type': 'application/json' } }
    );
  }
}
