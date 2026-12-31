# React + Cesium 学习项目

当前分支 `frontend_single` 只使用独立 Node.js 后端接口。运行时 Mock、模拟账号和本地模拟路由已经移除。

**换电脑时请看[换电脑操作指南](docs/换电脑操作指南.md)**，按顺序完成旧电脑导出、新电脑启动或已有电脑导入。指南也说明了两边都有改动时如何保留数据。

## 启动前后端

换电脑时准备 Node.js 22.20.0 或更高版本和 pnpm。将两个仓库放入同一个父目录。前端使用 `frontend_single` 分支，[后端](https://github.com/xxjxuejian/react-cesium-server)使用 `main` 分支。以下两个终端均从父目录开始。

首次下载时，在准备存放两个项目的目录中执行以下命令。

```powershell
git clone -b main https://github.com/xxjxuejian/react-cesium-server.git
git clone -b frontend_single https://github.com/xxjxuejian/react-cesium-sandcastle.git
```

先启动后端。

```powershell
cd .\react-cesium-server
pnpm install
pnpm dev
```

默认本机配置下，如果后端 `data/app.db` 不存在，首次开发启动自动建表、创建管理员，并从后端 `data/business-data.json` 恢复避难场所、航线和重点单位。默认登录信息见后端本机的 `data/initial-admin.txt`。若已配置管理员密码，使用配置值。已有数据库和账号继续保留。

另开终端启动前端。

```powershell
cd .\react-cesium-sandcastle
pnpm install
pnpm dev
```

打开 Vite 显示的地址，登录后在“系统管理”中查看重点单位和航线。以后启动两个项目只需分别运行 `pnpm dev`。前端默认将 `/api` 代理到 `http://127.0.0.1:3000`，自定义端口时在前端 `.env.local` 设置 `VITE_API_PROXY_TARGET`。

页面编辑保存在本机数据库。换电脑前在后端运行 `pnpm db:export`，检查并推送 JSON。另一台电脑已有数据库时，拉取后还需运行 `pnpm db:import`。[完整命令与冲突处理](docs/换电脑操作指南.md)

使用 Cesium ion 或天地图的示例还需在新电脑配置自己的 Token。

后端当前开放登录以及用户、避难场所、航线和重点单位四个管理模块。阶段 0～7 的本地实现与验收已完成，进度见 [后端阶段任务](docs/backend/后端分阶段实施任务.md)。生产启动、备份恢复和升级步骤见[单实例部署与备份恢复](docs/backend/单实例部署与备份恢复.md)，实际检查范围见[阶段 7 验收记录](docs/backend/阶段7验收记录.md)。

**模拟飞行已支持播放控制和轨迹显示。** 启动两个仓库的开发服务，用管理员账号登录，在“模拟飞行”中选择“模拟A · 云杉试验场”和航线 `A01`。点击“开始飞行”，无人机以 5 米/秒爬升，模拟时间 10 秒时高度为 50 米，20 秒时停在 100 米。试着暂停、切换到“跟随”，再以 2 倍速继续。橙色表示已飞轨迹，蓝色表示剩余航线。

**飞行告警已接入。** 用上述 `A01` 航线飞行时，第 2、4、6 秒依次进入警戒圈、反制圈、核心圈，越过第 14、16、18 秒后逐级降级并解除。右侧“飞行告警”显示当前最高等级、距中心的水平距离和高度。点开任一事件可查看当时的经纬度和全部命中圈层。窄屏可点右上角的“飞行告警”打开列表。

**单次模拟飞行回放。** 飞行中进度条只读。自然完成或手动结束后点“回放”，拖动时间轴，或点事件旁的定位图标查看当时的画面。回放默认停在起点，支持倍速播放、前后跳转 5 秒，时间轴获得焦点后可用左右键逐秒查看。手动中止后只能回看实际飞过的部分。

切到后台会自动暂停，返回后手动继续。“退出回放”恢复原来的飞行结果。“重新飞行”使用同一份数据从头开始。“重新配置”可改选 `A02`。本次飞行及告警只留在页面内存中，重飞、重新配置、刷新或离开后清除。详见[阶段 12 的实现和验收记录](docs/无人机模拟飞行与告警分阶段实施任务.md)。

## 检查命令

- `pnpm lint`：检查 TypeScript 和 React 代码。
- `pnpm test`：检查请求处理、异步保护和空间业务规则；编译前清理旧测试产物。
- `node --test --test-force-exit tests/airlinePage.test.mjs tests/keyUnitPage.test.mjs tests/mapTools.test.mjs`：页面与地图工具回归；全部断言执行完毕后退出，避免本机 JSDOM 后台计时器持续等待。
- `pnpm build`：类型检查并构建生产前端。

页面测试中的 `tests/fixtures/` 只用于自动化测试，不向应用提供接口，也不参与生产打包。生产部署需要为同源 `/api` 配置反向代理；Vite 开发代理不能随静态文件部署。

## CesiumJS 本地配置

项目使用原生 CesiumJS，并由 Vite 在开发和构建阶段提供 `Workers`、`ThirdParty`、`Assets`、`Widgets` 静态资源。

本地开发要求 Node.js 22 或更高版本、pnpm 10。安装依赖后，在项目根目录创建不会提交到 Git 的 `.env.local`：

```dotenv
VITE_CESIUM_ION_TOKEN=your_cesium_ion_token
```

然后启动项目：

```powershell
pnpm.cmd dev
```

登录后访问 `/#/getting-started/hello-world`，可检查 Cesium ion 全球影像和 World Terrain 是否正常加载。

`VITE_` 环境变量会进入浏览器产物，因此 Cesium ion Token 并不是真正的服务端密钥。开发和生产应使用不同 Token；生产 Token 只授予场景所需的 `assets:read` 权限，并在 Cesium ion 后台限制允许访问的资产和 GitHub Pages URL。

## GitHub Pages 历史部署配置

当前工作流自动发布 main 分支。本分支依赖真实后端，单独发布到 Pages 不会自动具备 API 服务。本分支生产构建默认使用网站根路径 `/`，Pages 工作流会显式覆盖为仓库子路径；单实例部署方案见上面的部署文档，尚未实际发布到目标服务器。

仓库的 Pages 工作流要求存在名为 `VITE_CESIUM_ION_TOKEN` 的 Actions Secret。工作流会在构建前检查该值，并通过现有 `VITE_BASE_PATH` 让 Cesium 静态资源从仓库子路径加载。

如需在 GitHub Pages 使用天地图，还需要配置可选的 `VITE_TIANDITU_TOKEN`：

1. 打开 GitHub 仓库，进入 **Settings → Secrets and variables → Actions**，选择 **Secrets → New repository secret**。
2. 名称填写 `VITE_TIANDITU_TOKEN`，值填写天地图 Key，保存为仓库级 Secret。不要将实际 Key 写入仓库文件。
3. 将包含当前工作流配置的代码推送到 `main`。工作流会将该 Secret 作为构建环境变量，完成后自动部署 Pages；之后更新 Secret 时，需要在 **Actions → Deploy GitHub Pages → Run workflow** 重新构建和部署。
4. 打开 Pages 中的“天地图基础测试”或“杭州示例 → 边界分层”，验证天地图底图及注记。没有配置天地图 Key 时，边界页仍可使用默认 OSM。

GitHub Secret 避免将 Key 直接写入仓库，但 `VITE_` 变量会在构建时进入浏览器代码；天地图请求的 URL 也会包含 Key，因此访问者可以查看它。请按天地图提供的能力限制 Key 的使用范围和配额，不要将它当作只能由服务器读取的私密凭据。
