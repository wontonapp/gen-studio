import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

import { loadConfig } from '../src/config.js'

const KEYS = ['HOST', 'AUTH_MODE', 'AUTH_TOKENS', 'SERVICE_TOKENS', 'SIGN_SECRET', 'DISPATCH_TOKEN', 'WEBHOOK_SECRET', 'WEBHOOK_URL'] as const

function env(values: Partial<Record<(typeof KEYS)[number], string>>): void {
  for (const key of KEYS) delete process.env[key]
  for (const [key, value] of Object.entries(values)) process.env[key] = value
}

test('鉴权默认开启，未给令牌起不来', () => {
  env({ SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.throws(() => loadConfig(), /AUTH_TOKENS/)
  env({ AUTH_TOKENS: 'alice-token-123456', SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456' })
  const config = loadConfig()
  assert.equal(config.authMode, 'token')
  assert.equal(config.host, '0.0.0.0')
})

test('显式 none 只许监听回环', () => {
  env({ AUTH_MODE: 'none', HOST: '0.0.0.0', SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.throws(() => loadConfig(), /回环/)
  process.env.HOST = '127.0.0.1'
  assert.equal(loadConfig().authMode, 'none')
})

test('占位密钥和过短密钥都拒绝', () => {
  env({ AUTH_TOKENS: 'change-me-please', SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.throws(() => loadConfig(), /占位/)
  env({ AUTH_TOKENS: 'alice-token-123456', SIGN_SECRET: 'change-me-please', DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.throws(() => loadConfig(), /占位/)
  env({ AUTH_TOKENS: 'alice-token-123456', SIGN_SECRET: 'short', DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.throws(() => loadConfig(), /SIGN_SECRET/)
  env({ AUTH_TOKENS: 'alice-token-123456', SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456' })
  assert.equal(loadConfig().dispatchToken, 'dispatch-token-123456')
  process.env.DISPATCH_TOKEN = 'short'
  assert.throws(() => loadConfig(), /DISPATCH_TOKEN/)
})

test('服务令牌单独解析，不能和用户令牌混用', () => {
  env({
    AUTH_TOKENS: 'alice:alice-token-123456,bob:bob-token-1234567',
    SERVICE_TOKENS: 'gen:service-token-123456',
    SIGN_SECRET: 'a'.repeat(32),
    DISPATCH_TOKEN: 'dispatch-token-123456'
  })
  const config = loadConfig()
  assert.deepEqual(config.tokens.map((entry) => entry.user), ['alice', 'bob'])
  assert.deepEqual(config.serviceTokens, [{ token: 'service-token-123456', user: 'gen' }])
})

test('照抄 .env.example 不改会拒绝启动', async () => {
  env({})
  const raw = await readFile(new URL('../../../.env.example', import.meta.url), 'utf8')
  for (const line of raw.split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const split = line.indexOf('=')
    if (split > 0) process.env[line.slice(0, split)] = line.slice(split + 1)
  }
  assert.equal(process.env.SERVICE_TOKENS, undefined)
  assert.throws(() => loadConfig(), /占位/)
})

test('WEBHOOK_SECRET 过短或占位都拒绝', () => {
  env({ AUTH_TOKENS: 'alice-token-123456', SIGN_SECRET: 'a'.repeat(32), DISPATCH_TOKEN: 'dispatch-token-123456', WEBHOOK_URL: 'https://example.com/hook' })
  process.env.WEBHOOK_SECRET = 'short'
  assert.throws(() => loadConfig(), /WEBHOOK_SECRET/)
  process.env.WEBHOOK_SECRET = 'change-me-webhook'
  assert.throws(() => loadConfig(), /占位/)
  process.env.WEBHOOK_SECRET = 'webhook-secret-123456'
  assert.equal(loadConfig().webhookSecret, 'webhook-secret-123456')
})
