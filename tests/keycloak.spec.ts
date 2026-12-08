import { describe, it, expect } from 'vitest'
import { AxiosError, AxiosHeaders } from 'axios'
import { describeLoginPage, extractLoginAction } from '../src/keycloak'
import {
  NetzOoeAuthenticationError,
  NetzOoeHttpError,
  toSafeCause,
} from '../src/errors'

const kcContextPage = (body: string) => `<html><script>window.kcContext = {
  "url": { "loginAction": "https:\\/\\/login.netzooe.at\\/realms\\/ng\\/login-actions\\/authenticate?session_code=abc&execution=def&client_id=e-portal&tab_id=xyz" },
  ${body}
};</script></html>`

describe('extractLoginAction', () => {
  it('reads the action from the embedded kcContext JSON', () => {
    expect(extractLoginAction(kcContextPage('"pageId": "login"'))).toBe(
      'https://login.netzooe.at/realms/ng/login-actions/authenticate?session_code=abc&execution=def&client_id=e-portal&tab_id=xyz',
    )
  })

  it('falls back to a classic server-rendered form', () => {
    const html =
      '<form id="kc-form-login" action="https://kc/realms/ng/login-actions/authenticate?a=1&amp;b=2" method="post">'
    expect(extractLoginAction(html)).toBe(
      'https://kc/realms/ng/login-actions/authenticate?a=1&b=2',
    )
  })

  it('throws an authentication error when there is no form', () => {
    expect(() => extractLoginAction('<html></html>')).toThrow(
      NetzOoeAuthenticationError,
    )
  })
})

describe('describeLoginPage', () => {
  it('extracts page id and error summary', () => {
    const html = kcContextPage(
      '"pageId": "login", "message": { "type": "error", "summary": "Ung\\u00fcltiger Benutzername oder Passwort." }',
    )
    expect(describeLoginPage(html)).toEqual({
      pageId: 'login',
      message: 'Ungültiger Benutzername oder Passwort.',
    })
  })

  it('reports required-action pages without a message', () => {
    expect(
      describeLoginPage(kcContextPage('"pageId": "login-update-password.ftl"')),
    ).toEqual({
      pageId: 'login-update-password.ftl',
      message: undefined,
    })
  })
})

describe('toSafeCause', () => {
  it('drops request body, headers and query string from axios errors', () => {
    const config = {
      method: 'post',
      url: 'https://login.netzooe.at/realms/ng/login-actions/authenticate?session_code=secret-code',
      data: 'username=someone%40example.com&password=hunter2',
      headers: new AxiosHeaders({ Authorization: 'Bearer secret-token' }),
    }
    const error = new AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      config as any,
      null,
      {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config: config as any,
        data: '',
      },
    )

    const cause = toSafeCause(error)
    expect(cause).toBeInstanceOf(NetzOoeHttpError)
    expect((cause as NetzOoeHttpError).status).toBe(401)
    expect(cause.message).toBe(
      'POST https://login.netzooe.at/realms/ng/login-actions/authenticate failed: 401',
    )
    const serialized = JSON.stringify(cause) + String(cause.stack)
    for (const secret of [
      'hunter2',
      'secret-token',
      'secret-code',
      'someone',
    ]) {
      expect(serialized).not.toContain(secret)
    }
  })

  it('resolves relative URLs against baseURL', () => {
    const error = new AxiosError('timeout', 'ECONNABORTED', {
      method: 'get',
      url: 'service/v1.0/dashboard',
      baseURL: 'https://eservice.netzooe.at/',
      headers: new AxiosHeaders(),
    } as any)
    expect(toSafeCause(error).message).toBe(
      'GET https://eservice.netzooe.at/service/v1.0/dashboard failed: ECONNABORTED',
    )
  })
})
