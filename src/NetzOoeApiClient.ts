import { CookieJar } from 'tough-cookie'
import { wrapper } from 'axios-cookiejar-support'
import axios, {
  AxiosInstance,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios'
import {
  Address,
  BusinessPartnerOverview,
  ContractAccount,
  Credentials,
  MeterData,
  MeterdataRequest,
  PodDetail,
} from './model/models'
import {
  NetzOoeAuthenticationError,
  NetzOoeRequestError,
  NetzOoeSessionError,
  toSafeCause,
} from './errors'
import { KeycloakConfig, KeycloakLogin, TokenSet } from './keycloak'
import pkg from '../package.json' with { type: 'json' }

const BASE_URL = 'https://eservice.netzooe.at/'
const REDIRECT_URI = BASE_URL + 'app/portal/dashboard'
const TOKEN_REFRESH_MARGIN_MS = 30_000

export class NetzOoeApiClient {
  client: AxiosInstance
  private authClient: AxiosInstance
  private jar = new CookieJar()
  private credentials: Credentials
  private keycloak?: KeycloakLogin
  private tokens?: TokenSet
  private tokenRefresh?: Promise<void>
  private requestQueue: Promise<unknown> = Promise.resolve()
  private xsrfToken: string = ''
  private readonly SERVICE_BASE_URL = 'service/v1.0/'
  private readonly KEYCLOAK_CONFIG_ENDPOINT = 'service/keycloak/configuration'
  private readonly SESSION_ENDPOINT = this.SERVICE_BASE_URL + 'session'
  private readonly CSRF_ENDPOINT = this.SERVICE_BASE_URL + 'session/csrf'
  private readonly CONSUMPTION_ENDPOINT =
    this.SERVICE_BASE_URL + 'consumptions/profile/active'
  private readonly DASHBOARD_ENDPOINT = this.SERVICE_BASE_URL + 'dashboard'
  private readonly POD_DETAIL_ENDPOINT =
    this.SERVICE_BASE_URL + 'dashboard/podDetail/'

  constructor(credentials: Credentials) {
    this.credentials = credentials
    const userAgent = `netz-ooe-api-client/${pkg.version}`
    const httpAdapter = axios.getAdapter('http')
    this.client = wrapper(
      axios.create({
        jar: this.jar,
        baseURL: BASE_URL,
        // Overlapping requests leave the backend session answering every later consumption
        // request with 400 until the next login, so all backend calls go out one at a time.
        adapter: (config) =>
          this.serialize(async () => httpAdapter(await this.authorize(config))),
        headers: {
          'user-agent': userAgent,
          'content-type': 'application/json',
          origin: 'https://eservice.netzooe.at',
          'client-id': 'netzonline',
        },
      }),
    )
    // Keycloak lives on another host and wants form posts, so it gets its own instance (same jar).
    this.authClient = wrapper(
      axios.create({ jar: this.jar, headers: { 'user-agent': userAgent } }),
    )
  }

  public async performAuthFlow() {
    const config = await this.getKeycloakConfig()
    this.keycloak = new KeycloakLogin(this.authClient, config, REDIRECT_URI)
    this.tokens = await this.keycloak.login(
      this.credentials.j_username,
      this.credentials.j_password,
    )
    await this.verifySession()
    this.xsrfToken = await this.initCsrfToken()
  }

  public async getMeterData(
    meterDataRequest: MeterdataRequest,
  ): Promise<MeterData> {
    return this.client
      .post(this.CONSUMPTION_ENDPOINT, meterDataRequest, {
        maxBodyLength: Infinity,
        headers: { 'x-xsrf-token': this.xsrfToken },
      })
      .then((response: AxiosResponse<MeterData[], any>) => {
        const data = response.data.shift()
        if (!data)
          throw new NetzOoeRequestError(
            'No meter data returned for the given request',
          )
        return data
      })
      .catch((error) => {
        if (error instanceof NetzOoeRequestError) throw error
        throw new NetzOoeRequestError('Failed to fetch meter data', {
          cause: toSafeCause(error),
        })
      })
  }

  async getDashboardView(): Promise<BusinessPartnerOverview> {
    const overview = await this.client
      .get<Omit<BusinessPartnerOverview, 'contractAccounts'>>(
        this.DASHBOARD_ENDPOINT,
        {
          headers: { 'x-xsrf-token': this.xsrfToken },
        },
      )
      .then((response) => response.data)
      .catch((error) => {
        throw new NetzOoeRequestError('Failed to fetch dashboard data', {
          cause: toSafeCause(error),
        })
      })
    const details = await Promise.all(
      (overview.podList ?? []).map((entry) => this.getPodDetail(entry.pod)),
    )
    return { ...overview, contractAccounts: groupByContractAccount(details) }
  }

  /** Metering point details, including its contracts and their contract accounts. */
  async getPodDetail(
    meterPointAdministrationNumber: string,
  ): Promise<PodDetail> {
    return this.client
      .get<PodDetail>(
        this.POD_DETAIL_ENDPOINT +
          encodeURIComponent(meterPointAdministrationNumber),
        {
          headers: { 'x-xsrf-token': this.xsrfToken },
        },
      )
      .then((response) => response.data)
      .catch((error) => {
        throw new NetzOoeRequestError(
          'Failed to fetch metering point details',
          { cause: toSafeCause(error) },
        )
      })
  }

  /**
   * Generates an array of strings in the format YYYY-MM-DD representing the date range between two given dates.
   *
   * @param {Date} from - The starting date.
   * @param {Date} to - The ending date.
   * @return {string[]} - An array of strings representing the date range between from and to.
   */
  public generateDateRange(from: Date, to: Date): string[] {
    //Create new dates to avoid mutating the input
    const copiedFrom = new Date(from)
    const copiedTo = new Date(to)
    const result: string[] = []
    while (copiedFrom <= copiedTo) {
      result.push(copiedFrom.toISOString().slice(0, 10))
      copiedFrom.setDate(copiedFrom.getDate() + 1) //add one day to from-date
    }
    return result
  }

  /**
   * Builds a meter data request object.
   *
   * @param {string} date - The date for the request in "YYYY-MM-DD" format.
   * @param {string} contractAccountNumber - The contract account number (Vertragskontonummer).
   * @param {string} meterPointNumber - The meter point number (Zählpunktnummer).
   * @param {string} [dimension="ENERGY"] - The dimension of the meter data (default is "ENERGY").
   * @returns MeterdataRequest - The meter data request object.
   */
  public buildMeterdataRequest(
    date: string,
    contractAccountNumber: string,
    meterPointNumber: string,
    dimension: string = 'ENERGY',
  ): MeterdataRequest {
    return {
      dimension: dimension,
      pods: [
        {
          contractAccountNumber: contractAccountNumber,
          meterPointAdministrationNumber: meterPointNumber,
          type: 'ACTIVE_CURRENT',
          timerange: {
            from: date,
            to: date,
          },
          bestAvailableGranularity: 'QUARTER_OF_AN_HOUR',
        },
      ],
    }
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.requestQueue.then(task)
    this.requestQueue = run.catch(() => undefined)
    return run
  }

  /**
   * Attaches the bearer token, refreshing it shortly before it expires. Runs inside the queue,
   * so a request that waited behind others still leaves with a fresh token.
   */
  private async authorize(
    config: InternalAxiosRequestConfig,
  ): Promise<InternalAxiosRequestConfig> {
    if (!this.tokens) return config
    if (this.tokens.expiresAt - Date.now() < TOKEN_REFRESH_MARGIN_MS) {
      this.tokenRefresh ??= this.refreshTokens().finally(
        () => (this.tokenRefresh = undefined),
      )
      await this.tokenRefresh
    }
    config.headers.set('Authorization', `Bearer ${this.tokens.accessToken}`)
    return config
  }

  private async refreshTokens() {
    if (!this.keycloak || !this.tokens)
      throw new NetzOoeSessionError(
        'Not authenticated — call performAuthFlow() first',
      )
    this.tokens = await this.keycloak.refresh(this.tokens.refreshToken)
  }

  private async getKeycloakConfig(): Promise<KeycloakConfig> {
    const response = await this.client
      .get<Partial<KeycloakConfig>>(this.KEYCLOAK_CONFIG_ENDPOINT)
      .catch((error) => {
        throw new NetzOoeRequestError(
          'Failed to load the Keycloak configuration',
          { cause: toSafeCause(error) },
        )
      })
    const { keycloakUrl, keycloakRealm, keycloakClientId } = response.data
    if (!keycloakUrl || !keycloakRealm || !keycloakClientId) {
      throw new NetzOoeRequestError('Keycloak configuration is incomplete')
    }
    return { keycloakUrl, keycloakRealm, keycloakClientId }
  }

  private async verifySession() {
    const response = await this.client
      .get<{ authenticated?: boolean }>(this.SESSION_ENDPOINT)
      .catch((error) => {
        throw new NetzOoeAuthenticationError(
          'Backend rejected the Keycloak token',
          { cause: toSafeCause(error) },
        )
      })
    if (!response.data?.authenticated) {
      throw new NetzOoeAuthenticationError(
        'Backend does not consider the Keycloak session authenticated',
      )
    }
  }

  private async initCsrfToken(): Promise<string> {
    await this.client.get(this.CSRF_ENDPOINT).catch((error) => {
      throw new NetzOoeRequestError('Failed to initialise the CSRF token', {
        cause: toSafeCause(error),
      })
    })
    const cookies = await this.jar.getCookies(BASE_URL + this.SERVICE_BASE_URL)
    const xsrf = cookies.find((cookie) => cookie.key === 'XSRF-TOKEN')
    if (!xsrf)
      throw new NetzOoeSessionError('XSRF token not found in session cookies')
    return xsrf.value
  }
}

/** Rebuilds the pre-migration `contractAccounts` view from per-pod details. */
function groupByContractAccount(details: PodDetail[]): ContractAccount[] {
  const accounts = new Map<string, ContractAccount>()
  for (const detail of details) {
    for (const contract of detail.contracts ?? []) {
      const number = contract.contractAccount?.contractAccountNumber
      if (!number) continue
      let account = accounts.get(number)
      if (!account) {
        account = {
          contractAccountNumber: number,
          businessPartnerNumber: detail.businessPartnerNumber,
          active: contract.contractAccount.active,
          description: detail.description,
          address: formatAddress(detail.address),
          contracts: [],
          branch: detail.branch,
          numberOfContracts: 0,
        }
        accounts.set(number, account)
      }
      account.contracts.push({
        contractNumber: contract.contractNumber,
        meterPointAdministrationNumber: detail.meterPointAdministrationNumber,
        branch: detail.branch,
        active: contract.active,
        scaleType: detail.scaleType,
        powerGenerationUnit: detail.generation,
        moveInDate: contract.moveinDate,
        moveOutDate: contract.moveoutDate,
      })
      account.numberOfContracts = account.contracts.length
    }
  }
  return [...accounts.values()]
}

function formatAddress(address?: Address): string {
  if (!address) return ''
  return `${address.street} ${address.housenumber}, ${address.postcode} ${address.city}`.trim()
}
