import { expect, type Page, test } from '@playwright/test'
import { editKey, openSource, pickHostCatalogGlyph, readDraftCount } from './helpers'

const DRAFT_CONFIRM_PREFIX = 'An unpublished draft was saved in this browser'
const CORNE_E = '.key[data-label="E"]'
const LARK_E = '.key[data-label="2,3"]'
const NEW_KEYCODE = 'F13'
const HOST_GLYPH = 'α'
const HOST_GLYPH_LABEL = 'α Greek_alpha'

async function skipCoachAndGoto(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('coachTourDone', '1')
  })
  await page.goto('/')
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
    'Demo keyboard: Corne'
  )
}

async function chooseDemo(page: Page, name: string) {
  await openSource(page, 'Demo')
  await page.getByRole('option', { name: new RegExp(`^${name}\\b`) }).click()
  await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
    `Demo keyboard: ${name}`
  )
}

test.describe('Demo source', () => {
  test('fresh visit loads the catalog default and can close the coach tour', async ({
    page
  }) => {
    await page.goto('/')
    await expect(page.getByTestId('source-menu-trigger')).toHaveAccessibleName(
      'Demo keyboard: Corne'
    )
    await expect(page.getByText('Demo — not saved to a repo')).toBeVisible()
    const tour = page.getByRole('dialog', { name: 'Edit a key' })
    await expect(tour).toBeVisible()
    await tour.getByRole('button', { name: 'Skip' }).click()
    await expect(tour).toBeHidden()
  })

  test('applies Key.css so keys are positioned absolutely', async ({ page }) => {
    await skipCoachAndGoto(page)
    const key = page.locator('.keyboard-canvas .key').first()
    await expect(key).toBeVisible()
    await expect
      .poll(() => key.evaluate(el => getComputedStyle(el).position))
      .toBe('absolute')
  })

  test('reload restore keeps an edit; Discard then reload has no prompt', async ({
    page
  }) => {
    await skipCoachAndGoto(page)
    const eKey = page.locator(CORNE_E)
    await editKey(
      page,
      eKey.getByRole('button', { name: '&kp E, layer 0' }),
      NEW_KEYCODE
    )
    await expect(
      eKey.getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })
    ).toBeVisible()
    await expect.poll(() => readDraftCount(page)).toBeGreaterThan(0)

    const restorePrompt = page.waitForEvent('dialog')
    await page.reload()
    const restore = await restorePrompt
    expect(restore.message().startsWith(DRAFT_CONFIRM_PREFIX)).toBeTruthy()
    await restore.accept()
    await expect(
      page
        .locator(CORNE_E)
        .getByRole('button', { name: `&kp ${NEW_KEYCODE}, layer 0` })
    ).toBeVisible()

    const discardPrompt = page.waitForEvent('dialog')
    await page.reload()
    const discard = await discardPrompt
    expect(discard.message().startsWith(DRAFT_CONFIRM_PREFIX)).toBeTruthy()
    await discard.dismiss()
    await expect(
      page.locator(CORNE_E).getByRole('button', { name: '&kp E, layer 0' })
    ).toBeVisible()
    await expect.poll(() => readDraftCount(page)).toBe(0)

    const prompts: string[] = []
    page.on('dialog', dialog => {
      prompts.push(dialog.message())
      void dialog.dismiss()
    })
    await page.reload()
    await expect(
      page.locator(CORNE_E).getByRole('button', { name: '&kp E, layer 0' })
    ).toBeVisible()
    expect(prompts).toEqual([])
  })

  test('host layout edits persist when switching demo and back', async ({
    page
  }) => {
    await skipCoachAndGoto(page)
    await chooseDemo(page, 'Lark')

    const key = page.locator(LARK_E)
    const layer0 = key.getByRole('button', { name: '&kp E, layer 0' })
    await expect(layer0).toBeVisible()
    await expect(key.locator('.keycap')).not.toContainText(HOST_GLYPH)

    await pickHostCatalogGlyph(page, layer0, HOST_GLYPH_LABEL)
    await expect(key.locator('.keycap')).toContainText(HOST_GLYPH)

    await chooseDemo(page, 'Corne')
    await expect(page.locator(CORNE_E)).toBeVisible()

    await chooseDemo(page, 'Lark')
    await expect(page.locator(LARK_E).locator('.keycap')).toContainText(HOST_GLYPH)
  })
})
