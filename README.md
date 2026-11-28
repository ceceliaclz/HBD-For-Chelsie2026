# 我们的地图

两个人的旅行地图：一起点亮去过的地方，存下想去的地方。手账纸风，手机优先，深浅色都有。

线上地址：<https://ceceliaclz.github.io/HBD-For-Chelsie2026/>

## 它怎么用

- 打开网址 → 挑一只小动物代表自己 → 就有了一张自己的地图。
- 右上角「邀请 TA」把链接发给另一半；对方打开链接、挑一只小动物，就进了同一张地图。
- 点亮地方：搜城市或国家（中文、英文都行），或者长按地图。去过和想去是同一个表单的两种模式。
- 点开一个地方：改谁去过、哪天去的，加照片（没写日期时会按照片的拍摄日期自动填上），或者从地图上移除。每一步都可以撤销。
- 写了日期的地方可以连成「足迹」并回放；相机按钮生成一张纪念卡。
- 换手机时，打开地图链接、认领回自己即可。

地点和日期会同步给对方；**照片只存在各自的设备上**（不上传）。

## 第一对用户的链接（必须一直可用）

`?as=rabbit` 和 `?as=dog` 是兔子和啾啾的旧链接，永远打开他们的共享地图（邀请码 `X5MPHP`）。
相关常量在 `src/sync/syncEngine.ts`，本机数据在 IndexedDB `couple-travel`（`src/storage/localDb.ts`）——这些都不要改。

## 本地开发

环境：Node.js 22+。

```bash
npm install
cp .env.example .env.local   # 可选：填上 Supabase 的 URL 和 anon key
npm run dev
```

不配 Supabase 也能用，只是地图只存在本机，不能邀请和同步。

## 测试

```bash
npm test                    # 单元测试（同步逻辑跑在本地假云端上）
node scripts/qa-local.mjs   # 开几台"手机"把整个产品用一遍（本地假云端，不碰真实数据）
node scripts/qa-agent.mjs   # 上线后看一眼真实网站（只读）
```

两个 QA 脚本用本机的 Chrome；也可以用 `CHROME_PATH=/path/to/chrome` 指定。

## 上线（GitHub Pages）

```bash
DISABLE_PWA=1 npm run build
```

把 `dist/` 的内容放到 `gh-pages` 分支的根目录并推送。`dist/404.html` 会把旧式的 `/join/邀请码` 链接接到 `?join=邀请码`。

## 云端（Supabase）

表结构见 `src/sync/schema.sql`。几点说明：

- 邀请码就是进入地图的钥匙，三张表对 anon 开放。请不要用它存敏感信息。
- `couple_books.marker_pack` 这一列现在存两个人的昵称和头像（JSON）；旧值 `stars` 等表示"还没设置"。
- `places.status` 取 `visited` / `wish` / `removed`。`removed` 是"墓碑"：一个人移除了地点，另一台手机同步时也会跟着移除。如果云端拒绝这个值，客户端会自动改为直接删除那一行。

## 界面与动效约定

所有样式在 `src/styles/global.css`，文件开头写明了配色变量和唯一的一套动效时长/曲线；新东西请沿用，不要另起一套。
底部面板统一用 `src/ui/Sheet.tsx`，出现/消失的块用 `Collapse`，提示用 `useToast()`，会变的数字用 `RollingNumber`。
