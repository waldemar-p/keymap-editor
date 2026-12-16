import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addHostLanguage,
  hostLayout,
  hostLayoutShelves,
  primarySystemLayoutId,
  removeHostLanguage,
  type ParsedKeymap
} from '@keymap-editor/keymap-core'
import { editor } from './editor.svelte.js'
import * as hostLayoutStore from './host-layout-store'
import { clearHostLayoutStore, loadHostLegendView } from './host-layout-store'

function km(code: string, keyboard = 'board-a'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

const layout = [{ x: 0, y: 0, row: 0, col: 0 }]

describe('editor host-edit session clear', () => {
  beforeEach(() => {
    editor.resetForTests()
  })

  it('closes host-edit session when selecting another keyboard', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A', 'board-a')
    })
    editor.beginHostEditSession(0, 0, 'A')
    editor.legendHover = { kind: 'layer', layer: 0 }
    expect(editor.hostEditSession).toEqual({ keyIndex: 0, layer: 0 })
    expect(editor.hostSymbolCatalogOpen).toBe(true)
    expect(editor.hostSymbolEditTarget).not.toBeNull()
    expect(editor.legendHover).not.toBeNull()

    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('B', 'board-b')
    })

    expect(editor.hostEditSession).toBeNull()
    expect(editor.hostSymbolEditTarget).toBeNull()
    expect(editor.hostSymbolCatalogOpen).toBe(false)
    expect(editor.legendHover).toBeNull()
  })

  it('closes host-edit session on clearLoadedKeymap (logout)', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout,
      keymap: km('A')
    })
    editor.beginHostEditSession(0, 0, 'A')
    editor.legendHover = { kind: 'altGr' }
    expect(editor.hostEditSession).not.toBeNull()

    editor.clearLoadedKeymap()

    expect(editor.hostEditSession).toBeNull()
    expect(editor.hostSymbolEditTarget).toBeNull()
    expect(editor.hostSymbolCatalogOpen).toBe(false)
    expect(editor.legendHover).toBeNull()
    expect(editor.draftKeymap).toBeNull()
  })
})

describe('editor multilangView host-legend invariant', () => {
  beforeEach(() => {
    editor.resetForTests()
  })

  it('clears multilangView when host columns drop below three', () => {
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    editor.multilangView = true
    expect(editor.multilangViewOn).toBe(true)

    editor.hostLegend = removeHostLanguage(editor.hostLegend, 'uk')
    expect(editor.hostLegend.columns).toHaveLength(2)
    expect(editor.multilangView).toBe(false)
    expect(editor.multilangViewOn).toBe(false)
  })
})

describe('editor host-edit Cancel', () => {
  const enSystem = () => primarySystemLayoutId('en')!
  const glyph = (id: string, zmk = 'A') => hostLayout(id)?.byZmk.get(zmk)?.keysyms[0]

  /** Simulated page reload: registry and state wiped, then read back from IndexedDB. */
  async function reload() {
    editor.resetForTests()
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('A') })
    await editor.restoreHostProfiles()
  }

  /** A user layout whose A is `b`, already delivered. Returns its id. */
  async function userLayoutWithB() {
    const edited = await editor.setHostKeyLevel('en', 'A', 0, 'b')
    if (!edited.ok) throw new Error('setup failed')
    editor.markHostDelivered()
    return edited.layoutId
  }

  beforeEach(async () => {
    editor.resetForTests()
    await clearHostLayoutStore()
    await editor.selectKeyboard({ source: 'local', layout, keymap: km('A') })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('restores an edited user layout, also after a reload', async () => {
    const id = await userLayoutWithB()
    const updatedAt = editor.userLayouts.find(item => item.id === id)!.updatedAt
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    expect(glyph(id)).toBe('c')

    await editor.cancelHostEditSession()

    expect(editor.hostEditSession).toBeNull()
    expect(glyph(id)).toBe('b')
    expect(editor.userLayouts.find(item => item.id === id)!.updatedAt).toBe(updatedAt)
    await reload()
    expect(glyph(id)).toBe('b')
  })

  it('keeps the undo record when the session row is Alt+clicked again', async () => {
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    expect(editor.activeProfileId('en')).not.toBe(enSystem())

    editor.beginHostEditSession(0, 0, 'A')
    await editor.cancelHostEditSession()

    expect(editor.activeProfileId('en')).toBe(enSystem())
    expect(editor.userLayouts).toHaveLength(0)
  })

  it('deletes a copy forked during the session and reselects the system layout', async () => {
    const legendId = editor._hostLegendSettingId()!
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    const copy = editor.activeProfileId('en')
    expect(copy).toMatch(/^user:/)
    expect(editor.hostProfileNote).not.toBeNull()

    await editor.cancelHostEditSession()

    expect(editor.activeProfileId('en')).toBe(enSystem())
    expect(editor.userLayouts).toEqual([])
    expect(hostLayout(copy)).toBeUndefined()
    expect(editor.hostProfileNote).toBeNull()
    expect(await hostLayoutStore.loadUserHostLayouts()).toEqual([])
    const stored = await loadHostLegendView(legendId)
    expect(stored?.columns.find(column => column.language === 'en')?.layoutId).toBe(enSystem())
    await reload()
    expect(editor.userLayouts).toEqual([])
  })

  it('writes nothing when no glyph was changed', async () => {
    const id = await userLayoutWithB()
    const revision = editor.hostLayoutRevision
    const save = vi.spyOn(hostLayoutStore, 'saveUserHostLayout')
    const remove = vi.spyOn(hostLayoutStore, 'deleteUserHostLayout')
    editor.beginHostEditSession(0, 0, 'A')

    await editor.cancelHostEditSession()

    expect(save).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(editor.hostLayoutRevision).toBe(revision)
    expect(glyph(id)).toBe('b')
  })

  it('restores every language edited in the session', async () => {
    const id = await userLayoutWithB()
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    const ruSystem = primarySystemLayoutId('ru')!
    const ruBefore = glyph(ruSystem)
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    await editor.setHostKeyLevel('ru', 'A', 0, 'x')
    expect(editor.activeProfileId('ru')).not.toBe(ruSystem)

    await editor.cancelHostEditSession()

    expect(glyph(id)).toBe('b')
    expect(editor.activeProfileId('ru')).toBe(ruSystem)
    expect(glyph(ruSystem)).toBe(ruBefore)
    expect(editor.userLayouts.map(item => item.id)).toEqual([id])
  })

  it('keeps the edits on Accept, also after a reload', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')

    editor.endHostEditSession()
    await reload()

    expect(glyph(id)).toBe('c')
  })

  it('leaves the Host lane clean when it was clean before the session', async () => {
    await userLayoutWithB()
    expect(editor.isHostDirty).toBe(false)
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    expect(editor.isHostDirty).toBe(true)

    await editor.cancelHostEditSession()

    expect(editor.isHostDirty).toBe(false)
  })

  it('waits for a write still in flight before restoring', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    const pick = editor.setHostKeyLevel('en', 'A', 0, 'c')

    await editor.cancelHostEditSession()
    await pick

    expect(glyph(id)).toBe('b')
  })

  it('reverts when the Changes view opens', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')

    editor.toggleChangesView()

    expect(editor.changesView).toBe(true)
    expect(editor.hostEditSession).toBeNull()
    await vi.waitFor(() => expect(glyph(id)).toBe('b'))
  })

  const storedIds = async () => (await hostLayoutStore.loadUserHostLayouts()).map(item => item.id)

  // Fails if Cancel deletes the column's current user layout instead of the forks it recorded.
  it('keeps a pre-existing user layout the column was switched to', async () => {
    const user = await userLayoutWithB()
    await editor.selectLanguageProfile('en', enSystem())
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    const fork = editor.activeProfileId('en')
    expect(fork).not.toBe(user)
    await editor.selectLanguageProfile('en', user)
    await editor.setHostKeyLevel('en', 'A', 0, 'd')

    await editor.cancelHostEditSession()

    expect(editor.userLayouts.map(item => item.id)).toEqual([user])
    expect(glyph(user)).toBe('b')
    expect(hostLayout(fork)).toBeUndefined()
    expect(await storedIds()).toEqual([user])
    expect(editor.activeProfileId('en')).toBe(enSystem())
  })

  // Fails if only the layout active at Cancel time is considered for deletion.
  it('deletes the fork after the column moved to another system layout', async () => {
    // English has one system layout; Russian has several.
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    const ruSystem = primarySystemLayoutId('ru')!
    const other = hostLayoutShelves('ru').systems[0]?.id
    expect(other).toBeDefined()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('ru', 'A', 0, 'x')
    await editor.selectLanguageProfile('ru', other!)

    await editor.cancelHostEditSession()

    expect(editor.userLayouts).toEqual([])
    expect(await storedIds()).toEqual([])
    expect(editor.activeProfileId('ru')).toBe(ruSystem)
  })

  // Fails if only the first layout edited per language is recorded.
  it('restores a second layout edited in the same language', async () => {
    const first = await userLayoutWithB()
    await editor.selectLanguageProfile('en', enSystem())
    const edited = await editor.setHostKeyLevel('en', 'A', 0, 'x')
    if (!edited.ok) throw new Error('setup failed')
    const second = edited.layoutId
    await editor.selectLanguageProfile('en', first)
    editor.markHostDelivered()

    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    await editor.selectLanguageProfile('en', second)
    await editor.setHostKeyLevel('en', 'A', 0, 'd')
    await editor.cancelHostEditSession()

    expect(glyph(first)).toBe('b')
    expect(glyph(second)).toBe('x')
    expect(editor.activeProfileId('en')).toBe(first)
    expect(editor.isHostDirty).toBe(false)
  })

  // Fails if the fork of a quick second pick is recorded as pre-existing.
  it('deletes the fork when two picks start before the first write lands', async () => {
    editor.beginHostEditSession(0, 0, 'A')
    const first = editor.setHostKeyLevel('en', 'A', 0, 'c')
    const second = editor.setHostKeyLevel('en', 'A', 0, 'd')

    await editor.cancelHostEditSession()
    await Promise.all([first, second])

    expect(editor.userLayouts).toEqual([])
    expect(await storedIds()).toEqual([])
    expect(editor.activeProfileId('en')).toBe(enSystem())
  })

  // Fails if Cancel marks the lane delivered although a restore was not saved.
  it('does not mark the lane delivered when the restore could not be saved', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')
    vi.spyOn(hostLayoutStore, 'saveUserHostLayout').mockRejectedValue(new Error('quota'))

    await editor.cancelHostEditSession()

    expect(glyph(id)).toBe('b')
    expect(editor.isHostDirty).toBe(true)
  })

  // Fails if a keyboard switch aborts the table restore.
  it('still restores the tables when the keyboard changes during Cancel', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')

    const cancelling = editor.cancelHostEditSession()
    editor._selectGeneration += 1
    await cancelling

    expect(glyph(id)).toBe('b')
    const stored = (await hostLayoutStore.loadUserHostLayouts()).find(item => item.id === id)
    expect(stored?.layout.byZmk.get('A')?.keysyms[0]).toBe('b')
  })

  // Fails if a session can begin while the previous Cancel is restoring.
  it('ignores a new session until Cancel has finished', async () => {
    const id = await userLayoutWithB()
    editor.beginHostEditSession(0, 0, 'A')
    await editor.setHostKeyLevel('en', 'A', 0, 'c')

    const cancelling = editor.cancelHostEditSession()
    editor.beginHostEditSession(0, 0, 'A')
    expect(editor.hostEditSession).toBeNull()
    expect(editor._hostEditUndo).toBeNull()
    await cancelling

    expect(glyph(id)).toBe('b')
    editor.beginHostEditSession(0, 0, 'A')
    expect(editor.hostEditSession).not.toBeNull()
    expect(editor._hostEditUndo?.layouts.size).toBe(0)
  })
})
