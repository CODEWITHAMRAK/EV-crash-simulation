const MIMO_CHAT_URL = 'https://api.xiaomimimo.com/v1/chat/completions'

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function parseJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return JSON.parse(req.body || '{}')
    if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}')
    return req.body || {}
  }
  const raw = await readRawBody(req)
  return JSON.parse(raw || '{}')
}

export function resolveMimoConfig(env = process.env) {
  const apiKey = (env?.MIMO_API_KEY || process.env.MIMO_API_KEY || '').trim()
  const customBase = (env?.MIMO_BASE_URL || process.env.MIMO_BASE_URL || '').trim().replace(/\/$/, '')
  return {
    apiKey,
    targetUrl: customBase ? `${customBase}/chat/completions` : MIMO_CHAT_URL,
  }
}

export function handleMimoStatus(req, res, env = process.env) {
  if (req.method !== 'GET') {
    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: { message: 'Method not allowed.' } }))
    return
  }
  const { apiKey } = resolveMimoConfig(env)
  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ hasEnvKey: Boolean(apiKey) }))
}

export async function handleMimoChat(req, res, env = process.env) {
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: { message: 'Method not allowed.' } }))
    return
  }

  const { apiKey, targetUrl } = resolveMimoConfig(env)
  if (!apiKey) {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      error: {
        message: 'AI Audit service is not configured on the server (set MIMO_API_KEY in Vercel Environment Variables or local .env).',
      },
    }))
    return
  }

  try {
    const body = await parseJsonBody(req)
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    })

    res.statusCode = upstream.status
    const contentType = upstream.headers.get('content-type') || 'application/json'
    res.setHeader('Content-Type', contentType)

    if (body.stream && upstream.ok && upstream.body) {
      res.setHeader('Cache-Control', 'no-cache, no-transform')
      res.setHeader('Connection', 'keep-alive')
      res.setHeader('X-Accel-Buffering', 'no')
      res.flushHeaders?.()
      const reader = upstream.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) res.write(value)
      }
      res.end()
      return
    }

    const text = await upstream.text()
    res.end(text)
  } catch (err) {
    res.statusCode = 502
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({
      error: { message: err?.message || 'Failed to reach Xiaomi MiMo API endpoint.' },
    }))
  }
}
