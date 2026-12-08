import { describe, it, expect, vi, afterEach } from 'vitest'
import axios, { AxiosAdapter } from 'axios'
import { NetzOoeApiClient } from '../src'

afterEach(() => vi.restoreAllMocks())

function fakeTransport() {
  let inFlight = 0
  const stats = { maxInFlight: 0, calls: [] as string[] }
  const adapter: AxiosAdapter = async (config) => {
    inFlight++
    stats.maxInFlight = Math.max(stats.maxInFlight, inFlight)
    stats.calls.push(config.url!)
    await new Promise((resolve) => setTimeout(resolve, 5))
    inFlight--
    if (config.url === 'fail') throw new Error('transport failure')
    return {
      data: config.url,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  return { adapter, stats }
}

describe('request serialization', () => {
  it('never has more than one backend request in flight', async () => {
    const { adapter, stats } = fakeTransport()
    vi.spyOn(axios, 'getAdapter').mockReturnValue(adapter)
    const client = new NetzOoeApiClient({ j_username: '', j_password: '' })

    const urls = ['a', 'b', 'c', 'd', 'e']
    const responses = await Promise.all(
      urls.map((url) => client.client.get(url)),
    )

    expect(responses.map((r) => r.data)).toEqual(urls)
    expect(stats.calls).toEqual(urls)
    expect(stats.maxInFlight).toBe(1)
  })

  it('keeps going after a failed request', async () => {
    const { adapter, stats } = fakeTransport()
    vi.spyOn(axios, 'getAdapter').mockReturnValue(adapter)
    const client = new NetzOoeApiClient({ j_username: '', j_password: '' })

    const results = await Promise.allSettled(
      ['a', 'fail', 'b'].map((url) => client.client.get(url)),
    )

    expect(results.map((r) => r.status)).toEqual([
      'fulfilled',
      'rejected',
      'fulfilled',
    ])
    expect(stats.maxInFlight).toBe(1)
  })
})
