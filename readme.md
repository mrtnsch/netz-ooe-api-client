# Netz OÖ API Client
## About
This project provides a basic implementation of a simple API client for the undocumented API of the Austrian grid operator Netz OÖ.
<br><br>
*CAUTION:* The entire API is undocumented and might break any time. Do not use for anything critical.
<br>
<br>
Any contributions are highly welcome!
## Upgrading to 2.0
Netz OÖ moved the eService portal to a Keycloak login on 2 December 2026; 1.x can no longer authenticate.
- `j_username` is now the account's email address (existing accounts may need a one-time password reset, see below).
- `getDashboardView()` returns the new `podList`; `contractAccounts` is still filled in, from per-metering-point details.
- Error `cause`s are sanitized `NetzOoeHttpError`s (method, URL, `status`) instead of raw `AxiosError`s, so logging them cannot leak credentials or tokens.
- Requests to the backend are sent one at a time; overlapping requests break the backend session.
- 1.1.0 had a broken package entry point; 2.0 ships working CommonJS and ESM builds.

## Usage
### Instantiating a client
Simply pass your Netz OÖ login (the email address of your eService account) and password to the client like so:
```typescript
import {
    NetzOoeApiClient,
    Credentials
} from 'netz-ooe-api-client'

const credentials: Credentials = {
    "j_username": "eservice_email_here",
    "j_password": "eservice_password_here"
}
const client = new NetzOoeApiClient(credentials)
```
### Authenticating
Once you have the client, you need to perform the authentication flow like this:
```typescript
await client.performAuthFlow()
```
This logs in through Netz OÖ's Keycloak (authorization code flow with PKCE, the same flow the web portal uses) and sets up the backend session and CSRF token.
The access token is refreshed automatically shortly before it expires.
<br>
*Note:* Since the portal migration on 2 December 2026, accounts are identified by email address. Existing users must set a new password once via "Passwort vergessen" on [eservice.netzooe.at](https://eservice.netzooe.at). Accounts with a second factor or other pending required actions cannot log in headlessly; finish them once in a browser.
### Get data for a single meter
```typescript
const exampleRequest = {
    "dimension": "ENERGY",
    "pods": [
        {
            "contractAccountNumber": "Vertragskontonummer_goes_here",
            "meterPointAdministrationNumber": "Zählpunktnummer_goes_here",
            "type": "ACTIVE_CURRENT",
            "timerange": {
                "from": "2024-02-01",
                "to": "2024-02-01"
            },
            "bestAvailableGranularity": "QUARTER_OF_AN_HOUR"
        }
    ]
}
const meterData = await client.getMeterData(exampleRequest)
```
Please note: `QUARTER_OF_AN_HOUR` granularity is only available when a single day is requested.
### Get dashboard view
To get an overview of the available smart meters, you can use this request.
```typescript
const dashboardView = await client.getDashboardView();
```
Since the December 2026 portal migration the API returns a `podList` of metering points instead of `contractAccounts`.
The client still fills `contractAccounts` by fetching each metering point's details (`client.getPodDetail(pod)`), which takes a few seconds per metering point.
