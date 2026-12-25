# 3we 游戏

[3we.org](https://3we.org/) 是开源浏览器游戏平台。每款游戏使用自己的路径，首款游戏 [逆风群岛（Windward）](https://3we.org/windward/) 位于 `windward/`，使用 [Threedog 3.2.2](https://github.com/penstic123-code/Threedog.js-Game-Engine)。根目录 `index.html` 提供游戏目录。
## 游戏：逆风群岛（Windward）

第一人称群岛探索与搭建。搭桥跨过潮雾，用风苇和潮珀制作风灯，点亮失联的信风台。每张地图有八位居民和两名雾盗。居民会巡逻，也会走近打招呼。雾盗会追击闯入领地的玩家，靠近风灯可以躲避它们。支持键鼠、触屏与手柄，也可通过 Cloudflare Durable Object 房间联机探索。

### 群岛（地图）


| 群岛 | 说明 |
| --- | --- |
| 蕨脊断屿（fern-sill） | 72 × 60 格。旧码头指向北岸信风台，东侧栈道通向苇湾与晒木场。 |
| 潮眼环礁（tide-eye） | 70 × 64 格。向西渡过内湾可去信风台，向南可探索商埠和采珀滩。 |

### 操作


- **键鼠**：WASD 移动，空格跳，鼠标或方向键转向。按住左键或 Q 挖掘，按住右键或 R 连续放置。滚轮或 1–7 切换物品，中键选取快捷栏里与准星目标同类的方块。Shift 蹲行防坠，Ctrl 或连按两次 W 疾跑。E 制作，F 交互，T 聊天，Esc 暂停。
- **触屏**：左侧方向键移动，拖动画面转向。连点两次前进并按住可疾跑。按住「采集」或「放置」连续操作，点按快捷栏切换物品。「蹲行」可随时切换。
- **手柄**：左摇杆移动，右摇杆转向。A 跳，按住 RT 挖掘、LT 放置。LB 与 RB 切换物品，X 交互，Y 制作。按下右摇杆切换蹲行，按住左摇杆疾跑。

浅绿色轮廓表示可以放置的格子。搭桥时，蹲行到边缘并向下看，可以把方块接到脚下的平台外侧。

### 对战

在群岛选择页点「对战」，可以离线挑战雾盗，或和其他玩家进入同一群岛的对战房间。对准目标后，按左键、Q、触屏「攻击」或手柄 RT。攻击受距离、准星和地形遮挡影响。玩家有 5 点生命，雾盗有 3 点。玩家被击倒后会满血复活，获得短暂保护。对战地形固定，探索存档独立保留。

击倒雾盗得 1 分，击倒玩家得 2 分。单人须在 3 分钟内拿到 10 分。联机先到 10 分的玩家获胜，或在 3 分钟结束时由最高分者获胜。同分并列第一或全员零分时判平局。联机的位置、命中、血量和计分均由房间服务计算。

## 开发

需要 Node 24（`package.json` 中 `engines.node >= 24`）。

```sh
npm ci               # 安装依赖
npm run dev          # 本地开发（Vite，绑定 127.0.0.1）
npm run build        # 构建（大厅与逆风群岛两个入口）
npm test             # 规则测试（node --test test/*.test.mjs）
npm run test:browser # 浏览器测试（Playwright）
```

浏览器测试前需安装 Chromium：

```sh
npx playwright install chromium
```

## 发布

GitHub Actions 在测试通过后部署 `main` 到 Cloudflare Workers。Vite 同时构建首页、各游戏页面和 Windward 的联机服务。游戏大厅位于 `/`，新增游戏时在根目录建立独立目录，在 `vite.config.mjs` 注册页面，并在首页添加入口。

本地的 `npm run dev` 会模拟联机房间。单人存档按浏览器站点保存，公共群岛的地形和信风台状态由 Durable Object 保存。

要部署到自己的 Cloudflare 账户，请先修改 `cloudflare.config.ts` 的 Worker 名称和发布路由。同一份配置可以用 `npm run deploy -- --dry-run` 验证，再用 `npm run deploy` 发布。GitHub Actions 读取仓库的 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN` Secrets。

## 许可

游戏代码采用 [MIT 许可](LICENSE)。Threedog 和 Three.js 通过 npm 安装，各自附有许可文件。
