// The whole product, used by hand the way two people would — against a local
// stand-in for the cloud, so nothing real is touched.
//
//   node scripts/qa-local.mjs            (uses the Chrome installed on this computer)
//   CHROME_PATH=/path/to/chrome node scripts/qa-local.mjs
//
// It builds the site, serves it like GitHub Pages, opens phones for 兔子, 啾啾
// and for brand-new users, and checks: the old links and the twelve places,
// editing, photos, undo, removal, syncing between two phones, invites,
// offline, the keepsake card, footprint playback, and the motion basics.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createMockCloud, sharedBookSeed } from './mock-cloud.mjs'
import { servePages } from './serve-pages.mjs'

// `private` is the cloud after supabase/01 + 02 have been run (maps are private,
// photos sync); `open` is the cloud as it was first set up. The site must work on both.
const MODE = process.argv[2] === 'open' ? 'open' : 'private'
const PRIVATE = MODE === 'private'
console.log(`— ${MODE} cloud —`)
const cloud = createMockCloud({ privateApi: PRIVATE, locked: PRIVATE, words: PRIVATE })
cloud.seed(sharedBookSeed())
const CLOUD = `http://127.0.0.1:${await cloud.listen()}`

const outDir = mkdtempSync(join(tmpdir(), 'couple-map-qa-'))
const build = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', outDir, '--logLevel', 'error'], {
  stdio: 'inherit',
  env: { ...process.env, DISABLE_PWA: '1', VITE_SUPABASE_URL: CLOUD, VITE_SUPABASE_ANON_KEY: 'local-test-key' },
})
if (build.status !== 0) process.exit(build.status ?? 1)
const pages = await servePages(outDir)
const URL = pages.url

const fails = []
const ok = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${String(detail).replace(/\s+/g, ' ')}` : ''}`)
  if (!pass) fails.push(name)
}
const dump = async () => (await (await fetch(`${CLOUD}/__dump`)).json()).db
const cfg = (config) => fetch(`${CLOUD}/__config`, { method: 'POST', body: JSON.stringify(config) })
const shot = async () => {}

// A JPEG header carrying an EXIF "taken on" date.
function jpegWithExif(date) {
  const text = `${date}\0`
  const t = Buffer.alloc(44 + text.length)
  t.writeUInt16BE(0x4949, 0); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4)
  t.writeUInt16LE(1, 8); t.writeUInt16LE(0x8769, 10); t.writeUInt16LE(4, 12); t.writeUInt32LE(1, 14); t.writeUInt32LE(26, 18)
  t.writeUInt16LE(1, 26); t.writeUInt16LE(0x9003, 28); t.writeUInt16LE(2, 30); t.writeUInt32LE(text.length, 32); t.writeUInt32LE(44, 36); t.write(text, 44, 'latin1')
  const head = Buffer.alloc(12)
  head.writeUInt16BE(0xffd8, 0); head.writeUInt16BE(0xffe1, 2); head.writeUInt16BE(2 + 6 + t.length, 4); head.write('Exif\0\0', 6, 'latin1')
  return { head, tiff: t }
}

const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH }
  : { channel: 'chrome' })
const mk = async (opts = {}) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, ...opts })
  const page = await context.newPage()
  page.on('pageerror', (error) => { console.log('PAGE ERROR', error.message); fails.push(`page error: ${error.message}`) })
  return page
}

try {
// ---------- legacy links
const rabbit=await mk()
// The retired shortcut opens nothing: a fresh phone with ?as=rabbit is just a new visitor.
await rabbit.goto(URL+'?as=rabbit'); await rabbit.waitForTimeout(1500)
ok('旧的 ?as= 链接不再进任何人的地图', (await rabbit.locator('.home').count())===0 && (await rabbit.evaluate(()=>document.body.innerText)).includes('开始点亮'))
const enter=async(page,role)=>{ await page.goto(URL+'?join=X5MPHP'); await page.locator(`.seat[data-visitor="${role}"]`).click(); await page.waitForSelector('.home'); await page.waitForTimeout(1200) }
await enter(rabbit,'rabbit')
let text=await rabbit.evaluate(()=>document.body.innerText)
ok('兔子旧链接进入共享地图', (await rabbit.locator('.pin').count())===12, (await rabbit.locator('.pin').count())+' pins')
ok('抬头是 兔子 ♥ 啾啾', (await rabbit.locator('.party').getAttribute('aria-label'))==='兔子 和 啾啾' && text.includes('一起走过的地方'))
for(const d of ['2026.10.4','2026.10.1','2026.9.25','2026.5.1','2025.8.22']) ok('日期在 '+d, (await rabbit.locator('.pin__date',{hasText:d}).count())>=1)
ok('没有邀请提示(两人都在)', (await rabbit.locator('.chip--invite').isVisible())===false)
const dog=await mk()
await enter(dog,'dog')
ok('啾啾旧链接进入共享地图', (await dog.locator('.pin').count())===12)
let db=await dump()
ok('云端仍是 12 个地点、2 个成员、同两个 member id', db.places.filter(p=>p.book_id.startsWith('f2ff')).length===12 && db.members.length===2 && db.members.some(m=>m.id.startsWith('a149'))&&db.members.some(m=>m.id.startsWith('803a')))
ok('云端 marker_pack 未被改写', db.couple_books[0].marker_pack==='stars')

// ---------- place sheet: date edit persists & syncs
await rabbit.locator('.pin__name',{hasText:'贵阳'}).dispatchEvent('click'); await rabbit.waitForTimeout(500)
ok('地点面板打开', await rabbit.getByRole('dialog',{name:'贵阳'}).isVisible())
await rabbit.locator('input[type=date]').fill('2024-05-02'); await rabbit.waitForTimeout(1500)
db=await dump(); ok('改日期同步到云端', db.places.find(p=>p.name==='贵阳').visited_on==='2024-05-02')
// visitor change downgrade
await rabbit.getByRole('radio',{name:/兔子/}).click(); await rabbit.waitForTimeout(1500)
db=await dump(); ok('谁去过可以从一起改成个人', db.places.find(p=>p.name==='贵阳').visitor==='rabbit')
await rabbit.getByRole('radio',{name:/一起/}).click(); await rabbit.waitForTimeout(1200)
// photos with EXIF date into a place without date
await rabbit.getByRole('button',{name:'关闭'}).click(); await rabbit.waitForTimeout(400)
await rabbit.locator('.pin__name',{hasText:'南京'}).dispatchEvent('click'); await rabbit.waitForTimeout(500)
const realJpeg = await rabbit.evaluate(async()=>{const c=document.createElement('canvas');c.width=40;c.height=30;const x=c.getContext('2d');x.fillStyle='#e25d4a';x.fillRect(0,0,40,30);const b=await new Promise(r=>c.toBlob(r,'image/jpeg',.8));return Array.from(new Uint8Array(await b.arrayBuffer()))})
const {head,tiff}=jpegWithExif('2023:04:05 10:00:00')
const bytes=Buffer.concat([head,tiff,Buffer.from(realJpeg).subarray(2)])
await rabbit.locator('input[type=file]').setInputFiles([{name:'a.jpg',mimeType:'image/jpeg',buffer:bytes},{name:'b.jpg',mimeType:'image/jpeg',buffer:Buffer.from(realJpeg)}])
await rabbit.waitForTimeout(900)
ok('照片选完直接加入', (await rabbit.locator('.photos__item').count())===2)
ok('加完照片不弹提示', (await rabbit.locator('.toast').count())===0)
ok('照片下面有“传好啦”', await rabbit.getByRole('button',{name:'传好啦'}).isVisible())
ok('日期输入已填', (await rabbit.locator('input[type=date]').inputValue())==='2023-04-05')
await rabbit.getByRole('button',{name:'移除第 1 张照片'}).click(); await rabbit.waitForTimeout(400); await rabbit.getByRole('button',{name:'移除第 1 张照片'}).click(); await rabbit.waitForTimeout(600)
ok('照片可以一张张移走', (await rabbit.locator('.photos__item').count())===0)
await rabbit.locator('input[type=file]').setInputFiles([{name:'b.jpg',mimeType:'image/jpeg',buffer:Buffer.from(realJpeg)},{name:'c.jpg',mimeType:'image/jpeg',buffer:Buffer.from(realJpeg)}])
await rabbit.waitForTimeout(700)
await rabbit.getByRole('button',{name:'移除第 1 张照片'}).click(); await rabbit.waitForTimeout(500)
ok('可以移走一张照片', (await rabbit.locator('.photos__item').count())===1)
await rabbit.getByRole('button',{name:'传好啦'}).click(); await rabbit.waitForTimeout(500)
ok('地图标记变成照片', (await rabbit.locator('.pin--photo').count())===1)
db=await dump(); ok('数据库里不存照片本体', !JSON.stringify(db).includes('data:image'))
if (PRIVATE) {
  await rabbit.waitForTimeout(1500)
  ok('照片已传到云端存储', cloud.files.size === 1 && cloud.db.place_photos.filter((row) => !row.removed).length === 1, `${cloud.files.size} 个文件`)
  ok('撤销和移走的照片都已从云端撤下', cloud.db.place_photos.filter((row) => row.removed).every((row) => !cloud.files.has(row.path)))
  await dog.evaluate(()=>window.dispatchEvent(new Event('focus'))); await dog.waitForTimeout(2000)
  ok('另一台手机收到了照片', (await dog.locator('.pin--photo').count())===1)
  await dog.locator('.pin__name',{hasText:'南京'}).dispatchEvent('click'); await dog.waitForTimeout(500)
  ok('照片旁写明 TA 也能看到', (await dog.locator('.sheet').innerText()).includes('TA 也能看到'))
  await dog.getByRole('button',{name:'移除第 1 张照片'}).click(); await dog.waitForTimeout(1800)
  ok('对方移走照片后云端同步', cloud.db.place_photos.every((row) => row.removed) && cloud.files.size === 0)
  await dog.getByRole('button',{name:'撤销'}).click(); await dog.waitForTimeout(2200)
  ok('撤销后照片重新传上去', cloud.files.size === 1, `${cloud.files.size} 个文件`)
  await dog.getByRole('button',{name:'关闭'}).click(); await dog.waitForTimeout(300)
  await rabbit.evaluate(()=>window.dispatchEvent(new Event('focus'))); await rabbit.waitForTimeout(2500)
  ok('自己这边照片仍是 1 张', (await rabbit.locator('.pin--photo').count())===1)
  const direct = await fetch(`${CLOUD}/rest/v1/places?select=*`)
  ok('绕过函数直接读表被拒绝', direct.status === 403)
} else {
  ok('旧云端上照片不上传', cloud.files.size === 0)
}

// ---------- remove with undo + tombstone to other phone
await rabbit.locator('.pin__name',{hasText:'马尼拉'}).dispatchEvent('click'); await rabbit.waitForTimeout(500)
await rabbit.getByRole('button',{name:'从地图上移除'}).click(); await rabbit.waitForTimeout(1500)
ok('移除后标记消失', (await rabbit.locator('.pin').count())===11)
ok('统计随之变化', (await rabbit.locator('.tally').innerText()).replace(/\s+/g,'').includes('4国'), await rabbit.locator('.tally').innerText())
db=await dump(); ok('云端留下墓碑', db.places.find(p=>p.name==='马尼拉').status==='removed')
await dog.evaluate(()=>window.dispatchEvent(new Event('focus'))); await dog.waitForTimeout(1500)
ok('另一台手机也移除了', (await dog.locator('.pin').count())===11)
await rabbit.getByRole('button',{name:'撤销'}).click(); await rabbit.waitForTimeout(1500)
ok('撤销后回来', (await rabbit.locator('.pin').count())===12)
await dog.evaluate(()=>window.dispatchEvent(new Event('focus'))); await dog.waitForTimeout(1500)
ok('另一台手机也回来', (await dog.locator('.pin').count())===12)

// ---------- add on one phone -> news on the other, map does not move
const before=await dog.evaluate(()=>document.querySelector('.pin-anchor').style.transform)
await rabbit.getByRole('button',{name:'点亮新地方'}).click(); await rabbit.waitForTimeout(400)
await rabbit.getByLabel('搜城市或国家').fill('巴黎'); await rabbit.waitForTimeout(200)
await rabbit.getByRole('button',{name:'点亮 巴黎'}).click(); await rabbit.waitForTimeout(900)
ok('点亮后弹出明信片，不再另弹提示', (await rabbit.locator('.postcard').innerText()).includes('巴黎') && (await rabbit.locator('.toast').count())===0, await rabbit.locator('.postcard').innerText().catch(()=>'none'))
await rabbit.waitForTimeout(900)
await dog.evaluate(()=>window.dispatchEvent(new Event('focus'))); await dog.waitForTimeout(1500)
ok('对方收到新地点提示', (await dog.locator('.toast').innerText().catch(()=>'')).includes('兔子 点亮了 巴黎'), await dog.locator('.toast').innerText().catch(()=>'none'))
ok('对方地图没有被移动', before===await dog.evaluate(()=>document.querySelector('.pin-anchor').style.transform))
ok('对方看到 13 个标记', (await dog.locator('.pin').count())===13)
// filter chips appear only when >1 kinds
ok('只有一种归属时不出现筛选', (await rabbit.locator('.chips').isVisible())===false)
await rabbit.getByRole('button',{name:'点亮新地方'}).click(); await rabbit.waitForTimeout(400)
await rabbit.getByLabel('搜城市或国家').fill('伦敦'); await rabbit.getByRole('radio',{name:/兔子/}).click()
await rabbit.getByRole('button',{name:'点亮 伦敦'}).click(); await rabbit.waitForTimeout(1500)
ok('有两种归属后出现筛选', await rabbit.locator('.chips').isVisible())
await rabbit.locator('.chips .chip',{hasText:'兔子'}).click(); await rabbit.waitForTimeout(600)
ok('筛选后只剩 1 个标记', (await rabbit.locator('.pin:not(.pin--off)').count())===1)
await rabbit.locator('.chips .chip',{hasText:'全部'}).click(); await rabbit.waitForTimeout(500)

// ---------- sheet: drag down to dismiss, and interrupt
await rabbit.getByRole('button',{name:'设置和邀请'}).click(); await rabbit.waitForTimeout(500)
const hb=await rabbit.locator('.sheet__header').boundingBox()
await rabbit.mouse.move(hb.x+100,hb.y+12); await rabbit.mouse.down(); await rabbit.mouse.move(hb.x+100,hb.y+80,{steps:4})
const mid=await rabbit.evaluate(()=>getComputedStyle(document.querySelector('.sheet')).transform)
ok('拖动时面板跟手', /matrix\(1, 0, 0, 1, 0, 6[0-9]/.test(mid), mid)
await rabbit.mouse.move(hb.x+100,hb.y+330,{steps:6}); await rabbit.mouse.up(); await rabbit.waitForTimeout(600)
ok('下拉可以关闭面板', (await rabbit.locator('.sheet').count())===0)
await rabbit.getByRole('button',{name:'设置和邀请'}).click(); await rabbit.waitForTimeout(90)
await rabbit.keyboard.press('Escape'); await rabbit.waitForTimeout(60)
const t1=await rabbit.evaluate(()=>new DOMMatrix(getComputedStyle(document.querySelector('.sheet')).transform).m42)
await rabbit.waitForTimeout(60)
const t2=await rabbit.evaluate(()=>{const s=document.querySelector('.sheet');return s?new DOMMatrix(getComputedStyle(s).transform).m42:9999})
ok('开到一半再关：从当前位置折返', t1>0 && t2>t1, `${t1.toFixed(0)} -> ${t2.toFixed(0)}`)
await rabbit.waitForTimeout(500)

// ---------- rename -> other phone sees it
await rabbit.getByRole('button',{name:'设置和邀请'}).click(); await rabbit.waitForTimeout(400)
await rabbit.getByLabel('你的名字').fill('兔兔'); await rabbit.getByRole('button',{name:'关闭'}).click(); await rabbit.waitForTimeout(1500)
ok('改名后抬头更新', (await rabbit.locator('.party').getAttribute('aria-label'))==='兔兔 和 啾啾')
await dog.evaluate(()=>window.dispatchEvent(new Event('focus'))); await dog.waitForTimeout(1500)
ok('对方看到新名字', (await dog.locator('.party').getAttribute('aria-label'))==='啾啾 和 兔兔', await dog.locator('.party').getAttribute('aria-label'))

// ---------- offline pill
await rabbit.context().setOffline(true); await rabbit.evaluate(()=>window.dispatchEvent(new Event('focus'))); await rabbit.waitForTimeout(3600)
ok('离线一会儿后才提示', (await rabbit.locator('.pill-slot.is-on').count())===1, await rabbit.locator('.pill').innerText())
await rabbit.getByRole('button',{name:/心愿单/}).click(); await rabbit.waitForTimeout(300)
await rabbit.getByRole('button',{name:'添加想去的地方'}).click(); await rabbit.waitForTimeout(300)
await rabbit.getByLabel('搜城市或国家').fill('京都'); await rabbit.getByRole('button',{name:'想去 京都'}).click(); await rabbit.waitForTimeout(800)
ok('离线也能记心愿', (await rabbit.locator('.pin--wish').count())===1)
await rabbit.context().setOffline(false); await rabbit.evaluate(()=>window.dispatchEvent(new Event('online'))); await rabbit.waitForTimeout(1500)
db=await dump(); ok('联网后补传', db.places.some(p=>p.name==='京都'&&p.status==='wish'))
ok('恢复后提示收起', (await rabbit.locator('.pill-slot.is-on').count())===0 || (await rabbit.locator('.pill').innerText()).includes('已同步'))
// wish -> visited
await rabbit.locator('.pin__name',{hasText:'京都'}).dispatchEvent('click'); await rabbit.waitForTimeout(400)
await rabbit.getByRole('button',{name:'我们去过了'}).click(); await rabbit.waitForTimeout(900)
ok('心愿变成去过，面板原地换内容', await rabbit.locator('input[type=date]').isVisible() && (await rabbit.locator('.pin--wish').count())===0)
await rabbit.getByRole('button',{name:'关闭'}).click(); await rabbit.waitForTimeout(400)

// ---------- reload keeps photos (IndexedDB) and everything
await rabbit.reload(); await rabbit.waitForSelector('.home'); await rabbit.waitForTimeout(1200)
ok('刷新后照片还在', (await rabbit.locator('.pin--photo').count())===1)
ok('刷新后不带参数也进共享地图', (await rabbit.locator('.party').getAttribute('aria-label'))==='兔兔 和 啾啾')
await rabbit.goto(URL); await rabbit.waitForSelector('.home'); await rabbit.waitForTimeout(800)
ok('根地址直接回到自己的地图', (await rabbit.locator('.pin').count())>=14, (await rabbit.locator('.pin').count())+'')

// ---------- new user: root shows onboarding, own map, not the shared one
const solo=await mk()
await solo.goto(URL); await solo.waitForTimeout(700)
ok('新用户看到引导页', (await solo.evaluate(()=>document.body.innerText)).includes('把我们去过的地方'))
await solo.getByRole('button',{name:'开始点亮'}).click(); await solo.waitForSelector('.home'); await solo.waitForTimeout(1500)
ok('新用户有自己的空地图，不是那对情侣的', (await solo.locator('.pin').count())===0 && (await solo.locator('.party__face').count())===1)
ok('没人加入时有邀请入口', await solo.locator('.chip--invite').isVisible())
db=await dump(); const mine=db.couple_books.find(b=>b.invite_code!=='X5MPHP')
ok('新地图已上云', !!mine)
// long press on map (touch) opens form prefilled
const cdp=await solo.context().newCDPSession(solo)
await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:200,y:330}]})
await solo.waitForTimeout(250); const ring=await solo.locator('.press-ring').count()
await solo.waitForTimeout(450); await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await solo.waitForTimeout(600)
ok('长按时有进度环', ring===1)
ok('长按打开点亮面板并已选好地点', await solo.getByRole('dialog',{name:'点亮新地方'}).isVisible() && /^点亮 /.test(await solo.locator('.sheet .btn--primary').innerText()), await solo.locator('.sheet .btn--primary').innerText().catch(()=>''))
await solo.locator('.sheet .btn--primary').click(); await solo.waitForTimeout(1200)
ok('长按点亮成功', (await solo.locator('.pin').count())===1)
// old-style /join/CODE link via 404 redirect
const joiner=await mk()
await joiner.goto(URL+'join/'+mine.invite_code); await joiner.waitForTimeout(1500)
ok('旧式 /join/CODE 链接被接住', joiner.url().includes('?join='+mine.invite_code) && (await joiner.evaluate(()=>document.body.innerText)).includes('邀请你'))
await joiner.getByRole('button',{name:'加入',exact:true}).click(); await joiner.waitForSelector('.home'); await joiner.waitForTimeout(1500)
ok('加入后地址栏干净', !joiner.url().includes('join='))
ok('加入后看到对方点亮的地方', (await joiner.locator('.pin').count())===1)
await solo.evaluate(()=>window.dispatchEvent(new Event('focus'))); await solo.waitForTimeout(1500)
ok('对方加入后邀请入口消失', (await solo.locator('.chip--invite').isVisible())===false)
// invalid invite
const bad=await mk(); await bad.goto(URL+'?join=ZZZZZZ'); await bad.waitForTimeout(1200)
ok('失效邀请有说明和出路', (await bad.evaluate(()=>document.body.innerText)).includes('这个邀请好像失效了'))
await bad.getByRole('button',{name:'自己先开一张地图'}).click(); await bad.waitForTimeout(500)
ok('失效邀请可以回到引导页', (await bad.evaluate(()=>document.body.innerText)).includes('开始点亮'))
// paste invite in onboarding
await bad.getByRole('button',{name:/用邀请链接加入/}).click(); await bad.waitForTimeout(300)
await bad.getByPlaceholder('粘贴链接').fill('快来 '+URL+'?join='+mine.invite_code); await bad.waitForTimeout(1200)
ok('粘贴链接后直接认出并前往（座位已满→认领）', (await bad.evaluate(()=>document.body.innerText)).includes('你是哪一位'))
// capture card
ok('截图按钮已经拿掉', (await solo.getByRole('button',{name:'保存一张地图纪念卡'}).count())===0)
// footprint playback + interrupt
if (PRIVATE) {
  // one line from each of the two people
  await rabbit.locator('.pin__name').first().dispatchEvent('click'); await rabbit.waitForSelector('.says'); await rabbit.waitForTimeout(400)
  const spot=(await rabbit.locator('.sheet__title').innerText()).trim()
  await rabbit.locator('.say--mine input').fill('这里我想再来一次'); await rabbit.keyboard.press('Enter'); await rabbit.waitForTimeout(300)
  await rabbit.keyboard.press('Escape'); await rabbit.waitForTimeout(500)
  ok('写了一句话，标记上多了引号', (await rabbit.locator('.pin__say').count())===1)
  await dog.waitForTimeout(12500)
  await dog.locator('.pin__name',{hasText:spot}).first().dispatchEvent('click'); await dog.waitForSelector('.says'); await dog.waitForTimeout(400)
  ok('对方看到这句话', (await dog.locator('.say--theirs').innerText()).includes('这里我想再来一次'), await dog.locator('.say--theirs').innerText())
  ok('对方自己那句还空着、可以写', (await dog.locator('.say--mine input').inputValue())==='')
  await dog.keyboard.press('Escape'); await dog.waitForTimeout(500)
}
ok('足迹平时收成一张小唱片', (await rabbit.locator('.record-btn').count())===1 && (await rabbit.locator('.timeline').count())===0)
await rabbit.locator('.record-btn').click(); await rabbit.waitForTimeout(1500)
ok('点唱片就展开时间线并开始播放', (await rabbit.locator('.timeline__stop').count())>=2 && (await rabbit.locator('.timeline.is-playing').count())===1, String(await rabbit.locator('.timeline__stop').count()))
ok('回放中显示记忆卡', await rabbit.locator('.memory').isVisible())
ok('回放时收起底部两个按钮', !(await rabbit.getByRole('button',{name:'点亮新地方'}).isVisible()))
await rabbit.mouse.click(200,300); await rabbit.waitForTimeout(400)
ok('地球画出来了', await rabbit.locator('.globe__canvas').evaluate((c)=>{const x=c.getContext('2d').getImageData(Math.round(c.width/2),Math.round(c.height*0.45),1,1).data; return x[3]>0}))
ok('碰一下地图就停下', (await rabbit.locator('.memory').count())===0 && (await rabbit.locator('.timeline.is-playing').count())===0)
await rabbit.locator('.timeline__hide').click(); await rabbit.waitForTimeout(600)
ok('收起足迹后按钮回来', await rabbit.getByRole('button',{name:'点亮新地方'}).isVisible() && (await rabbit.locator('.record-btn').count())===1)
// one form: place + a line + a photo
await rabbit.getByRole('button',{name:'点亮新地方'}).click(); await rabbit.waitForTimeout(400)
await rabbit.getByLabel('搜城市或国家').fill('首尔'); await rabbit.waitForTimeout(300)
await rabbit.locator('.result').first().click(); await rabbit.waitForTimeout(400)
ok('选中后回填到搜索框，结果收起', (await rabbit.getByLabel('搜城市或国家').inputValue()).includes('首尔') && !(await rabbit.locator('.result').first().isVisible().catch(()=>false)), await rabbit.getByLabel('搜城市或国家').inputValue())
await rabbit.getByPlaceholder('想对这里说点什么…').fill('炸鸡配啤酒')
await rabbit.locator('.shots__add input[type=file]').setInputFiles([{name:'s.jpg',mimeType:'image/jpeg',buffer:Buffer.from(realJpeg)}]); await rabbit.waitForTimeout(300)
ok('表单里能看到选好的照片', (await rabbit.locator('.shots__item').count())===1)
await rabbit.locator('.calendar').count(); await rabbit.locator('.sheet-layer.is-open .date-field__button').click(); await rabbit.waitForTimeout(400)
await rabbit.locator('.calendar__day:not(:disabled)').first().click(); await rabbit.waitForTimeout(300)
ok('日历选了日期', /年\d+月1日/.test(await rabbit.locator('.sheet-layer.is-open .date-field__button').innerText()), await rabbit.locator('.sheet-layer.is-open .date-field__button').innerText())
await rabbit.locator('.sheet-layer.is-open .btn--primary').click(); await rabbit.waitForTimeout(2500)
await rabbit.locator('.pin__name',{hasText:'首尔'}).dispatchEvent('click'); await rabbit.waitForSelector('.says'); await rabbit.waitForTimeout(500)
ok('一步点亮：话和照片都跟着地点存好了', (await rabbit.locator('.say--mine input').inputValue())==='炸鸡配啤酒' && (await rabbit.locator('.photos__item').count())===1, (await rabbit.locator('.say--mine input').inputValue())+' / '+(await rabbit.locator('.photos__item').count()))
await rabbit.keyboard.press('Escape'); await rabbit.waitForTimeout(500)
// a short screen (keyboard up): the field being typed in is brought into view
await rabbit.setViewportSize({width:390,height:430}); await rabbit.waitForTimeout(300)
await rabbit.getByRole('button',{name:/心愿单/}).click(); await rabbit.waitForTimeout(500)
await rabbit.getByRole('button',{name:/添加想去的地方/}).click(); await rabbit.waitForTimeout(600)
await rabbit.getByLabel('搜城市或国家').fill('悉尼'); await rabbit.waitForTimeout(300); await rabbit.locator('.result').first().click(); await rabbit.waitForTimeout(300)
await rabbit.evaluate(()=>document.documentElement.classList.add('keyboard-up'))
await rabbit.getByPlaceholder('一句话就好').focus(); await rabbit.waitForTimeout(1400)
const where=await rabbit.getByPlaceholder('一句话就好').evaluate((el)=>{const b=el.getBoundingClientRect(); const f=el.closest('.sheet__body').getBoundingClientRect(); return {top:Math.round(b.top-f.top), bottom:Math.round(b.bottom-f.top), room:Math.round(Math.min(f.bottom, window.innerHeight)-f.top)}})
ok('键盘弹起时输入框连同标题滚到可见区域的上半部', where.top>=0 && where.top<=70 && where.bottom<=where.room, JSON.stringify(where))
await rabbit.evaluate(()=>document.documentElement.classList.remove('keyboard-up'))
await rabbit.keyboard.press('Escape'); await rabbit.waitForTimeout(400); await rabbit.keyboard.press('Escape'); await rabbit.waitForTimeout(400)
await rabbit.setViewportSize({width:390,height:844}); await rabbit.waitForTimeout(300)
if (!PRIVATE) {
// strict cloud (no tombstones)
await cfg({strictStatus:true})
await solo.reload(); await solo.waitForSelector('.home'); await solo.waitForTimeout(900)
await solo.locator('.pin__name').first().dispatchEvent('click'); await solo.waitForTimeout(400)
await solo.getByRole('button',{name:'从地图上移除'}).click(); await solo.waitForTimeout(1800)
db=await dump(); ok('云端不收墓碑时改为直接删除', db.places.filter(p=>p.book_id===mine.id).length===0)
await cfg({strictStatus:false})
}
} finally {
  await browser.close()
  await pages.close()
  await cloud.close()
  rmSync(outDir, { recursive: true, force: true })
}

if (fails.length) {
  console.log(`\n没通过 ${fails.length} 项`)
  for (const name of fails) console.log(`  · ${name}`)
  process.exit(1)
}
console.log('\n全部通过')
