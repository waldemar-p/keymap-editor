import { flushSync, mount, tick, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedKeymap } from '@keymap-editor/keymap-core'
import * as draftStorage from './lib/draft-storage'
import { buildDraftIdentity, deleteStoredDraft } from './lib/draft-storage'
import { editor, type KeyboardSelection } from './lib/editor.svelte.js'
import github from './lib/github/api.svelte.js'
import App from './App.svelte'

vi.mock('./lib/config', () => ({
  apiBaseUrl: '',
  githubAppName: 'test-app',
  enableGitHub: true,
  enableLocal: true
}))

// happy-dom comment nodes are not `instanceof Comment`. Svelte skips empty
// comment anchors with that check; without it, Keyboard's wrapper style is
// applied to a text node and mount throws.
const happyComment = document.createComment('')
const CommentCtor = Object.getPrototypeOf(happyComment).constructor
if (!(happyComment instanceof Comment)) {
  Object.defineProperty(globalThis, 'Comment', {
    configurable: true,
    writable: true,
    value: CommentCtor
  })
}

const oneKeyLayout = [{ x: 0, y: 0, row: 0, col: 0 }]

function km(code: string, keyboard = 'lark'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

function localSelection(
  code = 'A',
  keyboard = 'lark'
): KeyboardSelection {
  return {
    source: 'local',
    layout: oneKeyLayout,
    keymap: km(code, keyboard)
  }
}

function githubSelection(
  code = 'A',
  keyboard = 'lark',
  headSha = 'abc123'
): KeyboardSelection {
  return {
    source: 'github',
    github: { repository: 'owner/repo', branch: 'main', headSha },
    layout: oneKeyLayout,
    keymap: km(code, keyboard)
  }
}

async function clearDrafts() {
  const identities = [
    buildDraftIdentity({ source: 'local', keyboard: 'lark' }),
    buildDraftIdentity({ source: 'local', keyboard: 'other' }),
    buildDraftIdentity({
      source: 'github',
      repo: 'owner/repo',
      branch: 'main',
      keyboard: 'lark'
    })
  ]
  for (const identity of identities) {
    if (identity) await deleteStoredDraft(identity)
  }
}

function buttonMatching(root: ParentNode, pattern: RegExp) {
  return [...root.querySelectorAll('button')].find(button =>
    pattern.test(button.textContent ?? '')
  )
}

function jsonResponse(data: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    })
  )
}

describe('App chrome', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    editor.resetForTests()
    await clearDrafts()
    // Idle GitHub source: no Demo auto-load, no Local fetch, no persisted repo.
    localStorage.clear()
    localStorage.setItem('selectedSource', 'github')

    fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/layout')) return jsonResponse(oneKeyLayout)
      if (url.includes('/keymap')) return jsonResponse(km('Z'))
      return jsonResponse({}, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    vi.spyOn(github, 'commitChanges').mockResolvedValue({ data: {} })
    vi.spyOn(github, 'fetchLayoutAndKeymap').mockResolvedValue({
      layout: oneKeyLayout,
      keymap: km('A'),
      hostSnapshot: null,
      warnings: [],
      headSha: 'abc123'
    })
    vi.spyOn(github, 'init').mockResolvedValue(undefined)
    github.initialized = true
    github.authorized = false
    github.repositories = null
    github.repoInstallationMap = null
    github.installations = null

    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) {
      unmount(view)
      view = undefined
    }
    target?.remove()
    editor.resetForTests()
    github.initialized = false
    github.authorized = false
    github.repositories = null
    github.repoInstallationMap = null
    github.installations = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function renderApp() {
    view = mount(App, { target })
    flushSync()
    await tick()
    await Promise.resolve()
    flushSync()
    await vi.waitFor(() => {
      expect(target.querySelector('.app-chrome')).not.toBeNull()
    })
    return view
  }

  async function loadKeyboard(selection: KeyboardSelection) {
    await editor.selectKeyboard(selection)
    flushSync()
    await tick()
    flushSync()
  }

  it('keeps short pipeline statuses and a stable Discard control', async () => {
    await renderApp()
    expect(target.querySelector('.chrome-host')).toBeNull()
    await loadKeyboard(localSelection())
    expect(target.querySelector('.chrome-host')).not.toBeNull()
    expect(target.querySelector('.chrome-source')).not.toBeNull()
    expect(target.querySelector('.publish-status')).not.toBeNull()
    expect(target.querySelector('.chrome-tools')).not.toBeNull()
    expect(target.querySelector('#actions .host-legend-wrap')).toBeNull()
    expect(target.querySelector('.board-stack .host-legend-wrap')).toBeNull()
    expect(target.querySelector('.actions-publish .discard-draft')).toBeNull()

    const status = () => target.querySelector('.publish-status')
    const discard = () => target.querySelector('.discard-draft') as HTMLButtonElement | null
    expect(status()?.textContent?.trim()).toBe('Saved')
    expect(status()?.getAttribute('title')).toMatch(/Up to date/)
    expect(discard()).toBeInstanceOf(HTMLButtonElement)
    expect(discard()?.disabled).toBe(true)
    expect(target.querySelector('.change-list')).toBeNull()

    editor.updateKeymap(km('M'))
    flushSync()

    expect(status()?.textContent?.trim()).toBe('Changed')
    expect(status()?.classList.contains('dirty')).toBe(true)
    expect(target.querySelector('.chrome-discard .discard-draft')).toBeInstanceOf(HTMLButtonElement)
    expect(discard()?.disabled).toBe(false)
    expect(target.querySelector('.actions-publish .discard-draft')).toBeNull()
    expect(target.querySelector('.layer-slot.unpublished')?.getAttribute('title')).toBe('Was &kp A')
  })

  it('makes the Changed chip a button only while dirty and lists non-key changes below the board', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    const chip = () => target.querySelector('.publish-status')
    expect(chip()?.tagName).toBe('SPAN')

    editor.updateKeymap({ ...km('M'), layer_names: ['Main'] })
    flushSync()
    expect(chip()?.tagName).toBe('BUTTON')
    expect(chip()?.getAttribute('title')).toBe('Show changed keys')
    expect(chip()?.getAttribute('aria-pressed')).toBe('false')
    expect(target.querySelector('.changes-list')).toBeNull()

    ;(chip() as HTMLButtonElement).click()
    flushSync()
    expect(editor.changesViewOn).toBe(true)
    expect(chip()?.getAttribute('aria-pressed')).toBe('true')
    const list = target.querySelector('.board-stack > .changes-list')
    expect(list?.textContent).toContain('Layer 0 renamed: default → Main')

    ;(chip() as HTMLButtonElement).click()
    flushSync()
    expect(target.querySelector('.changes-list')).toBeNull()

    ;(chip() as HTMLButtonElement).click()
    flushSync()
    editor.undo()
    flushSync()
    expect(editor.changesViewOn).toBe(false)
    expect(target.querySelector('.changes-list')).toBeNull()
    expect(chip()?.tagName).toBe('SPAN')
  })

  it('keeps or discards the draft from the confirm dialog', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    ;(target.querySelector('.discard-draft') as HTMLButtonElement).click()
    flushSync()
    await tick()
    flushSync()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Changed')
    expect(target.querySelector('.layer-slot.unpublished')).toBeInstanceOf(HTMLElement)

    confirm.mockReturnValue(true)
    ;(target.querySelector('.discard-draft') as HTMLButtonElement).click()
    flushSync()
    await tick()
    flushSync()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(target.querySelector('.publish-status')?.textContent?.trim()).toBe('Saved')
    expect(target.querySelector('.publish-status')?.getAttribute('title')).toMatch(/Up to date/)
    expect(target.querySelector('.discard-draft')).toBeInstanceOf(HTMLButtonElement)
    expect((target.querySelector('.discard-draft') as HTMLButtonElement).disabled).toBe(true)
    expect(target.querySelector('.layer-slot.unpublished')).toBeNull()
  })

  it('orders the ZMK lane: Source, status, Undo, Redo, Discard, Write, Build', async () => {
    fetchMock.mockImplementation((input: RequestInfo | URL) => {
      if (String(input).endsWith('/firmware/status')) {
        return jsonResponse({
          state: 'idle',
          startedAt: null,
          finishedAt: null,
          dir: '/fw',
          files: [],
          log: []
        })
      }
      return jsonResponse({}, 404)
    })
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    await vi.waitFor(() => {
      expect(buttonMatching(target, /Write & build/)).toBeInstanceOf(HTMLButtonElement)
    })

    const chain = [
      target.querySelector('.chrome-source'),
      target.querySelector('.publish-status'),
      target.querySelector('[aria-label="Undo"]'),
      target.querySelector('[aria-label="Redo"]'),
      target.querySelector('.discard-draft'),
      buttonMatching(target, /Write files/),
      buttonMatching(target, /Write & build/)
    ]
    for (const el of chain) expect(el).toBeInstanceOf(HTMLElement)
    for (let i = 0; i < chain.length - 1; i++) {
      expect(
        chain[i]!.compareDocumentPosition(chain[i + 1]!) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  })

  it('shows Write & build while dirty and starts no build when the write fails', async () => {
    const idle = { state: 'idle', startedAt: null, finishedAt: null, dir: '/fw', files: [], log: [] }
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/firmware/status')) return jsonResponse(idle)
      if (url.endsWith('/keymap') && init?.method === 'POST') {
        return jsonResponse({ errors: ['disk full'] }, 500)
      }
      return jsonResponse({}, 404)
    })
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    await vi.waitFor(() => {
      expect(buttonMatching(target, /Write & build/)).toBeInstanceOf(HTMLButtonElement)
    })

    buttonMatching(target, /Write & build/)?.click()
    await vi.waitFor(() => {
      expect(target.querySelector('.save-notice[role="alert"]')?.textContent).toContain(
        'disk full'
      )
    })
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts.map(([url]) => String(url))).toEqual([expect.stringMatching(/\/keymap$/)])
  })

  it('disables Write, Commit, and Discard while saving', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const write = buttonMatching(target, /Write files/)
    const discard = target.querySelector('.discard-draft')
    expect(write).toBeInstanceOf(HTMLButtonElement)
    expect(write?.textContent).toMatch(/Write files/)
    expect(discard).toBeInstanceOf(HTMLButtonElement)
    expect(write?.disabled).toBe(false)
    expect((discard as HTMLButtonElement).disabled).toBe(false)

    editor.saving = true
    flushSync()
    expect(write?.disabled).toBe(true)
    expect((discard as HTMLButtonElement).disabled).toBe(true)

    editor.saving = false
    await loadKeyboard(githubSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    const githubDiscard = target.querySelector('.discard-draft')
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    expect(commit?.textContent?.trim()).toBe('Commit')
    expect(commit?.getAttribute('title')).toMatch(/GitHub/)
    expect(githubDiscard).toBeInstanceOf(HTMLButtonElement)

    editor.saving = true
    flushSync()
    expect(commit?.disabled).toBe(true)
    expect((githubDiscard as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows a reload notice when GitHub Commit fails because the branch moved', async () => {
    await renderApp()
    await loadKeyboard(githubSelection())
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockRejectedValue({
      response: {
        status: 409,
        data: { name: 'StaleRepoBase', errors: ['Branch changed on GitHub — reload'] }
      }
    })

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(target.querySelector('.save-notice.error')?.textContent).toMatch(
        /Branch changed on GitHub — reload/
      )
    })
  })

  it('retries Commit with the reloaded GitHub head sha', async () => {
    await renderApp()
    await loadKeyboard(githubSelection('A', 'lark', 'old-sha'))
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockRejectedValueOnce({
      response: {
        status: 409,
        data: { name: 'StaleRepoBase', errors: ['Branch changed on GitHub — reload'] }
      }
    })

    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(target.querySelector('.save-notice.error')?.textContent).toMatch(
        /Branch changed on GitHub — reload/
      )
    })
    expect(github.commitChanges).toHaveBeenLastCalledWith(
      'owner/repo',
      'main',
      oneKeyLayout,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'old-sha'
    )

    // The reload flushes the pending edit, so it offers that draft back.
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await loadKeyboard(githubSelection('A', 'lark', 'new-sha'))
    expect(confirm).toHaveBeenCalledTimes(1)
    confirm.mockRestore()
    expect(editor.githubMeta?.headSha).toBe('new-sha')
    editor.updateKeymap(km('M'))
    flushSync()

    vi.mocked(github.commitChanges).mockResolvedValue({ data: {} })
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(github.commitChanges).toHaveBeenLastCalledWith(
        'owner/repo',
        'main',
        oneKeyLayout,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        'new-sha'
      )
    })
  })

  it('keeps the current board when GitHub branch listing fails', async () => {
    localStorage.setItem('selectedSource', 'local')
    await renderApp()
    await vi.waitFor(() => {
      expect(editor.source).toBe('local')
      expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Z')
    })
    expect(target.querySelector('.key')).toBeTruthy()

    github.authorized = true
    github.installations = [{ id: 1 }]
    github.repositories = [{ id: 11, full_name: 'owner/repo', default_branch: 'main' }]
    github.repoInstallationMap = { 'owner/repo': '1' }
    vi.spyOn(github, 'fetchRepoBranches').mockRejectedValue(
      Object.assign(new Error('Request failed: 502'), {
        response: { status: 502, data: { message: 'Bad gateway' } }
      })
    )

    const trigger = target.querySelector('.source-trigger')
    if (!(trigger instanceof HTMLButtonElement)) throw new Error('missing source trigger')
    trigger.click()
    flushSync()
    const githubCard = target.querySelector('[data-source="github"]')
    if (!(githubCard instanceof HTMLButtonElement)) throw new Error('missing GitHub source')
    githubCard.click()
    flushSync()

    await vi.waitFor(() => {
      expect(document.body.textContent).toContain('Bad gateway')
    })
    expect(editor.source).toBe('local')
    expect(editor.githubMeta).toBeNull()
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Z')
    expect(target.querySelector('.key')).toBeTruthy()
  })

  it('does not undo from Ctrl+Z on Apply while the key editor is open', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    const slot = target.querySelector('.key .layer-slot')
    if (!(slot instanceof HTMLElement)) throw new Error('missing .layer-slot')
    slot.click()
    flushSync()
    await tick()
    const apply = document.querySelector('[aria-label="Apply"]')
    if (!(apply instanceof HTMLButtonElement)) throw new Error('missing Apply')

    apply.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(document.querySelector('[aria-label="Apply"]')).toBeInstanceOf(HTMLButtonElement)
  })

  it('undoes with Ctrl+Z while mounted and ignores the chord after unmount', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    flushSync()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')

    unmount(view!)
    view = undefined

    const undo = vi.spyOn(editor, 'undo')
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      })
    )
    expect(undo).not.toHaveBeenCalled()
  })

  it('writes a pending draft on visibilitychange before the 400ms debounce', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const save = vi.spyOn(draftStorage, 'saveStoredDraft')

    editor.updateKeymap(km('M'))
    expect(save).not.toHaveBeenCalled()

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden'
    })
    document.dispatchEvent(new Event('visibilitychange'))

    await Promise.resolve()
    expect(save).toHaveBeenCalled()
    await save.mock.results[0]?.value
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the unpublished row when another keyboard is loaded', async () => {
    await renderApp()
    await loadKeyboard(localSelection())
    editor.updateKeymap(km('M'))
    flushSync()
    expect(target.querySelector('.layer-slot.unpublished')).toBeInstanceOf(HTMLElement)

    await loadKeyboard(localSelection('A', 'other'))
    expect(target.querySelector('.layer-slot.unpublished')).toBeNull()
    expect(target.querySelector('.publish-status')?.getAttribute('title')).toMatch(/Up to date/)
  })

  it('omits host_keymap/snapshot.json on Commit when the repo snapshot is version 2', async () => {
    await renderApp()
    await loadKeyboard({
      source: 'github',
      github: { repository: 'owner/repo', branch: 'main', headSha: 'abc123' },
      layout: oneKeyLayout,
      keymap: km('A'),
      hostSnapshot: null,
      hostSnapshotError: 'unsupported_version',
      warnings: ['host_snapshot_unsupported_version']
    })

    expect(target.querySelector('.save-notice.warning')?.textContent).toMatch(
      /newer host_keymap\/snapshot\.json than this editor can read/
    )

    editor.updateKeymap(km('M'))
    flushSync()
    const commit = buttonMatching(target, /^\s*Commit\s*$/)
    expect(commit).toBeInstanceOf(HTMLButtonElement)
    commit!.click()
    flushSync()
    await tick()
    await vi.waitFor(() => {
      expect(github.commitChanges).toHaveBeenCalled()
    })

    expect(github.commitChanges).toHaveBeenCalledWith(
      'owner/repo',
      'main',
      oneKeyLayout,
      expect.objectContaining({
        layers: km('M').layers
      }),
      null,
      [],
      'abc123'
    )
    expect(target.querySelector('.save-notice.warning')?.textContent).toMatch(
      /newer host_keymap\/snapshot\.json than this editor can read/
    )
  })
})
