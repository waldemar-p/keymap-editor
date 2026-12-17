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
  let write: ReturnType<typeof vi.fn>

  beforeEach(() => {
    target = document.createElement('div')
    document.body.appendChild(target)
    fetchMock = vi.fn()
    write = vi.fn().mockResolvedValue(true)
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
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
    await settle()
    expect(button()).toBeNull()
  })

  it('writes the files, then builds, when the draft is dirty', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: true, saving: false, write } })
    await settle()
    expect(button()?.disabled).toBe(false)
    expect(button()?.textContent).toContain('Write & build')

    fetchMock.mockResolvedValueOnce(reply(202, SUCCESS))
    button()?.click()
    await settle()

    expect(write).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][0])).toMatch(/\/firmware\/build$/)
    expect(write.mock.invocationCallOrder[0]).toBeLessThan(
      fetchMock.mock.invocationCallOrder[1]
    )
  })

  it('does not build when the write fails', async () => {
    write.mockResolvedValue(false)
    fetchMock.mockResolvedValueOnce(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: true, saving: false, write } })
    await settle()
    button()?.click()
    await settle()
    expect(write).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(button()?.disabled).toBe(false)
  })

  it('does not write when the draft is clean', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
    await settle()
    fetchMock.mockResolvedValueOnce(reply(202, SUCCESS))
    button()?.click()
    await settle()
    expect(write).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('starts a build and lists the built files once the runner reports success', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, IDLE))
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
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
      view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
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
      view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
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

  it('keeps a failed build start visible until the next start', async () => {
    vi.useFakeTimers()
    try {
      fetchMock.mockResolvedValueOnce(reply(200, IDLE)).mockResolvedValueOnce(reply(500))
      view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
      await settle()
      button()?.click()
      await settle()
      fetchMock.mockResolvedValue(reply(200, IDLE))

      await vi.advanceTimersByTimeAsync(10_000)
      await settle()
      expect(target.querySelector('[role="alert"]')?.textContent).toContain(
        'Failed to start the firmware build (500)'
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the last build result visible while the draft has unwritten changes', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { ...IDLE, state: 'failure', log: ['error: west exited with 1'] })
    )
    view = mount(LocalFirmwareBuild, { target, props: { dirty: true, saving: false, write } })
    await settle()
    expect(target.textContent).toContain('Build failed')
  })

  it('shows a failed build with its log', async () => {
    fetchMock.mockResolvedValue(
      reply(200, { ...IDLE, state: 'failure', log: ['error: west exited with 1'] })
    )
    view = mount(LocalFirmwareBuild, { target, props: { dirty: false, saving: false, write } })
    await settle()
    expect(target.textContent).toContain('Build failed')
    expect(target.querySelector('pre')?.textContent).toBe('error: west exited with 1')
  })
})
