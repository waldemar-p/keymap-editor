import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LocalFirmwareBuild from './LocalFirmwareBuild.svelte'

function reply(status: number, body: unknown = null) {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

const DIR = '/home/user/zmk-config/firmware'
const IDLE = { state: 'idle', startedAt: null, finishedAt: null, dir: DIR, files: [], log: [] }
const SUCCESS = {
  state: 'success',
  startedAt: '2026-01-01T00:00:00Z',
  finishedAt: '2026-01-01T00:02:00Z',
  dir: DIR,
  files: ['sofle_left-nice_nano_v2-zmk.uf2', 'sofle_right-nice_nano_v2-zmk.uf2'],
  log: [`built ${DIR}/sofle_left-nice_nano_v2-zmk.uf2`]
}

async function settle() {
  for (let i = 0; i < 5; i++) await tick()
  flushSync()
}

describe('LocalFirmwareBuild', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    vi.unstubAllGlobals()
  })

  function button() {
    return target.querySelector('button')
  }

  it('renders nothing when the API has no build server', async () => {
    fetchMock.mockResolvedValue(reply(404))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false } })
    await settle()
    expect(button()).toBeNull()
  })

  it('disables the button and asks to write files first while the draft is dirty', async () => {
    fetchMock.mockResolvedValue(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: true, saving: false } })
    await settle()
    expect(button()?.disabled).toBe(true)
    expect(target.textContent).toContain('Write files first')
  })

  it('starts a build and lists the built files once the runner reports success', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false } })
    await settle()
    expect(button()?.disabled).toBe(false)

    fetchMock.mockResolvedValueOnce(reply(202, SUCCESS))
    button()?.click()
    await settle()

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toMatch(/\/firmware\/build$/)
    expect(init.method).toBe('POST')
    expect(target.textContent).toContain('Built 2 files')
    expect(target.textContent).toContain(`${DIR}/sofle_right-nice_nano_v2-zmk.uf2`)
  })

  it('polls the status while the build runs and stops after it finishes', async () => {
    vi.useFakeTimers()
    try {
      const RUNNING = { ...IDLE, state: 'running', startedAt: '2026-01-01T00:00:00Z' }
      fetchMock
        .mockResolvedValueOnce(reply(200, IDLE))
        .mockResolvedValueOnce(reply(202, RUNNING))
        .mockResolvedValueOnce(reply(200, RUNNING))
        .mockResolvedValueOnce(reply(200, SUCCESS))
      view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false } })
      await settle()
      button()?.click()
      await settle()
      expect(button()?.textContent).toContain('Building')
      expect(fetchMock).toHaveBeenCalledTimes(2)

      await vi.advanceTimersByTimeAsync(2000)
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(String(fetchMock.mock.calls[2][0])).toMatch(/\/firmware\/status$/)

      await vi.advanceTimersByTimeAsync(2000)
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(target.textContent).toContain('Built 2 files')

      await vi.advanceTimersByTimeAsync(10_000)
      expect(fetchMock).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('retries the status when the build server is not reachable yet', async () => {
    vi.useFakeTimers()
    try {
      fetchMock
        .mockResolvedValueOnce(reply(502, { error: 'runner_unreachable' }))
        .mockResolvedValueOnce(reply(200, IDLE))
      view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false } })
      await settle()
      expect(button()?.disabled).toBe(true)
      expect(target.querySelector('[role="alert"]')?.textContent).toContain('502')

      await vi.advanceTimersByTimeAsync(2000)
      await settle()
      expect(button()?.disabled).toBe(false)
      expect(target.querySelector('[role="alert"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the last build result visible while the draft has unwritten changes', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { ...IDLE, state: 'failure', log: ['error: west exited with 1'] })
    )
    view = mount(LocalFirmwareBuild, { target, props: { dirty: true, saving: false } })
    await settle()
    expect(target.textContent).toContain('Write files first')
    expect(target.textContent).toContain('Build failed')
  })

  it('shows a failed build with its log', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { ...IDLE, state: 'failure', log: ['error: west exited with 1'] })
    )
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false } })
    await settle()
    expect(target.textContent).toContain('Build failed')
    expect(target.querySelector('pre')?.textContent).toBe('error: west exited with 1')
  })
})
