import { expect, test } from '@playwright/test'

const TOKEN = process.env.E2E_TOKEN ?? 'ci-token-1234'

async function login(page: import('@playwright/test').Page): Promise<void> {
  await page.goto('/')
  await page.getByPlaceholder('粘贴或输入口令').fill(TOKEN)
  await page.getByRole('button', { name: '进入' }).click()
  await expect(page.getByRole('heading', { name: '做一张图' })).toBeVisible()
}

test('图片：登录→提交→成品→历史', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  const prompt = `雨后的橘猫 ${Date.now()}`
  await page.getByPlaceholder(/想要什么画面/).fill(prompt)
  await page.getByRole('button', { name: /生成/ }).click()
  const card = page.locator('article').filter({ hasText: prompt }).first()
  await expect(card).toBeVisible()
  await expect(card.getByText('文本结果')).toBeVisible({ timeout: 40_000 })
  await card.getByRole('link', { name: prompt }).click()
  await expect(page.getByRole('link', { name: /下载/ })).toHaveAttribute('href', /download=1/)

  await page.getByRole('link', { name: '历史' }).first().click()
  await expect(page.locator('article').filter({ hasText: prompt })).toBeVisible()
})

test('视频：首帧提交出片', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await page.goto('/video')
  const prompt = `她抬头看向镜头 ${Date.now()}`
  await page.getByPlaceholder(/描述镜头/).fill(prompt)
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'frame.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
  })
  await expect(page.locator('main form img').first()).toBeVisible()
  await page.getByRole('button', { name: /生成/ }).click()
  const card = page.locator('article').filter({ hasText: prompt }).first()
  await expect(card.getByText('文本结果')).toBeVisible({ timeout: 40_000 })
})

test('放大：成功后有下载', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await page.goto('/upscale')
  const before = await page.locator('article').count()
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'in.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    )
  })
  await expect(page.locator('main form img').first()).toBeVisible()
  await page.getByRole('button', { name: '让画质变清晰' }).click()
  await expect(page.locator('article')).toHaveCount(before + 1, { timeout: 40_000 })
  await expect(page.locator('article').first().getByText('文本结果')).toBeVisible({ timeout: 40_000 })
})

test('退出后回到口令页', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await login(page)
  await page.getByRole('button', { name: '退出登录' }).click()
  await expect(page.getByPlaceholder('粘贴或输入口令')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('studio-token'))).toBeNull()
})
