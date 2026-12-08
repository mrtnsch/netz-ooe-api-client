import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { AxiosInstance } from 'axios'
import { NetzOoeAuthenticationError, toSafeCause } from './errors'

export type KeycloakConfig = {
  keycloakUrl: string
  keycloakRealm: string
  keycloakClientId: string
}

export type TokenSet = {
  accessToken: string
  refreshToken: string
  /** Epoch milliseconds at which the access token expires. */
  expiresAt: number
}

type TokenResponse = {
  access_token: string
  refresh_token: string
  expires_in: number
}

const base64url = (buffer: Buffer) => buffer.toString('base64url')

/**
 * Headless version of the browser login the e-portal client uses: authorization code + PKCE,
 * with the credentials posted to Keycloak's login form. The client has direct access grants
 * (password grant) disabled, so there is no shortcut.
 */
export class KeycloakLogin {
  private readonly oidcBaseUrl: string

  constructor(
    private readonly http: AxiosInstance,
    private readonly config: KeycloakConfig,
    private readonly redirectUri: string,
  ) {
    const baseUrl = config.keycloakUrl.replace(/\/$/, '')
    this.oidcBaseUrl = `${baseUrl}/realms/${encodeURIComponent(config.keycloakRealm)}/protocol/openid-connect`
  }

  async login(username: string, password: string): Promise<TokenSet> {
    const codeVerifier = base64url(randomBytes(32))
    const codeChallenge = base64url(
      createHash('sha256').update(codeVerifier).digest(),
    )
    const state = randomUUID()

    const loginPage = await this.http
      .get<string>(`${this.oidcBaseUrl}/auth`, {
        params: {
          client_id: this.config.keycloakClientId,
          redirect_uri: this.redirectUri,
          response_type: 'code',
          response_mode: 'fragment',
          scope: 'openid',
          state,
          nonce: randomUUID(),
          code_challenge: codeChallenge,
          code_challenge_method: 'S256',
        },
        responseType: 'text',
      })
      .catch((error) => {
        throw new NetzOoeAuthenticationError(
          'Failed to load the Keycloak login page',
          {
            cause: toSafeCause(error),
          },
        )
      })

    const loginAction = extractLoginAction(loginPage.data)
    const loginResponse = await this.http
      .post<string>(
        loginAction,
        new URLSearchParams({ username, password, credentialId: '' }),
        {
          maxRedirects: 0,
          validateStatus: (status) => status >= 200 && status < 400,
          responseType: 'text',
        },
      )
      .catch((error) => {
        throw new NetzOoeAuthenticationError(
          'Failed to submit the Keycloak login form',
          {
            cause: toSafeCause(error),
          },
        )
      })

    const location = loginResponse.headers['location']
    if (loginResponse.status < 300 || typeof location !== 'string') {
      // Keycloak re-renders a page instead of redirecting: wrong credentials or a required action.
      const { pageId, message } = describeLoginPage(loginResponse.data)
      throw new NetzOoeAuthenticationError(
        pageId === 'login'
          ? `Authentication failed — check your credentials${message ? ` (${message})` : ''}`
          : `Keycloak login stopped at page "${pageId}"${message ? `: ${message}` : ''} — finish it once in a browser`,
      )
    }

    const callback = new URL(location)
    const params = new URLSearchParams(
      callback.hash.slice(1) || callback.search.slice(1),
    )
    if (params.has('error')) {
      throw new NetzOoeAuthenticationError(
        `Keycloak returned ${params.get('error')}: ${params.get('error_description') ?? 'no description'}`,
      )
    }
    const code = params.get('code')
    if (!code || params.get('state') !== state) {
      throw new NetzOoeAuthenticationError(
        'Keycloak redirect carried no authorization code or a mismatched state',
      )
    }

    return this.requestTokens(
      {
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.redirectUri,
        code_verifier: codeVerifier,
      },
      'Failed to exchange the authorization code for tokens',
    )
  }

  async refresh(refreshToken: string): Promise<TokenSet> {
    return this.requestTokens(
      { grant_type: 'refresh_token', refresh_token: refreshToken },
      'Failed to refresh the access token',
    )
  }

  private async requestTokens(
    grant: Record<string, string>,
    failureMessage: string,
  ): Promise<TokenSet> {
    const response = await this.http
      .post<TokenResponse>(
        `${this.oidcBaseUrl}/token`,
        new URLSearchParams({
          client_id: this.config.keycloakClientId,
          ...grant,
        }),
      )
      .catch((error) => {
        throw new NetzOoeAuthenticationError(failureMessage, {
          cause: toSafeCause(error),
        })
      })
    const { access_token, refresh_token, expires_in } = response.data
    return {
      accessToken: access_token,
      refreshToken: refresh_token,
      expiresAt: Date.now() + expires_in * 1000,
    }
  }
}

/** The custom theme renders the form client-side, so the action lives in the embedded kcContext JSON. */
export function extractLoginAction(html: string): string {
  const fromContext = html.match(/"loginAction"\s*:\s*("(?:[^"\\]|\\.)*")/)
  if (fromContext) return JSON.parse(fromContext[1])
  const fromForm = html.match(/<form[^>]*\baction="([^"]+)"/i)
  if (fromForm) return fromForm[1].replace(/&amp;/g, '&')
  throw new NetzOoeAuthenticationError(
    'Could not find the login form on the Keycloak login page',
  )
}

export function describeLoginPage(html: string): {
  pageId: string
  message?: string
} {
  const pageId = html.match(/"pageId"\s*:\s*"([^"]+)"/)?.[1] ?? 'unknown'
  const summary = html.match(
    /"message"\s*:\s*\{[^}]*?"summary"\s*:\s*("(?:[^"\\]|\\.)*")/,
  )?.[1]
  return { pageId, message: summary ? JSON.parse(summary) : undefined }
}
