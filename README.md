# Magpie Hub

![四个侧栏页面示意图 · Four sidebar views with sample data](images/cover.png)

在 Orca 侧栏查看 Magpie 的 Agent、额度、用量和路由。遇到一次异常请求时，打开路由记录就能检查它经过的模型和供应商，再点脱敏标记查看对应记录。返回时可以接着看刚才的请求。

## 在 Windows 上使用

1. 安装 Orca 1.4.300 或更高版本，并将 Magpie 安装到 `%USERPROFILE%\AppData\Local\Programs\magpie\magpie.exe`。
2. 启动 Magpie，在 Orca 插件市场搜索 **Magpie Hub** 并安装。也可以在 Git 安装框中填写仓库地址，末尾加上 `#` 和所需版本标签。
3. 点击侧栏喜鹊图标打开面板。点击面板顶部的喜鹊可打开 Magpie 桌面窗口。

| 入口 | 可以做什么 |
| --- | --- |
| Agent | 检查连接状态，切换账号，进入对应供应商的编辑器。 |
| 额度 | 查看账号剩余额度。左下角 GPT 的两个百分比依次表示 5 小时和 7 天的剩余比例，同套餐按可见账号取平均。 |
| 用量 | 选择统计周期、日期、供应商和设备，打开对应的请求明细。 |
| 路由 | 滚动查看最近的请求，点击一条查看详情。新请求到达时，详情保留当前选择。 |

![路由与脱敏记录示意图 · Illustrated route and masking record](images/routing.png)

### 本地服务与数据

插件使用 Orca 的受信任工作进程，在本机回环地址按需启动 Magpie Web。侧栏可以修改 Magpie 配置、安装和管理 Magpie 插件，并在查看密钥或脱敏详情时读取敏感原文。插件搜索和安装会通过 Magpie 访问相应的软件源。

眼睛按钮控制账号信息的显示，选择保存在 Orca 的插件存储中。分享屏幕前请关闭包含密钥、请求正文或脱敏原文的详情。

## English

Use Magpie from the Orca sidebar on Windows. Inspect a request, follow its route through models and providers, then open its masking record. Returning takes you back to the request you selected.

1. Install Orca 1.4.300 or later and Magpie at `%USERPROFILE%\AppData\Local\Programs\magpie\magpie.exe`.
2. Start Magpie and install **Magpie Hub** from Orca’s community catalog. For a specific Git version, append `#` and the release tag to the repository URL.
3. Open the sidebar using the magpie icon. The bird in the panel header opens the desktop app.

| Tab | What you can do |
| --- | --- |
| Agents | Check connections, switch accounts and open the corresponding provider editor. |
| Quotas | Check remaining allowances. The two GPT percentages in the status bar show the 5-hour and 7-day windows, averaged across visible accounts on the same plan. |
| Usage | Filter by period, day, provider and computer, then inspect matching requests. |
| Routing | Scroll recent requests and select one to inspect. The selected request stays in view as new requests arrive. |

### Local service and data

The trusted worker starts Magpie Web on a loopback address as needed. The sidebar can change Magpie settings, manage and install Magpie plugins, and retrieve keys and original values for detail views. Plugin searches and installations contact the relevant registries through Magpie.

The eye button controls account visibility. Orca stores that preference for this plugin. Close views containing keys, request bodies or original values before sharing your screen.

The sidebar adapts the Magpie desktop frontend. See [third-party notices](THIRD_PARTY_NOTICES.md).
