# OpusMC 网页版 Minecraft —— 完整站点副本

从 B 站 Toy 平台抓取的纯前端 Minecraft 复刻版（OpusMC）全部静态代码与资源，可直接在本地离线运行。

## 来源

| 项目 | 值 |
|---|---|
| 展示页 | `https://www.bilibili.com/toy/OpusMC` |
| 游戏实体（iframe 真实地址） | `https://www.bilibilitoy.com/toy/OpusMC/47455601425408-v47877/` |
| 抓取时间 | 2026-11-14 09:3x（UTC+8） |
| 抓取方式 | 按 HTML 脚本清单 + Worker 动态加载 + `sound_events.js` 音效表 + `mods/index.json` 清单穷举下载 |
| 规模 | **5156 个文件 / 77.11 MB** |

## 目录结构

```
OpusMC/
├─ index.html            游戏入口（原样，未作任何修改）
├─ play.html             本地启动包装页（等效于 B 站外层 iframe 壳）
├─ 启动游戏.bat          一键起本地 HTTP 服务并打开游戏
├─ js/                   105 个文件 / 20.04 MB
│   ├─ main.js, game.js, world.js, mesher.js, render.js …   游戏主逻辑（99 个入口脚本）
│   ├─ chunk_worker.js, gen_worker.js                      Web Worker（地形生成）
│   ├─ assets.js           贴图（base64 内嵌，1.9 MB）
│   ├─ font.js / texts.js  字体位图与全部文本、终末之诗、制作人员名单（内嵌）
│   ├─ sound_events.js     1931 个音效事件表（指向 sounds/sfx/*.m4a）
│   ├─ emoji.webp, jing.webp  表情与背景图
│   └─ netconfig.js        联机房间服务地址（公网 xz.honghemc.cn:8443）
├─ mods/                 192 个文件 / 15.13 MB
│   ├─ index.json          7 个模组清单（匠魂、农夫乐事、连锁挖矿、夜视、移动光源 + 2 个隐藏 demo）
│   ├─ tconstruct/         141 个文件（数据、代码、GUI、手册图、音效）
│   ├─ farmersdelight/     41 个文件
│   ├─ veinminer/ nightvision/ dynlights/ tcdemo/ fddemo/
└─ sounds/sfx/          4849 个音效文件 / 41.17 MB（.m4a，首次播放时按需 fetch）
```

`_shell_bilibili/` 是 B 站平台外壳（`page.html`、`sw.js`、`manifest.webmanifest`、`toy-host.js`、`addon`、`pc-detail`、图标），仅作存档参考，运行游戏不需要。

## 如何运行

双击 **`启动游戏.bat`**，它会：
1. 在 8080 端口起 `python -m http.server`；
2. 打开 `http://127.0.0.1:8080/play.html`。

> 必须用 HTTP 方式打开，不能双击 `index.html`：
> - 原版 `index.html` 里有一句 `if(window.self===window.top){location.replace(<线上地址>)}`，在顶层窗口会主动跳回线上，官方同样是把它放在 iframe 里跑，`play.html` 就是干这个的；
> - `audio.js` 里 `location.protocol === 'file:'` 时会去加载内嵌音频版 `js/sounds.js`，而服务器上并没有部署这个文件，所以 `file://` 直开是没有音效的（会退化成合成音）。走 HTTP 才会加载 `sound_events.js` 并逐个 fetch `sounds/sfx/*.m4a`，音效完整。

无 `python` 的话，用任意静态服务器指向本目录即可（VS Code Live Server、`npx serve` 等）。

## 验证情况

已在本地实跑通过，不是"只下载了文件"：

- 首启的设置向导（画质 / 光影 / 帧率 / 设备）正常；
- 主标题界面完整渲染（Minecraft Java Edition 标题、单人 / 多人 / 皮肤 / 模组 / 选项），背景为实时渲染的全景世界；
- 模组界面 7 个模组全部显示为「已内置」，图标正常；
- 游戏内资源请求 200 个，**0 个 4xx/5xx**，控制台无脚本报错。

## 完整性的如实说明

以下两处是**服务端本身就没有**的东西，不是漏抓：

1. `mods/farmersdelight/LICENSE.txt`：`mods/index.json` 里登记了，但服务器返回 404。
2. `js/sounds.js`：仅 `file://` 模式使用的「全部音频内嵌版」（约 20 MB 文本），服务器未部署，返回 404；HTTP 模式下走的是 `sound_events.js` + 独立 `sounds/sfx/*.m4a`，这条路是完整的。

另外这些是**运行时才生成**的，不属于站点代码：`level.dat`、`player.dat`、`world.json`、`dimensions/...` 等存档文件。

## 功能边界

- 单人游戏、模组、皮肤、音效、设置：本地完全可用。
- 账号登录、云存档、P2P 联机：依赖 B 站与第三方后端（`https://xz.honghemc.cn:8443`），代码在本地但服务在远端，本地副本无法自建这部分。

## 本地改造（2026-11-14）

三项改造：① 删掉所有和作者有关的内容；② 删掉三连检测，改为不需要三连即可获取全部解锁内容；③ 删掉公告系统。

### 1) 作者相关信息（已清零）

| 位置 | 改动 |
|---|---|
| `index.html` | 顶部 `#bootnote`（"非官方作品 · 仅在 B站 Toy 平台发布"）清空 |
| `js/screens.js` | 标题界面底部两行平台署名 / 推广语停止绘制 |
| `js/onboard.js` | `LEGAL` 常量换成极简《使用说明》《隐私说明》；协议页拦截启动的逻辑移除；首屏文案去掉 UP 主名与"非官方"自述 |
| `js/mods_ui.js` | 模组卡片不再拼 `author` / `license` |
| `mods/index.json` | 7 个模组的 `author` 全部置空（严格 JSON 解析复核通过） |
| `js/dims.js` | 结局面板"本作品为非官方复刻 · 感谢游玩！"删除 |
| `js/companion.js` | 反馈界面"作者会看到的"措辞移除 |

### 2) 三连 / 关注检测（已移除，解锁内容直接可用）

- `js/account.js`：`tripleOk()` 恒为 true，`has(任意项)` 直接返回 true —— 静态披风、自定义皮肤、动态披风、联机、鲸鲸 不再有任何前置条件；
- `js/account.js`：解锁卡片里"给新视频三连 / 关注 UP 主"的文案改为已达成的状态；皮肤页状态行只保留「联机」；
- `js/shareholders.js`、`js/onboard.js`：关注门槛与关注页面移除；
- `js/capes.js`：原本靠"公告礼物"发放的活动披风（企鹅、摇摆企鹅、金苹果、冶炼炉）改为直接可选；
- `js/skins.js`：灯笼小精灵改为直接可选。

### 3) 公告系统（已移除）

- `js/news.js`：标题界面的公告吊牌不再绘制、点击不再响应、重要公告不再自动掉落；
- `js/net.js`：收到的全服公告消息直接忽略；
- `js/checkin.js`：签到按钮不再依赖公告吊牌的位置，固定到右上角；
- `js/skins.js`、`js/cosmetics.js`："公告里的礼物"相关获取说明改为通用文案。

### 备份与回滚

改动涉及 14 个文件，原版全部放在 `_backup_原版/`（保持 `js/`、`mods/` 目录结构），把对应文件覆盖回去即可恢复原状。

| 备份文件 | 覆盖到 |
|---|---|
| `_backup_原版/index.html` | `index.html` |
| `_backup_原版/js/*.js`（13 个） | `js/` 下同名文件 |
| `_backup_原版/mods/index.json` | `mods/index.json` |

### 改造后的实测结果

- 100 个入口脚本逐个 `new Function()` 语法校验，全部通过；
- 标题界面：公告木牌与底部推广语均消失，控制台 0 报错；
- 皮肤和装饰：披风 14 款全部可选（没有一个上锁），皮肤页不再出现"需要三连"提示；
- 模组界面：7 个模组只剩名称、说明与「已内置」，无作者与许可信息；
- 反馈界面：无"作者会看到"字样。

### 仍然受限的部分（非本次改造造成）

- **联机**：三连门槛已移除，但房间服务是作者维护的公网后端 `xz.honghemc.cn:8443`，脱离原作者服务器后连不上（表现为连接被拒）；
- **鲸鲸（AI 伙伴）**：三连门槛已移除，但它需要后端 `/api/ai/status` 与模型额度，本地没有这个服务，游戏内不会实际召唤；
- **登录 / 云存档**：依赖 B 站账号体系，本地不可用；
- **帽子（草帽 / 礼帽 / 皇冠 / 小雪人）**：属于游戏内签到奖励，保留原有获取途径，未强行解锁。


---

## 第二轮改造：彻底本地化（2026-11-14）

本副本整体放在 **D:\OpusMC**，启动仍然是双击 启动游戏.bat（内部起 127.0.0.1:8080 并打开 play.html）。

### 七项诉求与落地方式

| 诉求 | 落地方式 | 主要文件 |
|---|---|---|
| 没人管的后端依赖全删 | 账号、云存档、P2P 联机、反馈、公告、签到全部不再连作者服务器 | account.js / cloudsave.js / p2p.js / telemetry.js |
| 存档存本地 | 存档本来就在浏览器 IndexedDB，本次把云端同步改成空操作，世界列表不再显示"未上传/已同步" | cloudsave.js |
| 设置里有「存档位置」 | 选项 → 存档位置：显示世界数量和占用；可以选一个文件夹，一键把全部世界备份成 .json，也能从该文件夹恢复 | localstore.js（新增） |
| 登录彻底删掉 | 账号模块保留但本地化：自动创建"本地玩家"，永远视为已登录，所有原本要登录的入口自动走已登录路径；标题界面的登录按钮与提示删除 | account.js / screens.js |
| 主界面背景可选 Mojang 各版本 | 选项 → 主界面背景：随机 / 指定版本；联网点「检查新版本」从 Mojang 官方清单拉取（实测 193 个正式版），新版本自动进列表 | titlebg.js（新增）/ game.js / extras.js |
| 换皮肤等不用登录也能保存 | 皮肤、披风、帽子、宠物、前缀直接保存在本机，点「保存」即写入；帽子/宠物/前缀不再需要签到或关注 | skins.js / cosmetics.js |
| 清掉无关字迹 | 标题"登录后可以联机…"、游戏内"反馈问题"、更新日志、新手指引、截图水印、签到文案、"联机…"按钮等全部清掉 | screens.js / onboard.js / checkin.js / extras.js 等 |

### 新增文件

- js/localstore.js：LocalStore（选文件夹、备份、恢复）+ SaveLocationScreen（选项里的「存档位置」界面）；
- js/titlebg.js：TitleBg（版本 → 场景组映射、Mojang 版本清单拉取）+ TitleBgScreen（选项里的「主界面背景」界面）。

两个文件都已在 index.html 里注册（位于 js/panorama.js 之后）。

### 关于"每个版本的主界面背景"

原版的标题背景本来就是**程序随机生成的一场场景**（不是一张固定图片），所以这里给每个版本配一组代表场景（樱花、桦木、沙漠、恶地、丛林、花海、草甸、热带草原、黑森林、海洋、雪峰、雪坡、石岸 13 种）。版本清单在联网时从 Mojang 官方接口补齐，Mojang 出新正式版后列表里会自动多出新条目。没有网络时用内置的版本表，不影响游戏。

### 关于"存档位置"的边界

网页应用不能像桌面程序那样把存档目录改成任意路径，浏览器只能让页面读写自己的数据库（IndexedDB）。因此这里的"存档位置"是：存档仍然存在浏览器里，但可以**选择任意文件夹做备份/恢复**（用 Chrome / Edge 的文件夹授权接口，需要点一次"允许"）。

### 结构变化

- 标题界面顶部只剩视场角滑块（"联机…"按钮已删）；
- 标题界面按钮：单人游戏 / 皮肤和装饰 / 模组 / 选项 / 退出游戏；
- 选项界面 12 项：皮肤与装饰、声音、视频设置、控制、语言、聊天设置、**存档位置**、辅助功能、遥测数据、制作人员名单、**主界面背景**、**玩家名**（外加游戏提示、用户协议）；
- 游戏内暂停菜单只剩：回到游戏、进度、统计信息、游戏说明、选项、模式、保存并退出。

### 本轮实测

- 105 个 js/*.js 全部 
ode --check 通过；
- 标题界面、选项界面、主界面背景（含联网拉取 193 个版本）、存档位置、玩家名、皮肤和装饰、进入世界、暂停菜单：控制台 0 报错；
- 换皮肤 → 点「保存」→ 显示"已保存"，全程不需要登录；
- 帽子页 4 款帽子、披风 14 款全部无锁；世界列表不再出现云端状态字样。

### 这轮之后仍然做不了的事

- **联机**：房间服务在作者的服务器上，入口已从标题界面和暂停菜单移除；
- **云存档**：已改成不做任何网络请求，改用「存档位置」里的备份/恢复；
- **鲸鲸（AI 伙伴）**：需要后端模型额度，本地没有该服务（界面上不再要求三连）。


## 开源与素材声明

这个仓库**不携带任何 Mojang 的素材**。主界面背景（全景图）在运行时这样得到：

1. 读 `https://launchermeta.mojang.com/mc/game/version_manifest_v2.json`；
2. 找到所选版本 → 取 `downloads.client.url`（官方 client.jar）；
3. 整包 `fetch` 进内存（`ArrayBuffer`，Mojang CDN 带 `Access-Control-Allow-Origin: *`，所以网页能直接读）；
4. 在内存里读 zip 中央目录，按 `/panorama_?[0-5]\.png$/` 命中六张图，用 `DecompressionStream('deflate-raw')` 就地解压；
5. 转成 `blob:` URL 当 WebGL 纹理，**用完即丢**，不写硬盘、不进 localStorage、不commit。

实测 **Minecraft 1.0 一直到最新版本的 client.jar 里都自带六张全景图**：1.0~1.7.x 在老路径 `title/bg/panoramaN.png`，1.7.10 起改到 `assets/minecraft/textures/gui/title/background/panorama_i.png`。1.14+ 的资源库里也有，但资源库（resources.download.minecraft.net）没有 CORS，网页拿不到像素，只能当 `img` 显示，所以统一走 jar。

`bg/` 目录（如果本地还留着早期下载的图）已被 `.gitignore` 排除，属个人缓存，不是项目文件。

渲染方式：六张图直接上传成 WebGL 立方体贴图（`TEXTURE_CUBE_MAP`，面序 0=北 -Z、1=东 +X、2=南 +Z、3=西 -X、4=上 +Y、5=下 -Y），一个铺满屏幕的方片按视线方向采样，视角 fov 90°（官方截这六张图时用的就是 90°），只绕 Y 轴缓慢转，3 分钟一圈。接缝交给显卡的立方图硬件采样，所以不会出现拼接折痕和画面发鼓。

## 主界面背景说明

- 列表里每个版本后面标「（无）」的，是客户端 jar 里确实没有全景图的版本（1.0 以下）。
- 1.13 及更早的图分辨率只有 256×256（原版就这样，拉伸到全屏会糊），1.14 以后是 1024×1024。
- 首次切到某个没缓存过的版本，要下一次整包 jar（8~27 MB），之后浏览器会走自己的缓存。

---

## 第三轮改造：多人游戏（2026-12-21，无需自建服务器）

p2p.js 里房主/客人的整个世界同步（LocalHost / LocalGuest + WebRTC DataChannel）本来就是完整的，缺的只是牵线（交换 SDP / ICE 信令）。本轮新增 `js/sig.js`，给 LocalHost / LocalGuest 注入两种和 WebSocket 同接口的信令传输，游戏数据始终走点对点 DataChannel，不经过任何中转。

### 两种连法

| 方式 | 怎么用 | 依赖 |
|---|---|---|
| 自动信令（在线房间列表 / 邀请码） | 房主：单人世界里按 Esc →「开房间」→ 自动信令开房间，房间会出现在其他人的「多人游戏」房间列表里（点一下直接加入），也可以把 6–12 位邀请码发给朋友；朋友：标题「多人游戏」→ 点列表里的房间，或输入邀请码 → 加入房间 | 公共 MQTT broker（`broker.emqx.io:8084` 等，免账号）只转发连接信息和房间公告；游戏数据点对点直连 |
| 手动连接码 | 房主：「开房间」→ 手动连接码开房间 →「生成邀请码」复制发给朋友；朋友：「多人游戏」→「手动连接码加入…」粘贴 → 得到应答码发回；房主粘贴应答码 →「连接」 | 不依赖任何第三方服务。两段文字（gzip + base64url，约 800–1000 字符），QQ / 微信互发即可 |

- STUN 用 `stun.chat.bilibili.com:3478`、`stun.cloudflare.com:3478`、`stun.l.google.com:19302`；本机网络实测后两者和 bilibili 可通，qq / miwifi 的 STUN 不通，未列入。
- 在线房间列表：房主每 6 秒往 `opusmc/v1/lobby/<房间码>` 发一条 MQTT 保留消息（世界名、房主名、人数、模式、时间戳），关房间时发空消息删除；「多人游戏」界面订阅 `opusmc/v1/lobby/+`，保留消息让刚打开界面的人立刻看到已有房间，超过 25 秒没心跳的当作已关闭。手动开房的房间不进入列表。
- 房主在暂停菜单「房间…」里看到邀请码、在场的人、请离开 / 关闭房间；手动开房时「房间…」里点「连接码…」可以继续给下一位朋友生成邀请码。

### 改动文件

- `js/sig.js`（新增）：`MqttBus`（极简 MQTT 3.1.1 over WebSocket）、`AutoSigHostSocket` / `AutoSigGuestSocket`、`ManualHostSocket` / `ManualGuestSocket`、连接码编解码、界面 `NetPlayScreen` / `NetHostSetupScreen` / `ManualHostScreen` / `ManualGuestScreen` / `ManualReplyScreen`。
- `js/p2p.js`：`LocalHost` / `LocalGuest` 构造函数多一个可选 `transport`（不传仍走原 `/p2p`）；`addPeer` / `join` 里调用 `transport.onPc(pc, id)` 供手动模式等待 ICE 收集完成，超时改为可配置；暂停菜单恢复「开房间 / 房间…」按钮；`LocalRoomStatusScreen` 适配手动房间。
- `js/screens.js`：标题界面恢复「多人游戏」按钮（打开 `NetPlayScreen`），皮肤和装饰、底部图标行顺延。
- `js/mods_ui.js`：标题「模组」按钮的插入位置随布局下移。
- `game.html`：注册 `js/sig.js`。

### 实测

- 无头 Chrome（真实浏览器，独立测试页加载 `sig.js`，用模拟 LocalHost / LocalGuest 消息流）：
  - 手动连接码：邀请码 964 字符，应答码 827 字符，DataChannel 打开，双向消息互通；
  - 自动信令（MQTT broker.emqx.io）：邀请码加入 → DataChannel 打开 → 双向消息互通；另一实例的 `LobbyWatch` 订阅房间列表立刻看到保留的房间公告（世界名 / 房主 / 人数 / 模式），客人加入后人数变 2，房主关房间后房间从列表消失。
- `node --check`：p2p.js、sig.js、screens.js、mods_ui.js 均通过。
- **未实测**：完整游戏里两个浏览器开两个世界对局（无头 Chrome 软件渲染整游戏负载过高，跑了一次就停掉了）；跨公网不同 NAT 下的连通率取决于双方网络（对称 NAT 无 TURN，可能连不上）。另外 ntfy.sh 曾作为第二公共通道评估，实测其对带 Origin 的浏览器 POST 一律 403，已弃用。

### 仍然做不了的事

- 公开房间列表 / 服务器中转房间：仍依赖作者后端，已无入口；
- 对称 NAT 或 UDP 全封的网络：无免费 TURN 中转，自动与手动连接码都只能直连，需要其中一个网络放宽限制。


## 第四轮改造：公网入口、TURN 中继、挂房保活（2026-12-21）

- 公网地址：https://helloppe.github.io/opusmc/ （GitHub Pages，仓库 helloppe/opusmc，`main` 分支根目录，`.nojekyll`）。朋友直接打开链接即可进游戏，标题「多人游戏」里能看到所有正在开的房间。
- TURN 中继（可选）：暂停菜单「开房间」→「中继设置…」，填 TURN 地址 / 用户名 / 密码，存 `localStorage['omc_turn']`，只在本机；房主开房后随 `joined` 信令、手动邀请码里的 `ice` 字段下发给客人，客人无需配置。`sigIce()` 统一生成 ICE 配置（STUN 三项 + 可选 TURN）。`LocalHost` / `LocalGuest` 的 `RTCPeerConnection` 都用它。
- 挂房保活（`AutoSigHostSocket`）：开房时申请 Screen Wake Lock 保持屏幕常亮（`visibilitychange` 后重新申请）；房间心跳 6 秒一次由专用 Worker 计时（避免后台标签页 `setInterval` 被降频到 1 分钟导致房间从列表消失）；MQTT 掉线时 `_reconnect()` 退避重连并重发房间公告，已连上的客人走 DataChannel 不受影响。关闭房间时清理定时器、Worker、Wake Lock。页面仍需保持前台（游戏循环用 rAF，最小化/切走标签页会停）。
- 未做：Java 版服务器直连（浏览器无原始 TCP，需要 WebSocket↔TCP 中继 + 整套 MC Java 协议客户端）。

## 第五轮改造：直连 Minecraft Java 版服务器（2026-12-21）

- 入口：标题「多人游戏」→「Java 服务器直连…」（`JavaServerScreen`，js/sig.js）。填服务器地址、版本（留空自动识别，支持 1.8–1.21.5）、游戏名、代理，点「连接（新标签页）」后 `window.open` 打开 `https://mcraft.fun/?ip=…&version=…&proxy=…&username=…&name=OpusMC&lockConnect=true`，在那边点 Connect 即进入服务器。
- 实现方式：不自己写协议，用开源网页客户端 zardoy/minecraft-web-client（mcraft.fun，MIT，Three.js 渲染 + mineflayer 协议，支持离线/正版服务器 1.8–1.21.5）。浏览器不能开原生 TCP，由代理（WebSocket→TCP 中继）转发；代理候选 `JAVA_PROXIES` 默认 `https://pwc.koyeb.app`（本机实测 HTTPS 200、WSS 握手 OPEN），`proxy.mcraft.fun` / `proxy2.mcraft.fun` 本机超时，`proxy3.mcraft.fun` 证书过期，故不作默认。
- 另一开源参考：PrismarineJS/prismarine-web-client（mineflayer + prismarine-viewer，WebSocket 代理 net-browserify）。
- 未实测：真实游戏服务器里的实际进入与对局（需用户提供服务器地址测试）；mcraft.fun 在部分网络可能加载慢或被拦。
