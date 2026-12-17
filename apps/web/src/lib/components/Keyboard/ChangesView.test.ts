import type { KeyBindingNode, ParsedKeymap } from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editor } from '../../editor.svelte.js'
import Harness from './KeyboardHarness.svelte'

const kp = (code: string): KeyBindingNode => ({
  value: '&kp',
  params: [{ value: code, params: [] }]
})

const threeLayers = (): ParsedKeymap => ({
  layer_names: ['Base', 'Nav', 'Sym'],
  layers: [
    [kp('A'), kp('B')],
    [kp('C'), kp('D')],
    [kp('E'), kp('F')]
  ]
})

describe('Changes view on the board', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    editor.resetForTests()
    target = document.createElement('div')
    document.body.appendChild(target)
    const modalRoot = document.createElement('div')
    modalRoot.id = 'modal-root'
    target.appendChild(modalRoot)
    view = mount(Harness, { target, props: { initialKeymap: threeLayers() } })
    flushSync()
    editor.baselineKeymap = threeLayers()
    const next = threeLayers()
    next.layers[2][0] = kp('Z')
    editor.updateKeymap(next)
    flushSync()
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    editor.resetForTests()
  })

  const slot = (key: number, layer: number) =>
    target.querySelectorAll('.key')[key]?.querySelector(`.layer-slot[data-layer="${layer}"]`)

  const editDialog = () =>
    document.querySelector('[role=dialog][aria-label="Edit key"]')

  it('shows the old and new binding of the changed key and counts it on the layer row', () => {
    editor.layerView = { shown: [0], layer0Raw: false }
    flushSync()
    expect(slot(0, 2)).toBeNull()

    editor.toggleChangesView()
    flushSync()

    expect(editor.changesViewOn).toBe(true)
    const changed = slot(0, 2)
    expect(changed?.classList.contains('changed')).toBe(true)
    expect(changed?.classList.contains('unpublished')).toBe(false)
    expect(changed?.querySelector('s.change-before')?.textContent).toBe('&kp E')
    expect(changed?.querySelector('.change-after')?.textContent).toBe('&kp Z')
    expect(changed?.getAttribute('title')).toBe('&kp E → &kp Z')

    expect(slot(1, 2)?.classList.contains('unchanged')).toBe(true)
    expect(slot(1, 2)?.querySelector('.change-pair')).toBeNull()
    expect(slot(0, 0)).toBeNull()

    const row = (layer: number) =>
      target.querySelector(`.legend-panel tr[data-layer="${layer}"]`)
    expect(row(2)?.querySelector('.changed-count')?.textContent).toBe('1')
    expect(row(0)).toBeInstanceOf(HTMLElement)
    expect(row(0)?.querySelector('.changed-count')).toBeNull()
    expect(row(1)?.querySelector('.changed-count')).toBeNull()
  })

  it('leaves the view when undo makes the keymap clean', () => {
    editor.toggleChangesView()
    flushSync()
    expect(target.querySelector('.change-pair')).toBeInstanceOf(HTMLElement)

    editor.undo()
    flushSync()

    expect(editor.isDirty).toBe(false)
    expect(editor.changesViewOn).toBe(false)
    expect(target.querySelector('.change-pair')).toBeNull()
  })

  it('turns the view off when the draft is discarded or written', async () => {
    editor.toggleChangesView()
    await editor.discardDraft()
    expect(editor.changesView).toBe(false)

    const next = threeLayers()
    next.layers[2][0] = kp('Z')
    editor.updateKeymap(next)
    editor.toggleChangesView()
    editor.applyPublished(next, undefined, next)
    expect(editor.changesView).toBe(false)
  })

  it('stays closed when an edit or redo makes the keymap dirty again', () => {
    editor.toggleChangesView()
    editor.undo()
    expect(editor.changesViewOn).toBe(false)

    editor.redo()
    expect(editor.isDirty).toBe(true)
    expect(editor.changesViewOn).toBe(false)

    editor.toggleChangesView()
    editor.undo()
    const next = threeLayers()
    next.layers[1][0] = kp('Y')
    editor.updateKeymap(next)
    expect(editor.isDirty).toBe(true)
    expect(editor.changesViewOn).toBe(false)
  })

  it('stays closed when an undo past a clean step makes the keymap dirty again', () => {
    editor.updateKeymap(threeLayers())
    const next = threeLayers()
    next.layers[1][0] = kp('Y')
    editor.updateKeymap(next)
    editor.toggleChangesView()
    editor.undo()
    expect(editor.isDirty).toBe(false)

    editor.undo()
    expect(editor.isDirty).toBe(true)
    expect(editor.changesViewOn).toBe(false)
  })

  it('makes the legend read-only while open', () => {
    editor.toggleChangesView()
    flushSync()
    const panel = target.querySelector('.legend-panel') as HTMLElement
    expect(panel.querySelector('button.layer-name')).toBeNull()
    expect(panel.querySelector('.delete')).toBeNull()
    expect(panel.querySelector('.add-layer')).toBeNull()
    expect(panel.querySelector('.add-when')).toBeNull()
    expect(panel.querySelector('[aria-label^="Show "], [aria-label^="Hide "]')).toBeNull()
    expect(panel.querySelector('.changed-count')?.textContent).toBe('1')
  })

  it('keeps keys read-only while open', () => {
    editor.toggleChangesView()
    flushSync()
    ;(slot(0, 2) as HTMLElement).click()
    flushSync()
    expect(editDialog()).toBeNull()

    editor.toggleChangesView()
    flushSync()
    ;(slot(0, 0) as HTMLElement).click()
    flushSync()
    expect(editDialog()).toBeInstanceOf(HTMLElement)
  })
})
