export type ProfileValue = {
  datetime: string
  value: number
  status: 'VALID' | 'MISSING'
}

export type MeterValueSummary = {
  value: number
  unit: string
  dateTime?: string
}

export type MeterData = {
  meterPointAdministrationNumber: string
  from: string
  to: string
  granularity: 'MONTH' | string // Assuming there might be other granularities
  type: 'ACTIVE_CURRENT' | string // Assuming there might be other types
  unit: string
  profileValues: ProfileValue[]
  minimum: MeterValueSummary
  maximum: MeterValueSummary
  average: MeterValueSummary
  sum: MeterValueSummary
}

/** Field names predate the Keycloak login (Dec 2026); the username is now the account's email address. */
export type Credentials = {
  j_username: string
  j_password: string
}

export interface Address {
  street: string
  housenumber: string
  postcode: string
  city: string
  country: string
}

export interface Entity {
  type: string
  address: Address
  landline: Record<string, string>
  mobile: Record<string, string>
  firstname: string
  lastname: string
  salutation: string
  fullname: string
}

export interface Contract {
  contractNumber: string
  meterPointAdministrationNumber: string
  branch: string
  active: boolean
  scaleType: string
  powerGenerationUnit: boolean
  moveInDate: string
  moveOutDate: string
}

export interface ContractAccount {
  contractAccountNumber: string
  businessPartnerNumber: string
  active: boolean
  description: string
  address: string
  contracts: Contract[]
  branch: string
  numberOfContracts: number
}

export interface BusinessPartner {
  type: string
  businessPartnerNumber: string
  entity: Entity
  mobileMissing: boolean
  mobileVerified: boolean
  ecommunicationActive: boolean
  ecommunicationInactive: boolean
  email: string
}

/** One metering point as listed by the dashboard since the Dec 2026 portal migration. */
export interface PodListEntry {
  pod: string
  partnerId: string
  address: Address
  podDescription: string
  moveinDate: string
  moveoutDate: string
  generation: boolean
  branch: string
  podActive: boolean
  scaletype: string
  premiseId: string
  activeContractId: string
}

export interface PodContract {
  contractNumber: string
  active: boolean
  moveinDate: string
  moveoutDate: string
  pod: string
  contractAccount: {
    contractAccountNumber: string
    active: boolean
  }
}

/** Subset of `dashboard/podDetail/{pod}`; the endpoint returns much more. */
export interface PodDetail {
  meterPointAdministrationNumber: string
  businessPartnerNumber: string
  description: string
  active: boolean
  scaleType: string
  generation: boolean
  branch: string
  address: Address
  suppGranularity: string
  meterRdGranularity: string
  contracts: PodContract[]
}

export interface BusinessPartnerOverview {
  businessPartners: BusinessPartner[]
  podList: PodListEntry[]
  totalNumberOfPods: number
  displaySearch: boolean
  /** Not returned by the API anymore; rebuilt from `podList` + pod details for backwards compatibility. */
  contractAccounts: ContractAccount[]
}

export type Timerange = {
  from: string
  to: string
}

export type Pod = {
  contractAccountNumber: string
  meterPointAdministrationNumber: string
  type: string
  timerange: Timerange
  bestAvailableGranularity: string
}

export type MeterdataRequest = {
  dimension: string
  pods: Pod[]
}

export type EnergyDimension = 'ENERGY' | string
