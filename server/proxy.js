// server/proxy.js — Planrova Multimodal Vision OCR Proxy Server
// Lightweight, zero-dependency Node.js proxy.
// Protects the Groq API key: clients never see or store the credential.

import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── 1. Load .env file manually (zero external dependencies) ──────────────
function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const [key, ...rest] = trimmed.split('=');
    if (key && rest.length > 0) {
      const envKey = key.trim();
      if (!(envKey in process.env)) {
        const rawVal = rest.join('=').trim();
        process.env[envKey] = rawVal.replace(/^(['"])(.*)\1$/, '$2');
      }
    }
  }
}
loadEnv();

const PORT = parseInt(process.env.PORT, 10) || 3001;
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'planory-b8838';
const USER_RATE_LIMIT_DAILY_MAX = 30; // Max 30 AI requests per day per authenticated user
const MAX_PROMPT_LENGTH = 5000;
const MAX_CONTEXT_LENGTH = 8000;
const MAX_BODY_SIZE = 15 * 1024 * 1024; // 15MB max for base64 timetable/whiteboard photos
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 20; // 20 scans per minute per client IP

// User-scoped sliding-window daily quota: Map<userId, Array<timestamp>>
const userQuotaMap = new Map();

// In-memory cache for Google public x509 certificates
let googlePublicKeysCache = null;
let googlePublicKeysExpiresAt = 0;
let testPublicKeys = null;
let testGroqKey = null;

export function setTestPublicKeys(keys) {
  testPublicKeys = keys;
}

export function setTestGroqKey(key) {
  testGroqKey = key;
}

export function getGroqKey() {
  if (testGroqKey !== null) return testGroqKey;
  return process.env.GROQ_API_KEY || GROQ_KEY;
}

export function clearGooglePublicKeysCache() {
  googlePublicKeysCache = null;
  googlePublicKeysExpiresAt = 0;
  testPublicKeys = null;
  testGroqKey = null;
}

/**
 * Fetches Google's public certificates for Firebase Auth token verification.
 * Respects Cache-Control max-age for caching.
 */
export async function getGooglePublicKeys(forceRefresh = false) {
  if (testPublicKeys) {
    return testPublicKeys;
  }

  const now = Date.now();
  if (!forceRefresh && googlePublicKeysCache && now < googlePublicKeysExpiresAt) {
    return googlePublicKeysCache;
  }

  return new Promise((resolve) => {
    const certUrl = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
    const req = https.get(certUrl, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          console.warn(`[Auth] Google public keys returned HTTP ${res.statusCode}`);
          return resolve(googlePublicKeysCache || {});
        }
        try {
          const keys = JSON.parse(data);
          if (!keys || typeof keys !== 'object' || Array.isArray(keys) || Object.keys(keys).length === 0) {
            return resolve(googlePublicKeysCache || {});
          }
          const cacheControl = res.headers['cache-control'] || '';
          const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
          const maxAgeSec = maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 21600; // default 6h
          googlePublicKeysCache = keys;
          googlePublicKeysExpiresAt = now + (maxAgeSec * 1000);
          resolve(keys);
        } catch (e) {
          console.warn('[Auth] Failed to parse Google public keys:', e.message);
          resolve(googlePublicKeysCache || {});
        }
      });
    });

    req.on('error', (err) => {
      console.warn('[Auth] Error fetching Google public keys:', err.message);
      resolve(googlePublicKeysCache || {});
    });

    req.setTimeout(5000, () => {
      req.destroy();
      resolve(googlePublicKeysCache || {});
    });
  });
}

/**
 * Cryptographically verifies Firebase Authentication ID token.
 * Validates RSA256 signature against Google's public certificates.
 * Derives trusted user identity strictly from verified token claims.
 */
export async function verifyFirebaseToken(authHeader, options = {}) {
  if (!authHeader || typeof authHeader !== 'string') {
    return { valid: false, error: 'Missing Authorization header' };
  }

  const parts = authHeader.trim().split(' ');
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
    return { valid: false, error: 'Malformed Authorization header. Expected: Bearer <token>' };
  }

  const token = parts[1].trim();
  if (!token) {
    return { valid: false, error: 'Empty bearer token' };
  }

  // 1. Strict test token isolation: ONLY permitted when NODE_ENV === 'test'
  if (token.startsWith('test_token_')) {
    const isTestEnv = process.env.NODE_ENV === 'test' || options.allowTestTokens === true;
    if (!isTestEnv) {
      return { valid: false, error: 'Test tokens are strictly disabled in production' };
    }
    const uid = token.replace('test_token_', '').trim();
    if (!uid) return { valid: false, error: 'Invalid test token identifier' };
    return { valid: true, userId: uid, authTime: Math.floor(Date.now() / 1000) };
  }

  // 2. Decode standard Firebase JWT
  const segments = token.split('.');
  if (segments.length !== 3) {
    return { valid: false, error: 'Invalid JWT structure' };
  }

  let header, payload;
  try {
    const headerStr = Buffer.from(segments[0], 'base64url').toString('utf8');
    header = JSON.parse(headerStr);
  } catch (err) {
    return { valid: false, error: `Invalid JWT header: ${err.message}` };
  }

  try {
    const payloadStr = Buffer.from(segments[1], 'base64url').toString('utf8');
    payload = JSON.parse(payloadStr);
  } catch (err) {
    return { valid: false, error: `Token parsing failed: ${err.message}` };
  }

  // 3. Cryptographic Algorithm and Key ID Checks
  if (header.alg !== 'RS256') {
    return { valid: false, error: `Invalid token algorithm: expected RS256, got ${header.alg}` };
  }

  if (!header.kid || typeof header.kid !== 'string') {
    return { valid: false, error: 'Missing key ID (kid) in token header' };
  }

  // 4. Verify Claims (Audience, Issuer, Expiry, Subject)
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    return { valid: false, error: `Token audience mismatch: expected ${FIREBASE_PROJECT_ID}, got ${payload.aud}` };
  }

  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.iss !== expectedIssuer) {
    return { valid: false, error: `Token issuer mismatch: expected ${expectedIssuer}` };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number') {
    return { valid: false, error: 'Token missing valid expiration claim (exp)' };
  }
  if (payload.exp < nowSec) {
    return { valid: false, error: 'Token has expired' };
  }
  if (typeof payload.iat === 'number' && payload.iat > nowSec + 300) {
    return { valid: false, error: 'Token issued in the future (iat)' };
  }
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) {
    return { valid: false, error: 'Token auth_time is in the future' };
  }

  const userId = payload.user_id || payload.sub;
  if (!userId || typeof userId !== 'string') {
    return { valid: false, error: 'Token missing user identity claim (sub/user_id)' };
  }

  // 5. Cryptographic Signature Verification
  let certMap = options.publicKeys || (testPublicKeys || await getGooglePublicKeys());
  let cert = certMap ? certMap[header.kid] : null;

  // Key rotation recovery: if kid is not in cached certs, force refresh once from Google
  if (!cert && !options.publicKeys && !testPublicKeys) {
    certMap = await getGooglePublicKeys(true);
    cert = certMap ? certMap[header.kid] : null;
  }

  if (!cert) {
    return { valid: false, error: `Public certificate not found for kid: ${header.kid}` };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${segments[0]}.${segments[1]}`);
    const isSignatureValid = verifier.verify(cert, segments[2], 'base64url');

    if (!isSignatureValid) {
      return { valid: false, error: 'Invalid token signature' };
    }
  } catch (sigErr) {
    return { valid: false, error: `Signature verification error: ${sigErr.message}` };
  }

  return {
    valid: true,
    userId,
    email: payload.email,
    authTime: payload.auth_time
  };
}

/**
 * Enforces server-side per-user daily rate limiting.
 */
export function checkUserRateLimit(userId) {
  if (!userId) return { allowed: false, remaining: 0, limit: USER_RATE_LIMIT_DAILY_MAX };

  const now = Date.now();
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;

  let history = userQuotaMap.get(userId);
  if (!history) {
    history = [];
    userQuotaMap.set(userId, history);
  }

  // Purge timestamps older than 24h
  const validTimestamps = history.filter(ts => now - ts < ONE_DAY_MS);
  const remaining = Math.max(0, USER_RATE_LIMIT_DAILY_MAX - validTimestamps.length);
  const isAllowed = validTimestamps.length < USER_RATE_LIMIT_DAILY_MAX;

  if (isAllowed) {
    validTimestamps.push(now);
    userQuotaMap.set(userId, validTimestamps);
  }

  return {
    allowed: isAllowed,
    limit: USER_RATE_LIMIT_DAILY_MAX,
    remaining: isAllowed ? Math.max(0, USER_RATE_LIMIT_DAILY_MAX - validTimestamps.length) : 0,
    resetTime: Math.ceil((now + ONE_DAY_MS) / 1000)
  };
}

/**
 * Validates request payload length and structure.
 */
export function validateAIRequestPayload({ prompt, context } = {}) {
  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return { valid: false, error: 'Prompt is required and must be a non-empty string', statusCode: 400 };
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    return { valid: false, error: `Prompt length exceeds maximum limit (${MAX_PROMPT_LENGTH} characters)`, statusCode: 413 };
  }

  if (context !== undefined && context !== null) {
    if (typeof context !== 'string') {
      return { valid: false, error: 'Context must be a string', statusCode: 400 };
    }
    if (context.length > MAX_CONTEXT_LENGTH) {
      return { valid: false, error: `Context length exceeds maximum limit (${MAX_CONTEXT_LENGTH} characters)`, statusCode: 413 };
    }
  }

  return { valid: true };
}

if (!GROQ_KEY || GROQ_KEY === 'your_groq_api_key_here') {
  console.warn('\n⚠️  WARNING: GROQ_API_KEY is not configured in server/.env');
  console.warn('   OCR vision requests will return HTTP 503 until key is set.\n');
} else {
  console.log('✅ Groq API Key loaded securely on server.');
}

// ── 2. In-Memory Sliding-Window Rate Limiter ─────────────────────────────
const rateLimitMap = new Map();

export function checkRateLimit(ip) {
  const now = Date.now();
  let clientHistory = rateLimitMap.get(ip);

  if (!clientHistory) {
    clientHistory = [];
    rateLimitMap.set(ip, clientHistory);
  }

  // Purge entries older than the window (only record timestamp when request is allowed)
  const validTimestamps = clientHistory.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
  const isAllowed = validTimestamps.length < RATE_LIMIT_MAX_REQUESTS;
  if (isAllowed) {
    validTimestamps.push(now);
  }
  rateLimitMap.set(ip, validTimestamps);

  const remaining = Math.max(0, RATE_LIMIT_MAX_REQUESTS - validTimestamps.length);

  return {
    allowed: isAllowed,
    limit: RATE_LIMIT_MAX_REQUESTS,
    remaining: remaining,
    resetTime: Math.ceil((now + RATE_LIMIT_WINDOW_MS) / 1000)
  };
}

// Periodic cleanup of rateLimitMap & userQuotaMap to prevent memory leaks
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [ip, timestamps] of rateLimitMap.entries()) {
    const valid = timestamps.filter(ts => now - ts < RATE_LIMIT_WINDOW_MS);
    if (valid.length === 0) {
      rateLimitMap.delete(ip);
    } else {
      rateLimitMap.set(ip, valid);
    }
  }
  if (typeof userQuotaMap !== 'undefined' && userQuotaMap instanceof Map) {
    const todayKey = new Date().toISOString().slice(0, 10);
    for (const [uid, entry] of userQuotaMap.entries()) {
      if (entry?.dateKey && entry.dateKey !== todayKey) {
        userQuotaMap.delete(uid);
      }
    }
  }
}, 5 * 60 * 1000);
if (cleanupInterval.unref) cleanupInterval.unref();

// Safe UTF-8 bounded body reader (prevents OOM, multi-byte corruption & double-header crashes)
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.destroy();
        const err = new Error('Payload too large');
        err.statusCode = 413;
        return reject(err);
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

// ── 3. Helper Functions ──────────────────────────────────────────────────
function parseJSON(str) {
  try { return JSON.parse(str); } catch { return null; }
}

function sendJSON(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Length': Buffer.byteLength(body),
    ...headers
  });
  res.end(body);
}

function groqRequest(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const options = {
      hostname: 'api.groq.com',
      path: '/openai/v1/chat/completions',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${getGroqKey()}`,
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (groqRes) => {
      let data = '';
      groqRes.on('data', (chunk) => { data += chunk; });
      groqRes.on('end', () => resolve({ status: groqRes.statusCode, body: data }));
    });

    req.on('error', reject);
    req.setTimeout(60000, () => {
      req.destroy();
      reject(new Error('Upstream request timed out after 60s'));
    });
    req.write(body);
    req.end();
  });
}

// ── 4. HTTP Request Handler ──────────────────────────────────────────────
export const server = http.createServer(async (req, res) => {
  // CORS Preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': process.env.ALLOWED_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    });
    res.end();
    return;
  }

  const clientIP = process.env.TRUST_PROXY === 'true'
    ? (req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown')
    : (req.socket.remoteAddress || 'unknown');

  // 1. Health Check
  if (req.method === 'GET' && (req.url === '/api/health' || req.url === '/api/ai/chat/health')) {
    return sendJSON(res, 200, {
      status: 'ok',
      service: 'Planrova OCR & AI Proxy',
      keyConfigured: Boolean(getGroqKey() && getGroqKey() !== 'your_groq_api_key_here'),
      timestamp: Date.now()
    });
  }

  // 1.1 AI Assistance Chat Endpoint
  if (req.method === 'POST' && req.url === '/api/ai/chat') {
    const rateLimit = checkRateLimit(clientIP);
    const rateLimitHeaders = {
      'X-RateLimit-Limit': String(rateLimit.limit),
      'X-RateLimit-Remaining': String(rateLimit.remaining),
      'X-RateLimit-Reset': String(rateLimit.resetTime)
    };

    if (!rateLimit.allowed) {
      return sendJSON(res, 429, { 
        error: 'Too many requests from this IP address. Please wait a moment.' 
      }, rateLimitHeaders);
    }

    // 1. Verify Authentication Token
    const authHeader = req.headers['authorization'];
    const authResult = await verifyFirebaseToken(authHeader);
    if (!authResult.valid) {
      return sendJSON(res, 401, {
        error: `Unauthorized: ${authResult.error}`
      }, rateLimitHeaders);
    }

    // Identity is strictly derived from verified token (never from client body)
    const verifiedUserId = authResult.userId;

    let rawBody;
    try {
      rawBody = await readBody(req, 64 * 1024);
    } catch (err) {
      const code = err?.statusCode === 413 ? 413 : 400;
      return sendJSON(res, code, { error: code === 413 ? 'AI request body exceeds 64KB limit' : 'Failed reading request body' }, rateLimitHeaders);
    }

    const parsed = parseJSON(rawBody);
    if (!parsed) {
      return sendJSON(res, 400, { error: 'Invalid JSON request body' }, rateLimitHeaders);
    }

    // 2. Payload and Length Validation (before charging user quota)
    const payloadCheck = validateAIRequestPayload({ prompt: parsed.prompt, context: parsed.context });
    if (!payloadCheck.valid) {
      return sendJSON(res, payloadCheck.statusCode || 400, { error: payloadCheck.error }, rateLimitHeaders);
    }

    // 3. Server-Side User Quota Check
    const userLimit = checkUserRateLimit(verifiedUserId);
    const userLimitHeaders = {
      ...rateLimitHeaders,
      'X-UserRateLimit-Limit': String(userLimit.limit),
      'X-UserRateLimit-Remaining': String(userLimit.remaining)
    };

    if (!userLimit.allowed) {
      return sendJSON(res, 429, {
        error: `Daily AI usage limit reached for user (${userLimit.limit} requests/day). Limit resets tomorrow.`
      }, userLimitHeaders);
    }

    if (!getGroqKey() || getGroqKey() === 'your_groq_api_key_here') {
      return sendJSON(res, 503, { 
        error: 'Groq API key not configured on server. Set GROQ_API_KEY in server/.env.' 
      }, userLimitHeaders);
    }

    try {
      const groqRes = await groqRequest({
        model: 'llama-3.1-8b-instant',
        messages: [
          {
            role: 'system',
            content: `You are Planrova AI, a privacy-first assistant for the Planrova Personal Life OS.
Respond helpfully, clearly, and concisely. Use ONLY the user's provided context when answering factual questions.
Never give speculative medical, psychological, or financial investment advice.
If the user asks to create or schedule a task, suggest it clearly.`
          },
          ...(parsed.context ? [{ role: 'user', content: `[Authorized Context]:\n${parsed.context}` }] : []),
          { role: 'user', content: parsed.prompt }
        ],
        temperature: 0.3,
        max_tokens: 800
      });

      const data = parseJSON(groqRes.body);
      if (groqRes.status < 200 || groqRes.status >= 300) {
        return sendJSON(res, groqRes.status >= 500 ? 502 : groqRes.status, {
          error: data?.error?.message || 'AI upstream error'
        }, userLimitHeaders);
      }

      const reply = data?.choices?.[0]?.message?.content || 'Unable to generate response.';

      return sendJSON(res, 200, {
        text: reply,
        suggestedProposals: []
      }, userLimitHeaders);
    } catch (err) {
      return sendJSON(res, 502, { error: `AI upstream error: ${err.message}` }, userLimitHeaders);
    }
  }

  // 2. OCR Vision Proxy Endpoint
  if (req.method === 'POST' && req.url === '/api/ocr') {
    // 1. IP rate limiting (20 scans per minute per client IP)
    const rateLimit = checkRateLimit(clientIP);
    const rateLimitHeaders = {
      'X-RateLimit-Limit': String(rateLimit.limit),
      'X-RateLimit-Remaining': String(rateLimit.remaining),
      'X-RateLimit-Reset': String(rateLimit.resetTime)
    };

    if (!rateLimit.allowed) {
      return sendJSON(res, 429, { 
        error: 'Too many requests from this IP address. Please wait a moment before trying another OCR scan.' 
      }, rateLimitHeaders);
    }

    // 2. Cryptographic Firebase ID Token Verification
    const authHeader = req.headers['authorization'];
    const authResult = await verifyFirebaseToken(authHeader);
    if (!authResult.valid) {
      return sendJSON(res, 401, {
        error: `Unauthorized: ${authResult.error}`
      }, rateLimitHeaders);
    }

    // Identity is strictly derived from verified token (never from client body)
    const verifiedUserId = authResult.userId;

    let rawBody;
    try {
      rawBody = await readBody(req, MAX_BODY_SIZE);
    } catch (err) {
      if (res.writableEnded || res.headersSent) return;
      const code = err?.statusCode === 413 ? 413 : 400;
      return sendJSON(res, code, { error: code === 413 ? 'Payload size exceeds 15MB limit' : 'Failed reading request body' }, rateLimitHeaders);
    }

    if (res.writableEnded || res.headersSent) return;

    const parsed = parseJSON(rawBody);
    if (!parsed || !parsed.payload || typeof parsed.payload !== 'object') {
      return sendJSON(res, 400, { error: 'Invalid or missing "payload" in request body' }, rateLimitHeaders);
    }

    // Payload validation & strict allowlisting (before charging user quota)
    if (!Array.isArray(parsed.payload.messages) || parsed.payload.messages.length === 0) {
      return sendJSON(res, 400, { error: 'Payload must contain a non-empty "messages" array' }, rateLimitHeaders);
    }

    // 3. Server-Side User Quota Check (Per-User Protection)
    const userLimit = checkUserRateLimit(verifiedUserId);
    const userLimitHeaders = {
      ...rateLimitHeaders,
      'X-UserRateLimit-Limit': String(userLimit.limit),
      'X-UserRateLimit-Remaining': String(userLimit.remaining)
    };

    if (!userLimit.allowed) {
      return sendJSON(res, 429, {
        error: `Daily OCR scan limit reached for user (${userLimit.limit} scans/day). Limit resets tomorrow.`
      }, userLimitHeaders);
    }

    if (!getGroqKey() || getGroqKey() === 'your_groq_api_key_here') {
      return sendJSON(res, 503, { 
        error: 'Groq API key not configured on server. Set GROQ_API_KEY in environment variables.' 
      }, userLimitHeaders);
    }

    const ALLOWED_OCR_MODELS = new Set([
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'meta-llama/llama-4-maverick-17b-128e-instruct',
      'llama-3.2-11b-vision-preview',
      'llama-3.2-90b-vision-preview'
    ]);
    const requestedModel = typeof parsed.payload.model === 'string' && ALLOWED_OCR_MODELS.has(parsed.payload.model)
      ? parsed.payload.model
      : 'meta-llama/llama-4-scout-17b-16e-instruct';
    const rawMaxTokens = Number(parsed.payload.max_tokens);
    const safeMaxTokens = Number.isFinite(rawMaxTokens) && rawMaxTokens > 0
      ? Math.min(Math.floor(rawMaxTokens), 4096)
      : 1200;
    const rawTemp = Number(parsed.payload.temperature);
    const safeTemp = Number.isFinite(rawTemp) ? Math.max(0, Math.min(rawTemp, 1)) : 0.1;

    const safePayload = {
      model: requestedModel,
      messages: parsed.payload.messages.slice(0, 6),
      temperature: safeTemp,
      max_tokens: safeMaxTokens,
      stream: false,
      n: 1
    };

    try {
      console.log(`[OCR Proxy] Processing ${parsed.type || 'scan'} request for user ${verifiedUserId} (IP: ${clientIP})...`);
      const result = await groqRequest(safePayload);
      const parsedResult = parseJSON(result.body);
      console.log(`[OCR Proxy] Upstream status: ${result.status} for user ${verifiedUserId}`);
      sendJSON(res, result.status, parsedResult || { raw: result.body }, userLimitHeaders);
    } catch (err) {
      console.error('[OCR Proxy] Upstream request failed:', err.message);
      sendJSON(res, 502, { error: 'Upstream OCR service failure: ' + err.message }, userLimitHeaders);
    }

    return;
  }

  // 404 Fallback
  sendJSON(res, 404, { error: 'Endpoint not found' });
});

// Start listener only when run directly (enables unit testing of server handler)
if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  server.listen(PORT, () => {
    console.log(`\n🚀 [Planrova OCR Proxy] Running on http://localhost:${PORT}`);
    console.log(`   Health: http://localhost:${PORT}/api/health`);
    console.log(`   OCR:    POST http://localhost:${PORT}/api/ocr\n`);
  });

  server.on('error', (err) => {
    console.error('[OCR Proxy] Server error:', err.message);
    if (err.code === 'EADDRINUSE') {
      console.error(`[OCR Proxy] Port ${PORT} already in use.`);
    }
  });
}
