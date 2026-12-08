export type ErrorType = 'invalid_request_error' | 'insufficient_quota' | 'server_error' | 'not_found_error'

/**
 * One error shape for every route. `openai()` picks the JSON body: /v1 keeps
 * the OpenAI error envelope, /api uses the small one the workbench reads.
 */
export class AppError extends Error {
  readonly status: number
  readonly code: string
  readonly type: ErrorType

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
    this.type = status === 429 ? 'insufficient_quota' : status >= 400 && status < 500 ? (status === 404 ? 'not_found_error' : 'invalid_request_error') : 'server_error'
  }

  openai(): { error: { message: string; type: ErrorType; code: string } } {
    return { error: { message: this.message, type: this.type, code: this.code } }
  }
}

export const badRequest = (message: string): AppError => new AppError(422, 'invalid_params', message)
export const unauthorized = (): AppError => new AppError(401, 'unauthorized', '缺少或错误的访问令牌')
export const notFound = (what = '内容'): AppError => new AppError(404, 'not_found', `找不到这个${what}`)
export const forbidden = (): AppError => new AppError(403, 'forbidden', '这个内容不属于你')

export function errorBody(error: AppError, isOpenAI: boolean): unknown {
  return isOpenAI ? error.openai() : { error: { code: error.code, message: error.message } }
}
