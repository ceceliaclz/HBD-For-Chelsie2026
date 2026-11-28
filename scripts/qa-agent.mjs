// A look at the live site, the way 兔子 would open it. Read-only: it changes
// no dates, adds no photos, removes nothing.
//
//   node scripts/qa-agent.mjs [url]
//   CHROME_PATH=/path/to/chrome node scripts/qa-agent.mjs
//
// For the full walk-through of every feature (against a local stand-in for
// the cloud), run `node scripts/qa-local.mjs`.
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'https://ceceliaclz.github.io/HBD-For-Chelsie2026/'
const root = base.endsWith('/') ? base : `${base}/`
const failures = []

function note(name, ok, detail) {
  const line = `${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`
  console.log(line)
  if (!ok) failures.push(line)
}

const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' })

try {
  // 兔子's link, on a phone that has never opened the site.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`${root}?as=rabbit&qa=${Date.now()}`)
  const opened = await page.waitForSelector('.home', { timeout: 20000 }).then(() => true, () => false)
  note('兔子链接打开共用地图', opened)
  if (opened) {
    await page.waitForFunction(() => document.querySelectorAll('.pin').length >= 12, null, { timeout: 15000 }).catch(() => {})
    const pins = await page.locator('.pin').count()
    note('至少 12 个地方都在', pins >= 12, `${pins} 个标记`)
    const text = await page.evaluate(() => document.body.innerText)
    for (const expected of ['洛杉矶', '拉斯维加斯', '旧金山', '阿鲁沙', '大阪', '2026.10.4', '2026.10.1', '2026.9.25', '2026.5.1', '2025.8.22']) {
      note(`能看到 ${expected}`, text.includes(expected))
    }
    const hulun = page.locator('.pin', { hasText: '呼伦贝尔' })
    note('呼伦贝尔没有编造日期', (await hulun.count()) === 1 && (await hulun.locator('.pin__date').count()) === 0)
    note('没有一直转的加载页', (await page.locator('.loading-line').count()) === 0)

    await page.locator('.pin__name', { hasText: '洛杉矶' }).dispatchEvent('click')
    const dialog = page.getByRole('dialog', { name: '洛杉矶' })
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    const date = await dialog.locator('input[type=date]').inputValue().catch(() => '')
    note('洛杉矶日期可以打开且仍是 2026-10-04', date === '2026-10-04', date || '没打开')
    note('有添加照片的入口', (await dialog.locator('input[type=file]').count()) === 1)
    await page.keyboard.press('Escape')
  }
  note('页面没有报错', errors.length === 0, errors[0])
  await context.close()

  // Anyone else, opening the plain address for the first time.
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const cover = await fresh.newPage()
  await cover.goto(`${root}?qa=${Date.now()}`)
  const hasCover = await cover.waitForSelector('.page', { timeout: 15000 }).then(() => true, () => false)
  const coverText = hasCover ? await cover.evaluate(() => document.body.innerText) : ''
  note('新访客看到的是自己的封面，不是那张共用地图', hasCover && coverText.includes('把我们去过的地方') && coverText.includes('开始点亮'))
  const bg = hasCover ? await cover.evaluate(() => getComputedStyle(document.body).backgroundColor) : ''
  note('封面是手账纸色', bg === 'rgb(243, 234, 223)', bg || '没有封面')
  await fresh.close()
} finally {
  await browser.close()
}

if (failures.length) {
  console.log(`\n没通过 ${failures.length} 项`)
  process.exit(1)
}
console.log('\n全部通过')
