import { createHash, timingSafeEqual } from 'node:crypto'

import type { FastifyRequest } from 'fastify'

import type { Config, TokenEntry } from './config.js'
import { forbidden, unauthorized } from './errors.js'

export interface Identity {
  user: string
  admin: boolean
}

const USER_RE = /^[A-Za-z0-9_.:-]{1,64}$/

function sameToken(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest()
  const right = createHash('sha256').update(b).digest()
  return timingSafeEqual(left, right)
}

function bearer(request: FastifyRequest, query: boolean): string | undefined {
  const header = request.headers.authorization
  if (header !== undefined) {
    if (!header.startsWith('Bearer ')) return undefined
    const token = header.slice(7).trim()
    if (token !== '') return token
  }
  if (!query) return undefined
  const value = (request.query as { token?: unknown } | undefined)?.token
  return typeof value === 'string' && value !== '' ? value : undefined
}

function find(entries: TokenEntry[], token: string): TokenEntry | undefined {
  return entries.find((candidate) => sameToken(candidate.token, token))
}

/** A user token acts as itself; only a service token may use X-On-Behalf-Of. */
export class Auth {
  readonly #config: Config

  constructor(config: Config) {
    this.#config = config
  }

  identify(request: FastifyRequest, allowQuery = false): Identity {
    const header = request.headers['x-on-behalf-of']
    if (header !== undefined && (typeof header !== 'string' || !USER_RE.test(header))) throw forbidden()
    const delegated = typeof header === 'string' ? header : undefined
    if (this.#config.authMode === 'none') return { user: delegated ?? 'owner', admin: true }
    const token = bearer(request, allowQuery)
    if (token === undefined) throw unauthorized()
    const service = find(this.#config.serviceTokens, token)
    if (service !== undefined) return { user: delegated ?? service.user, admin: true }
    const entry = find(this.#config.tokens, token)
    if (entry === undefined) throw unauthorized()
    if (delegated !== undefined && delegated !== entry.user) throw forbidden()
    return { user: entry.user, admin: false }
  }
}
