# 我们的地图

两个人的旅行地图：一起点亮去过的地方，存下想去的地方。手账纸风，手机优先；不管手机是深色还是浅色，都是那张米色的纸。

线上地址：<https://ceceliaclz.github.io/HBD-For-Chelsie2026/>

## 它怎么用

- 打开网址 → 挑一只小动物代表自己 → 就有了一张自己的地图。
- 右上角「邀请 TA」把链接发给另一半；对方打开链接、挑一只小动物，就进了同一张地图。
- 点亮地方：搜城市或国家（中文、英文都行），或者长按地图。去过和想去是同一个表单的两种模式。
- 点开一个地方：改谁去过、哪天去的，加照片（没写日期时会按照片的拍摄日期自动填上），或者从地图上移除。每一步都可以撤销。
- 写了日期的地方可以连成「足迹」并回放；相机按钮生成一张纪念卡。
- 换手机时，打开地图链接、认领回自己即可。

地点、日期和照片都会同步给对方（照片同步需要云端跑过 `supabase/01`，见下文）。

## 第一对用户的地图

兔子和啾啾的地图和别人的一样，只能用它自己的邀请链接进入（`?join=邀请码`），或者在已经登记过的手机上直接打开。
早期的 `?as=rabbit` / `?as=dog` 快捷链接和写在代码里的邀请码已经停用；邀请码不再出现在代码里。
本机数据在 IndexedDB `couple-travel`（`src/storage/localDb.ts`），这个不要改。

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

网页只带一把公开钥匙（publishable key），所以"谁能看哪张地图"全靠数据库自己把关：

- 每台手机有一个只存在本机的随机令牌（`device_token`）。网页不直接读写表，而是调用 `map_*` 函数；函数只让令牌对得上的成员读写自己那张地图。
- 邀请码（地图链接里的 6 位码）是进入一张地图的钥匙：凭它可以坐进空位，或在换手机时认领回自己的座位。
- 照片存在 Storage 的 `map-photos` 桶里：只能凭完整地址打开，不能列目录，只接受 1MB 以内的 JPEG。

脚本在 `supabase/`，在 Supabase 后台的 SQL Editor 里按顺序运行：

1. `01-private-maps-add.sql` —— 只新增（函数、照片表、存储桶、允许 `removed` 状态），随时可跑，不影响现有页面。
2. 发布网页，打开自己的地图确认还能同步。
3. `02-private-maps-lock.sql` —— 关掉旧的"人人可读"。之后还开着旧版页面的手机要刷新一次。
4. 出问题时 `03-private-maps-unlock.sql` 可以把第 3 步撤回。

网页同时认得新旧两种云端（`cloudMode()`），页面开着时云端切换也会自己过渡。`src/sync/schema.sql` 是最初的建表脚本，仅供参考。

其它说明：

- `couple_books.marker_pack` 这一列现在存两个人的昵称和头像（JSON）；旧值 `stars` 表示"还没设置"。
- `places.status` 取 `visited` / `wish` / `removed`。`removed` 是"墓碑"：一个人移除了地点，另一台手机同步时也会跟着移除。
- 已知的取舍：邀请码只有 6 位，知道它的人就能进这张地图；任何人都能新建地图并上传照片，没有配额限制。

## 界面与动效约定

所有样式在 `src/styles/global.css`，文件开头写明了配色变量和唯一的一套动效时长/曲线；新东西请沿用，不要另起一套。
底部面板统一用 `src/ui/Sheet.tsx`，出现/消失的块用 `Collapse`，提示用 `useToast()`，会变的数字用 `RollingNumber`。
