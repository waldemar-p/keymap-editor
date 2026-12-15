import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addHostLanguage, cloneHostLegendView, type ParsedKeymap } from '@keymap-editor/keymap-core'
import * as draftStorage from './draft-storage'
import {
  buildDraftIdentity,
  deleteStoredDraft,
  draftIdentityKey,
  loadStoredDraft,
  saveStoredDraft
} from './draft-storage'
import { editor } from './editor.svelte.js'
import { DRAFT_SAVE_FAILED } from './editor/persist-draft'
import {
  hostAssembliesSettingId,
  hostLegendSettingId,
  loadHostAssemblies,
  loadHostLegendView
} from './host-layout-store'

function km(code: string, keyboard = 'lark'): ParsedKeymap {
  return {
    keyboard,
    layer_names: ['default'],
    layers: [[{ value: '&kp', params: [{ value: code, params: [] }] }]]
  }
}

describe('editor publish / draft persistence', () => {
  beforeEach(async () => {
    editor.resetForTests()
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })
    if (identity) await deleteStoredDraft(identity)
  })

  afterEach(() => {
    vi.useRealTimers()
    editor.resetForTests()
  })

  it('tracks dirty vs baseline and clears on applyPublished', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    expect(editor.isDirty).toBe(false)
    expect(editor.statusText).toBe('Up to date with disk')

    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)
    expect(editor.statusText).toMatch(/^Draft/)

    editor.applyPublished(km('M'), { warnings: ['macros_expanded'] })
    expect(editor.isDirty).toBe(false)
    expect(editor.statusText).toBe('Up to date with disk')
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/Macros were expanded/)
  })

  it('keeps dirty draft when reload fails after write', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)

    editor.applyReloadFailure('local')
    expect(editor.isDirty).toBe(true)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages[0]).toMatch(/reloading from disk failed/)
  })

  it('undo restores previous draft step', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.canUndo).toBe(true)
    editor.undo()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    editor.redo()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
  })

  it('discardDraft resets to baseline without needing undo history', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    await vi.advanceTimersByTimeAsync(500)

    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.clearHistory()
    expect(editor.canUndo).toBe(false)
    expect(editor.isDirty).toBe(true)

    await expect(editor.discardDraft()).resolves.toBe(true)
    expect(editor.isDirty).toBe(false)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.canUndo).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()
  })

  it('warns and skips restore when a stored draft has fewer keys than the layout', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    const sixKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 6 }, () => ({
          value: '&kp',
          params: [{ value: 'A', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    const layout6 = Array.from({ length: 6 }, (_, i) => ({
      x: i,
      y: 0,
      row: 0,
      col: i
    }))

    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await expect(
      editor.selectKeyboard({
        source: 'local',
        layout: layout6,
        keymap: sixKey
      })
    ).resolves.toBeUndefined()

    expect(editor.draftKeymap!.layers[0]).toHaveLength(6)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/does not match the current keyboard layout/)
    expect(confirm).toHaveBeenCalled()
    expect(confirm.mock.calls[0]?.[0]).toMatch(/Discard/)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('persists dirty draft to IndexedDB and offers restore', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm).toHaveBeenCalled()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor.baselineKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(true)

    confirm.mockRestore()
  })

  it('folds a staged hold-tap into the keymap update that applies the key', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    const staged = [
      {
        code: '&hm',
        tappingTermMs: 280,
        flavor: 'balanced',
        quickTapMs: 175,
        requirePriorIdleMs: 150
      }
    ]
    editor.armHoldTapsForNextUpdate(staged)
    editor.updateKeymap(km('Q'))
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('Q')
    expect(editor.draftKeymap?.holdTaps).toEqual(staged)
    editor.undo()
    expect(editor.draftKeymap?.layers[0][0].params[0].value).toBe('A')
    expect(editor.draftKeymap?.holdTaps).toBeUndefined()
  })

  it('keeps file hold-tap timings when a draft saved without them is restored', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const loaded = km('A')
    loaded.holdTaps = [
      { code: '&mt', override: true, tappingTermMs: 300, flavor: 'tap-preferred' }
    ]

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: loaded
    })

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor.draftKeymap!.holdTaps).toEqual(loaded.holdTaps)
    expect(editor.baselineKeymap!.holdTaps).toEqual(loaded.holdTaps)

    confirm.mockRestore()
  })

  it('discards stored draft when confirm is cancelled', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('clears IndexedDB draft only after successful applyPublished', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    await vi.advanceTimersByTimeAsync(500)

    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.applyReloadFailure('local')
    expect(await loadStoredDraft(identity)).not.toBeNull()

    editor.applyPublished(km('M'))
    await vi.waitFor(async () => {
      expect(await loadStoredDraft(identity)).toBeNull()
    })
    expect(editor.isDirty).toBe(false)
  })

  it('races two selectKeyboard calls so the later generation wins', async () => {
    const larkIdentity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(larkIdentity, km('Z'))

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const first = editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'other')
    })
    await first

    expect(confirm).not.toHaveBeenCalled()
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
  })

  it('ignores Restore when confirm runs after a newer keyboard select', async () => {
    const larkIdentity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(larkIdentity, km('Z'))

    let nestedSelect: Promise<void> | undefined
    const confirm = vi.spyOn(window, 'confirm').mockImplementation(() => {
      nestedSelect = editor.selectKeyboard({
        source: 'local',
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        keymap: km('A', 'other')
      })
      return true
    })

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    await nestedSelect

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.keyboard).toBe('other')
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
  })

  it('keeps live dirty edits when reselecting the same keyboard', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    const selection = {
      source: 'local' as const,
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    }

    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    editor.updateKeymap(km('M'))
    expect(editor.isDirty).toBe(true)

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.isDirty).toBe(true)

    confirm.mockRestore()
  })

  it('does not keep a clipboard draft when pasting a different keymap', async () => {
    const identity = buildDraftIdentity({
      source: 'clipboard',
      keyboard: 'clipboard'
    })!
    await saveStoredDraft(identity, km('Z', 'clipboard'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp A>;'
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    editor.updateKeymap(km('M', 'clipboard'))
    expect(editor.isDirty).toBe(true)

    await editor.selectKeyboard({
      source: 'clipboard',
      keymap: km('B', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp B>;',
      warnings: ['clipboard_inferred_layout']
    })

    expect(editor.draftKeymap).toEqual(km('B', 'clipboard'))
    expect(editor.isDirty).toBe(false)

    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('prompts restore and reapplies host snapshot after logout on the same GitHub identity', async () => {
    const identity = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    await saveStoredDraft(identity, km('Z'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const layout = [{ x: 0, y: 0, row: 0, col: 0 }]
    const hostSnapshot = {
      version: 1 as const,
      view: {
        columns: [
          {
            language: 'en' as const,
            layoutId: 'system-us',
            visible: true,
            altGr: true,
            altGrShift: true
          }
        ],
        open: null
      },
      layouts: []
    }
    const selection = {
      source: 'github' as const,
      github: { repository: 'acme/lark', branch: 'main' },
      layout,
      keymap: km('A'),
      hostSnapshot
    }

    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor._hostRepoBaselineEncoded).not.toBeNull()

    editor.clearLoadedKeymap()
    expect(editor._handledDraftIdentityKey).toBeNull()
    expect(editor._hostRepoBaselineEncoded).toBeNull()

    await editor.selectKeyboard(selection)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')
    expect(editor._hostRepoBaselineEncoded).not.toBeNull()
    expect(editor.isHostRepoDirty).toBe(false)

    confirm.mockRestore()
    await deleteStoredDraft(identity)
  })

  it('deletes a stale clean IDB record without prompting', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, km('A'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm).not.toHaveBeenCalled()
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.isDirty).toBe(false)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('clears redo when a new edit follows undo', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    editor.undo()
    expect(editor.canRedo).toBe(true)

    editor.updateKeymap(km('X'))
    expect(editor.canRedo).toBe(false)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('X')
  })

  it('caps undo history at 50 steps', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('BASE')
    })

    for (let i = 1; i <= 51; i++) {
      editor.updateKeymap(km(`E${i}`))
    }

    for (let i = 0; i < 50; i++) {
      editor.undo()
    }

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('E1')
    expect(editor.canUndo).toBe(false)
  })

  it('surfaces clipboard load warnings in saveNotice', async () => {
    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      clipboardOriginalSource: 'bindings = <&kp A>;',
      warnings: ['clipboard_inferred_layout', 'clipboard_json_no_export_source']
    })

    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages).toEqual([
      'No info.json — using a flat rectangular board from the binding count. Paste info.json for the real layout.',
      'Loaded from keymap.json only — Copy .keymap will use the default ZMK template unless you also paste a .keymap under “Export source”.'
    ])
    expect(editor.saveNotice?.links).toEqual([
      {
        href: 'https://shield-wizard.genteure.com/',
        label: 'Create a physical layout in Shield Wizard'
      }
    ])
  })

  it('surfaces github inferred-layout warnings in saveNotice', async () => {
    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'lark'),
      warnings: ['github_inferred_layout']
    })

    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/No config\/info\.json/)
    expect(editor.saveNotice?.links?.[0]?.label).toMatch(/Shield Wizard/)
  })

  it('clears saveNotice on applyClipboardCopied so the export sheet owns notes', async () => {
    await editor.selectKeyboard({
      source: 'clipboard',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A', 'clipboard'),
      warnings: ['clipboard_inferred_layout']
    })
    expect(editor.saveNotice?.kind).toBe('warning')

    editor.updateKeymap(km('B', 'clipboard'))
    editor.applyClipboardCopied(km('B', 'clipboard'), {
      warnings: ['generated_default_template']
    })
    expect(editor.saveNotice).toBeNull()
    expect(editor.isDirty).toBe(false)
  })

  it('keeps dirty draft and Host languages when preserveSession retargets the branch', async () => {
    const { addHostLanguage } = await import('@keymap-editor/keymap-core')
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const topicId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'topic',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(topicId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    expect(editor.isDirty).toBe(true)
    expect(editor.hostLegend.columns.map(c => c.language)).toEqual(['en', 'ru'])

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'topic' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(editor.githubMeta).toEqual({ repository: 'acme/lark', branch: 'topic' })
    expect(editor.isDirty).toBe(true)
    expect(editor.draftKeymap?.layers[0][0]).toEqual({
      value: '&kp',
      params: [{ value: 'Z', params: [] }]
    })
    expect(editor.hostLegend.columns.map(c => c.language)).toEqual(['en', 'ru'])

    await deleteStoredDraft(mainId)
    await deleteStoredDraft(topicId)
  })

  it('keeps the in-memory draft when IndexedDB persist fails, then saves on retry', async () => {
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!

    const save = vi
      .spyOn(draftStorage, 'saveStoredDraft')
      .mockRejectedValueOnce(new Error('quota'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await editor.flushPendingPersist()

    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages).toEqual([
      'Could not save your draft locally. Changes may be lost if you close this tab.'
    ])
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')
    expect(editor.isDirty).toBe(true)
    expect(await loadStoredDraft(identity)).toBeNull()

    await editor.flushPendingPersist()

    expect(save).toHaveBeenCalledTimes(2)
    expect((await loadStoredDraft(identity))!.draftKeymap.layers[0][0].params[0].value).toBe(
      'M'
    )
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('M')

    save.mockRestore()
    warn.mockRestore()
  })

  it('warns when a stored draft shape passes but diffKeymaps throws', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    await saveStoredDraft(identity, { layers: [[{}]] } as unknown as ParsedKeymap)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await expect(
      editor.selectKeyboard({
        source: 'local',
        layout: [{ x: 0, y: 0, row: 0, col: 0 }],
        keymap: km('A')
      })
    ).resolves.toBeUndefined()

    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(editor.saveNotice?.kind).toBe('warning')
    expect(editor.saveNotice?.messages[0]).toMatch(/does not match the current keyboard layout/)
    expect(confirm).toHaveBeenCalled()

    confirm.mockRestore()
  })

  it('deletes a mismatched stored draft when Discard is confirmed', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })

    expect(confirm.mock.calls[0]?.[0]).toMatch(/Discard/)
    expect(await loadStoredDraft(identity)).toBeNull()

    confirm.mockRestore()
  })

  it('keeps a mismatched stored draft when Discard is cancelled and does not ask again', async () => {
    const identity = buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
    const fourKey = {
      keyboard: 'lark',
      layer_names: ['default'],
      layers: [
        Array.from({ length: 4 }, () => ({
          value: '&kp',
          params: [{ value: 'Z', params: [] }]
        }))
      ]
    } satisfies ParsedKeymap
    await saveStoredDraft(identity, fourKey)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const selection = {
      source: 'local' as const,
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    }

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('A')
    expect(await loadStoredDraft(identity)).not.toBeNull()

    await editor.selectKeyboard(selection)

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(await loadStoredDraft(identity)).not.toBeNull()

    confirm.mockRestore()
  })

  it('moves draft and host settings to the new GitHub branch on preserveSession', async () => {
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const featureId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'feature/x',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.hostAssemblies = [
      { id: 'asm-1', view: cloneHostLegendView(editor.hostLegend) }
    ]

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'feature/x' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(editor.githubMeta?.branch).toBe('feature/x')
    expect(await loadStoredDraft(mainId)).toBeNull()
    expect(
      (await loadStoredDraft(featureId))!.draftKeymap.layers[0][0].params[0].value
    ).toBe('Z')

    const nextLegend = await loadHostLegendView(
      hostLegendSettingId(draftIdentityKey(featureId))
    )
    expect(nextLegend?.columns.map(c => c.language)).toEqual(['en', 'ru'])
    const nextAssemblies = await loadHostAssemblies(
      hostAssembliesSettingId(draftIdentityKey(featureId))
    )
    expect(nextAssemblies).toHaveLength(1)
    expect(nextAssemblies[0]?.id).toBe('asm-1')

    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)
  })

  it('retargets githubMeta.branch when migrating the draft to IndexedDB fails', async () => {
    const mainId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'main',
      keyboard: 'lark'
    })!
    const featureId = buildDraftIdentity({
      source: 'github',
      repo: 'acme/lark',
      branch: 'feature/x',
      keyboard: 'lark'
    })!
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'main' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('Z'))

    // The switch first flushes the pending write; only the migration that follows fails.
    const save = vi
      .spyOn(draftStorage, 'saveStoredDraft')
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('quota'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await editor.selectKeyboard({
      source: 'github',
      github: { repository: 'acme/lark', branch: 'feature/x' },
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A'),
      preserveSession: true
    })

    expect(save).toHaveBeenCalledTimes(2)
    expect(editor.githubMeta).toEqual({ repository: 'acme/lark', branch: 'feature/x' })
    expect(editor.saveNotice?.kind).toBe('error')
    expect(editor.saveNotice?.messages).toEqual([
      'Could not save your draft locally. Changes may be lost if you close this tab.'
    ])
    expect(editor.draftKeymap!.layers[0][0].params[0].value).toBe('Z')

    save.mockRestore()
    warn.mockRestore()
    await deleteStoredDraft(mainId)
    await deleteStoredDraft(featureId)
  })

  it('clears the draft and persist timer when selectKeyboard receives a null keymap', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const save = vi.spyOn(draftStorage, 'saveStoredDraft')

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    expect(editor.canUndo).toBe(true)
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: null
    })

    expect(editor.draftKeymap).toBeNull()
    expect(editor.undoStack).toEqual([])
    expect(editor.canUndo).toBe(false)
    expect(vi.getTimerCount()).toBe(0)

    // The pending write is flushed once on the switch, never again by the timer.
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)

    save.mockRestore()
  })

  const larkId = () => buildDraftIdentity({ source: 'local', keyboard: 'lark' })!
  const storedValue = async () =>
    (await loadStoredDraft(larkId()))?.draftKeymap.layers[0][0].params[0].value

  async function editWithinDebounce() {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('A')
    })
    editor.updateKeymap(km('M'))
    await vi.advanceTimersByTimeAsync(100)
  }

  it('flushes a pending draft when switching keyboard within the debounce', async () => {
    await editWithinDebounce()
    await editor.selectKeyboard({
      source: 'local',
      layout: [{ x: 0, y: 0, row: 0, col: 0 }],
      keymap: km('B', 'other')
    })

    await vi.waitFor(async () => expect(await storedValue()).toBe('M'))
    expect(editor.draftKeymap!.keyboard).toBe('other')

    await deleteStoredDraft(buildDraftIdentity({ source: 'local', keyboard: 'other' })!)
  })

  it('flushes a pending draft on logout', async () => {
    await editWithinDebounce()
    editor.clearLoadedKeymap()

    expect(editor.draftKeymap).toBeNull()
    await vi.waitFor(async () => expect(await storedValue()).toBe('M'))
  })

  it('adds a failed flush to the notice already shown instead of replacing it', async () => {
    await editWithinDebounce()
    const save = vi.spyOn(draftStorage, 'saveStoredDraft').mockRejectedValue(new Error('quota'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    editor.saveNotice = { kind: 'warning', messages: ['Layout inferred'] }

    await editor.flushPendingPersist()
    await editor.flushPendingPersist()

    expect(editor.saveNotice).toEqual({
      kind: 'error',
      messages: ['Layout inferred', DRAFT_SAVE_FAILED],
      links: undefined
    })
    save.mockRestore()
    warn.mockRestore()
  })

  it('resetForTests drops a pending draft without writing', async () => {
    await editWithinDebounce()
    editor.resetForTests()
    await vi.advanceTimersByTimeAsync(500)

    expect(await loadStoredDraft(larkId())).toBeNull()
  })
})
