import { flushSync, mount, unmount } from 'svelte'
import { expect, it } from 'vitest'
import DecodeSessionBar from './DecodeSessionBar.svelte'

it('says Cancel restores the layout, not that edits are already saved', () => {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const view = mount(DecodeSessionBar, { target })
  flushSync()
  const title = target.querySelector('[data-host-cancel]')?.getAttribute('title') ?? ''
  expect(title).toMatch(/restore/i)
  expect(title).not.toMatch(/already saved/)
  unmount(view)
  target.remove()
})
