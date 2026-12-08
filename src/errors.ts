/** Own type instead of ErrorOptions, which needs lib es2022 in consumers' tsconfig. */
export type NetzOoeErrorOptions = { cause?: unknown }

export class NetzOoeApiError extends Error {
  readonly code: string
  // Error.cause is only typed from lib es2022; `declare` so it doesn't clobber what super() sets.
  declare readonly cause?: unknown

  constructor(code: string, message: string, options?: NetzOoeErrorOptions) {
    super(message, options)
    this.name = 'NetzOoeApiError'
    this.code = code
  }
}

export class NetzOoeAuthenticationError extends NetzOoeApiError {
  constructor(message: string, options?: NetzOoeErrorOptions) {
    super('AUTH_FAILED', message, options)
    this.name = 'NetzOoeAuthenticationError'
  }
}

export class NetzOoeSessionError extends NetzOoeApiError {
  constructor(message: string, options?: NetzOoeErrorOptions) {
    super('SESSION_TOKEN_NOT_FOUND', message, options)
    this.name = 'NetzOoeSessionError'
  }
}

export class NetzOoeRequestError extends NetzOoeApiError {
  constructor(message: string, options?: NetzOoeErrorOptions) {
    super('REQUEST_FAILED', message, options)
    this.name = 'NetzOoeRequestError'
  }
}

/** HTTP failure reduced to method, URL and status, for use as an error cause. */
export class NetzOoeHttpError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'NetzOoeHttpError'
    this.status = status
  }
}

/**
 * Raw AxiosErrors carry the request config: body (the password, auth codes, refresh tokens),
 * headers (the bearer token) and cookie jar. Never hand them to callers, who tend to log them.
 */
export function toSafeCause(error: unknown): Error {
  if (isAxiosLikeError(error)) {
    const method = error.config?.method?.toUpperCase() ?? 'REQUEST'
    let url = error.config?.url ?? 'unknown URL'
    try {
      const parsed = new URL(url, error.config?.baseURL)
      url = parsed.origin + parsed.pathname // query strings carry session codes
    } catch {}
    const status = error.response?.status
    return new NetzOoeHttpError(
      `${method} ${url} failed: ${status ?? error.code ?? error.message}`,
      status,
    )
  }
  return error instanceof Error
    ? new Error(error.message)
    : new Error(String(error))
}

type AxiosLikeError = {
  isAxiosError: true
  message: string
  code?: string
  config?: { method?: string; url?: string; baseURL?: string }
  response?: { status?: number }
}

function isAxiosLikeError(error: unknown): error is AxiosLikeError {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as AxiosLikeError).isAxiosError === true
  )
}
