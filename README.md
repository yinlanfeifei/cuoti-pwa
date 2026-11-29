# 错题本 PWA · 西安高新一中初二

一款面向初二学生的错题管理 PWA：拍照录入 → AI 识别 → 变式练习 → 随机复习 → WorkBuddy 同步。
纯前端零依赖，任何静态托管均可部署。

## 目录结构

```
cuoti-pwa/
├── index.html            # 单页应用入口（五个页面容器 + 底部导航）
├── style.css             # 全局样式（护眼浅灰绿主题）
├── app.js                # 全部业务逻辑（含中文注释，方便微调）
├── sw.js                 # Service Worker（离线缓存）
├── manifest.webmanifest  # PWA 清单（安装到桌面必需）
├── icons/                # 应用图标 192 / 512 / maskable
├── WorkBuddy初始化指令.md
└── Kimi错题识别提示词.md
```

## 快速开始（本地测试）

由于摄像头和 Service Worker 要求安全上下文，本地测试推荐两种方式之一：

```bash
# 方式一：python 自带静态服务器（localhost 属于安全上下文）
cd cuoti-pwa && python3 -m http.server 8080

# 方式二：用 mkcert 生成本地 HTTPS 证书后 serve
npx serve --ssl-cert cert.pem --ssl-key key.pem .
```

手机与电脑同一 WiFi 时，用 `https://电脑IP:端口` 访问即可真机测试摄像头。

## 免费 HTTPS 托管方案（任选其一）

| 方案 | 特点 | 步骤 |
|---|---|---|
| **GitHub Pages**（推荐） | 免费、自带 HTTPS、可绑自定义域名 | 1. 新建 GitHub 仓库 → 上传本目录全部文件；2. Settings → Pages → 选择 main 分支根目录；3. 几分钟后得到 `https://用户名.github.io/仓库名/` |
| **Vercel** | 自动 HTTPS、全球 CDN | 1. 把代码推到 GitHub；2. vercel.com 用 GitHub 登录 → Import 该仓库 → Deploy；3. 得到 `https://xxx.vercel.app` |
| **Cloudflare Pages** | 免费额度大、国内访问相对好 | 1. 登录 dash.cloudflare.com → Workers & Pages → Create → Pages；2. 连接 GitHub 仓库直接部署 |
| **Netlify Drop** | 免注册拖拽即部署 | 1. 把本目录打包 zip；2. 打开 app.netlify.com/drop 拖入；3. 自动分配 `https://xxx.netlify.app` |

> ⚠️ 必须 HTTPS：`<input capture>` 调用摄像头、`serviceWorker`、PWA 安装三者都要求安全上下文（HTTPS 或 localhost）。

## 手机上安装到桌面

- **iPhone / iPad**：Safari 打开应用 → 底部分享按钮 →「添加到主屏幕」
- **安卓 Chrome**：菜单（右上角 ⋮）→「安装应用」或「添加到主屏幕」

安装后全屏运行、无浏览器地址栏，体验与原生 App 一致。

## 使用流程

1. **设置页**填写 Kimi/Moonshot API Key 与 WorkBuddy 地址（Key 只存在本机浏览器）
2. **录入页**拍照或从相册选图 → AI 自动识别 → 核对/微调字段 → 保存（自动同步 WorkBuddy）
3. **错题库**按科目/知识点/掌握度/时间筛选，支持题干搜索；点进详情看原图、解析、变式题
4. **复习模式**随机抽题（未掌握优先）→ 隐藏答案做题 → 核对 → 一键打掌握标记，复习次数自动累计

## WorkBuddy 接口约定

应用会请求 `{wb_url}/api/records`（GET 拉取 / POST 新建 / PUT 更新 / HEAD 探测）。
在 WorkBuddy 工作台中按《WorkBuddy初始化指令.md》建好表格与 API 端点后，把端点地址填到设置页即可。
若暂时没有 WorkBuddy，应用可独立使用（数据存本机浏览器，同步报错不影响保存）。

## 微调指南（app.js 中搜索关键词）

- 换主题色：改 `style.css` 顶部 `:root` 变量
- 调整图片压缩质量：`compressImage()` 的 `maxSide / quality` 参数
- 修改 AI 输出字段：搜 `DEFAULT_AI_PROMPT`
- WorkBuddy 字段映射：搜 `recordToWorkBuddy / workBuddyToRecord`
- 复习抽题策略：搜 `pickNext()`
