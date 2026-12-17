import { addHostLanguage } from '@keymap-editor/keymap-core'
import { flushSync, mount, unmount } from 'svelte'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editor } from '../editor.svelte.js'
import HostLegendView from './HostLegendView.svelte'

describe('HostLegendView', () => {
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

  function mountView() {
    view = mount(HostLegendView, { target })
    flushSync()
  }

  function button(label: string): HTMLButtonElement {
    const found = target.querySelector(`button[aria-label="${label}"]`)
    if (!(found instanceof HTMLButtonElement)) throw new Error(`missing ${label}`)
    return found
  }

  it('hides stack until a third language and hides the difference marks', () => {
    mountView()

    expect(target.querySelector('button[aria-label="Stack languages"]')).toBeNull()

    const highlight = button('Highlight symbol differences')
    expect(highlight.disabled).toBe(true)
    expect(highlight.title).toBe(
      'Highlight symbol differences. Draw two host languages on the key first.'
    )
    expect(target.querySelector('.moved')).toBeNull()
    expect(highlight.querySelector('.view-label')?.textContent).toBe('Differences')
  })

  it('labels both modes and shows difference samples under the toggle', () => {
    editor.hostLegend = addHostLanguage(editor.hostLegend, 'ru')
    editor.symbolAlignOn = true
    mountView()

    const highlight = button('Highlight symbol differences')
    expect(highlight.disabled).toBe(false)
    expect(highlight.title).toBe(
      'Highlight symbol differences between the languages on the key'
    )
    expect(highlight.querySelector('.view-label')?.textContent).toBe('Differences')
    const slot = highlight.nextElementSibling
    expect(slot).toBeInstanceOf(HTMLElement)
    expect(slot?.classList.contains('align-slot')).toBe(true)
    expect(slot?.classList.contains('on')).toBe(true)
    expect(
      target.querySelector('.sample .moved')?.closest('.sample')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toBe('position')
    expect(
      target.querySelector('.sample .basic')?.closest('.sample')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toBe('basic')
    expect(
      target.querySelector('.sample .win')?.closest('.sample')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toBe('Win AltGr')
    expect(target.querySelector('button[aria-label="Stack languages"]')).toBeNull()
  })

  it('turns stacking on when a third language is present', () => {
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    mountView()

    const stack = button('Stack languages')
    expect(stack.disabled).toBe(false)
    expect(stack.title).toMatch(/own row on the key/)
    stack.click()
    flushSync()
    expect(editor.multilangView).toBe(true)
    expect(stack.getAttribute('aria-pressed')).toBe('true')
  })

  it('removes stack again when a language is dropped', () => {
    const two = addHostLanguage(editor.hostLegend, 'ru')
    editor.hostLegend = addHostLanguage(two, 'uk')
    editor.multilangView = true
    mountView()
    expect(editor.multilangViewOn).toBe(true)
    button('Stack languages')

    editor.hostLegend = two
    flushSync()
    expect(target.querySelector('button[aria-label="Stack languages"]')).toBeNull()
    expect(editor.multilangViewOn).toBe(false)
  })

  it('toggles layer color wash off by default and on when pressed', () => {
    mountView()

    const tones = button('Layer colors')
    expect(editor.layerTonesOn).toBe(false)
    expect(tones.getAttribute('aria-pressed')).toBe('false')
    expect(tones.classList.contains('on')).toBe(false)
    expect(tones.title).toMatch(/soft wash/)

    tones.click()
    flushSync()
    expect(editor.layerTonesOn).toBe(true)
    expect(tones.getAttribute('aria-pressed')).toBe('true')
    expect(tones.classList.contains('on')).toBe(true)
  })

  it('starts the view toggles at Differences below three languages', () => {
    mountView()
    const modes = [...target.querySelectorAll('.view-toggle')]
    expect(modes[0]?.getAttribute('aria-label')).toBe('Highlight symbol differences')
  })

  it('orders the view toggles', () => {
    editor.hostLegend = addHostLanguage(addHostLanguage(editor.hostLegend, 'ru'), 'uk')
    mountView()
    const modes = [...target.querySelectorAll('.view-toggle')]
    expect(modes.map(el => el.getAttribute('aria-label'))).toEqual([
      'Stack languages',
      'Highlight symbol differences',
      'Layer colors',
      'Edit ZMK combos: pick key positions on the board'
    ])
  })

  it('toggles combo mode from the Combos control', () => {
    mountView()
    const combos = button('Edit ZMK combos: pick key positions on the board')
    expect(combos.querySelector('.view-label')?.textContent).toBe('Combos')
    expect(combos.getAttribute('aria-pressed')).toBe('false')

    combos.click()
    flushSync()
    expect(editor.comboMode).toBe(true)
    expect(combos.getAttribute('aria-label')).toBe('Exit combo editing')
    expect(combos.getAttribute('aria-pressed')).toBe('true')
  })
})
