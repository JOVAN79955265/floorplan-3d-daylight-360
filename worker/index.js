const ALLOWED_ORIGINS = new Set([
  'https://jovan79955265.github.io',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
]);

const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview',
  'gemini-flash-latest',
]);

function corsHeaders(origin) {
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://jovan79955265.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return new Response(
        JSON.stringify({ ok: true, service: 'floorplan-gemini-proxy', hasKey: Boolean(env.GEMINI_API_KEY) }),
        { status: 200, headers: { ...headers, 'Content-Type': 'application/json' } }
      );
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: { message: 'Method not allowed' } }), {
        status: 405,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return new Response(JSON.stringify({ error: { message: 'Origin not allowed' } }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    if (!env.GEMINI_API_KEY) {
      return new Response(JSON.stringify({ error: { message: 'Worker 尚未設定 GEMINI_API_KEY secret' } }), {
        status: 500,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const contentLen = Number(request.headers.get('Content-Length') || 0);
    if (contentLen > 4 * 1024 * 1024) {
      return new Response(JSON.stringify({ error: { message: '圖片檔案過大（上限 4MB）' } }), {
        status: 413,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return new Response(JSON.stringify({ error: { message: 'Invalid JSON body' } }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const model = ALLOWED_MODELS.has(body.model) ? body.model : 'gemini-3.5-flash';
    const payload = body.payload;
    if (!payload || !Array.isArray(payload.contents)) {
      return new Response(JSON.stringify({ error: { message: 'Missing Gemini payload' } }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const fallbackChain = model === 'gemini-3.5-flash'
      ? ['gemini-3.5-flash', 'gemini-3.5-flash-lite']
      : [model];

    let upstreamRes = null;
    let text = '';
    for (let i = 0; i < fallbackChain.length; i++) {
      const targetModel = fallbackChain[i];
      const upstreamUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;
      upstreamRes = await fetch(upstreamUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      text = await upstreamRes.text();
      if (upstreamRes.ok || (upstreamRes.status !== 503 && upstreamRes.status !== 429)) {
        break;
      }
    }

    return new Response(text, {
      status: upstreamRes.status,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  },
};
