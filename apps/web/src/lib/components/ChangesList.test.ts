import type { ParsedKeymap } from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editor } from '../editor.svelte.js'
import ChangesList from './ChangesList.svelte'

const esc = { value: '&kp', params: [{ value: 'ESC', params: [] }] }
const a = { value: '&kp', params: [{ value: 'A', params: [] }] }
const b = { value: '&kp', params: [{ value: 'B', params: [] }] }

function seed(): ParsedKeymap {
  const keymap: ParsedKeymap = {
    layer_names: ['Base', 'Nav'],
    layers: [[a], [a]],
    combos: [{ id: 'combo_esc', keyPositions: [0, 1], binding: esc }]
  }
  editor.layout = [{ x: 0, y: 0, row: 0, col: 0 }]
  editor.baselineKeymap = structuredClone(keymap)
  editor.draftKeymap = structuredClone(keymap)
  return keymap
}

describe('ChangesList', () => {
  let target: HTMLDivElement
  let view: ReturnType<typeof mount> | undefined

  beforeEach(() => {
    editor.resetForTests()
    target = document.createElement('div')
    document.body.appendChild(target)
  })

  afterEach(() => {
    if (view) unmount(view)
    view = undefined
    target.remove()
    editor.resetForTests()
  })

  function open() {
    view = mount(ChangesList, { target })
    flushSync()
  }

  function items() {
    return [...target.querySelectorAll('li')].map(li => li.textContent)
  }

  it('lists a renamed layer and a changed combo, not key bindings', () => {
    const km = seed()
    editor.updateKeymap({
      ...km,
      layer_names: ['Base', 'Navigation'],
      layers: [[b], [a]],
      combos: [
        {
          id: 'combo_esc',
          keyPositions: [0, 1],
          binding: esc,
          timeoutMs: 30,
          layers: [0],
          slowRelease: true
        }
      ]
    })
    open()
    expect(items()).toEqual([
      'Layer 1 renamed: Nav → Navigation',
      'Combo combo_esc: [0 1] &kp ESC all → [0 1] &kp ESC 30ms L0 slow'
    ])
  })

  it('says so when only key bindings changed', () => {
    const km = seed()
    editor.updateKeymap({ ...km, layers: [[b], [a]] })
    open()
    expect(items()).toEqual([])
    expect(target.textContent).toContain('Only key bindings changed.')
  })

  it('closes the view with Back to editing and with Escape', () => {
    seed()
    open()
    const back = [...target.querySelectorAll('button')].find(
      el => el.textContent?.trim() === 'Back to editing'
    )
    if (!back) throw new Error('missing Back to editing')

    editor.changesView = true
    back.click()
    flushSync()
    expect(editor.changesView).toBe(false)

    editor.changesView = true
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    flushSync()
    expect(editor.changesView).toBe(false)
  })
})
