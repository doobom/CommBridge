# CommBridge

> 串口 + 网络一体化调试工具（Serial & Network Debugging Tool）
> 跨平台：Windows / macOS ｜ 技术栈：Electron + React + TypeScript + serialport

CommBridge 面向嵌入式 / 智能化弱电 / 物联网工程师，把「串口调试助手」与「网络调试助手」合二为一，支持多会话并行、HEX/ASCII 双模收发、时间戳、转义字符、定时发送、快捷指令、常用校验计算与日志保存。

---

## 功能特性

- **串口（Serial）**
  - 自动扫描可用端口（含厂商信息）
  - 波特率 300–921600、数据位 5/6/7/8、停止位 1/1.5/2
  - 校验位 none / even / odd / mark / space
  - 流控：无 / RTS-CTS 硬件 / XON-XOFF 软件
  - 实时 RTS / DTR 控制（**默认关闭**，按需开启）
- **网络（Network）**
  - TCP 客户端、TCP 服务端（多客户端接入，广播下发）
  - UDP 收发（可指定本地端口与目标）
  - **MQTT 客户端**：Broker URL（`mqtt://` / `mqtts://` / `ws(s)://`）、ClientID、用户名/密码、订阅主题（多个用逗号分隔，支持 `+`/`#`）、发布主题、QoS 0/1/2、Retain；订阅报文进 RX，发布走 TX，断线自动重连
  - **MQTT mTLS**：使能开关 + 可选 CA 证书 / 客户端证书 / 客户端私钥（PEM 文件选择），可切换是否校验服务端证书链
- **收发与展示**
  - HEX / ASCII / 混合（Wireshark 风格）三模式显示
  - 每条报文带毫秒级时间戳，可显隐
  - 自动滚动、行数 / 字节统计、一键清空
  - 会话日志保存为本地文件
- **发送增强**
  - 文本 / HEX 双模输入
  - 转义字符：`\r \n \t \0 \\ \xHH \uXXXX`
  - **发送框动态校验字段**：在报文后追加 `\[N:re(calc(start,end,ALGO))]` 即可自动计算并填入校验字节（`re`=翻转字节序，`end=-1`=到校验位前）
  - 定时 / 循环发送（自定义间隔）
  - 发送历史（最近 30 条，随配置持久化）
  - 快捷指令（自定义别名、保存、一键发送 / 填入；可随时**改名 / 编辑内容**）
  - 动态校验「设置面板」：选择算法 / 字节数 / 计算区间 / 字节序，预览片段后一键插入
  - **帧封装 / 自定义附加位（顶栏「⊞ 帧封装」）**：独立于报文内容的「帧头 + 正文 + 帧尾」方案，可保存多套并一键启停；发送框下方不再重复放置入口
    - 段类型：**固定字节**（ASCII/HEX + 转义，即自定义字符串）、**校验**（算法 / 宽度 / 计算区间 / 字节序）、**报文长度**、**自增流水号**（起始 / 步进 / 上限回绕）、**时间戳**（秒 / 毫秒）
    - 校验 / 长度段默认计算「本段之前已生成的全部字节」，放帧尾即可覆盖帧头 + 正文；也可用起始/结束字节限定区间
    - 启用后自动套用到发送框、快捷指令、定时发送；作用域可选「含批量发送」。**自动应答回复不套用**（避免封装后环回误匹配）
    - 实时预览最终帧（HEX + ASCII + 分段明细），流水号随配置持久化并可重置
  - 可选「附加 \r\n」「发送后清空」
- **现场调试增强（v1.7，全部挂在数据视图 / 配置栏 / 设置里，顶栏按钮与顺序不变）**
  - **报文搜索 / 过滤 / 高亮**：文本 / HEX 字节 / 正则三种模式，按 RX / TX / 系统方向过滤、区分大小写，命中片段实时高亮；HEX 模式忽略空格，非法正则只按方向过滤而不清空视图
  - **Δt 与帧边界**：逐行显示与上一行的时间差，按静默间隔 + 方向切换自动切帧并标记帧号，间隔随配置保存
  - **帧比对**：点击两条日志作为 A / B，逐字节差异高亮，统计相同 / 差异 / 仅一侧有的字节
  - **速率与稳定性统计**：最近 30 秒 RX / TX 速率曲线、累计字节与帧数、峰值、最小 / 平均 / 最大帧间隔
  - **工作区快照**：设置里导出 / 导入整份配置（会话、规则、快捷指令、方案、设置、虚拟串口映射）；默认剔除 MQTT 密码，导入前二次确认并自动规整旧版 / 缺字段快照，指向已失效会话的虚拟串口规则会被剔除
  - **TCP 服务端定向下发**：配置栏「下发目标」可选广播或某个客户端；客户端列表实时同步，目标断开自动退回广播
  - **断线自动重连 / 串口热插拔自动重开**：配置栏开关 + 间隔，掉线 / 报错后按间隔重试；设备重新插入时自动重开，MQTT 仍用客户端库自身重连
  - **录制 + 按原始节奏回放**：录制 JSON 自描述文件，0.25x–8x 倍速回放，TX 真实发出、RX 本地重现为 `replay` 标记行
  - **轻量协议字段解析**：`name,offset,length,type,endian,radix` 文本模板（支持负偏移），内置 Modbus RTU / DL/T645；**自定义模板可命名别名、另存为多套、切换 / 保存 / 重命名 / 删除**，随配置持久化
  - **完整串口信号线栈**：输入 CTS / DSR / DCD / **RI**（重建原生 `get()` 补上 `MS_RING_ON` / `TIOCM_RI`）+ 输出 RTS / DTR 回显 + BREAK 控制；驱动不报的线显示 `?` 而非误报低电平
  - **UDP 广播 / 组播**：`SO_BROADCAST`、`addMembership`、组播网卡与发送目标自动切换
  - **文件 / 二进制流发送**：主进程按块读取，逐块复用当前会话发送通道，可调分块大小与块间隔，实时进度、随时停止
- **界面与稳定性整改（v1.7.1，依据真实崩溃日志）**
  - **修复输入 `[]` / 未闭合动态校验字段时的渲染期白屏**：`tokenize(text, tolerant)` 把「预览路径」与「发送路径」分开——渲染预览宽容解析，未闭合 `\[` 片段按普通文本显示；点击发送仍严格拒绝。另加 `safeFindVarName()` 兜底与渲染异常回归单测
  - **顶栏布局不变**：语言 / 外观按钮已收敛到设置；置顶倒数第二、设置最后；帧封装只保留顶栏一个入口
  - **左侧栏可收起**：`« / »` 切换 248px 完整栏与 44px 图标导轨，收起后仍可切换会话与新建会话，状态随配置保存
  - **解析模板别名与多套保存**：见上；旧版单一 `dissectDef` 草稿在配置加载 / 快照导入时自动升级成一套可命名模板，不丢历史规则
  - **串口协议栈完整**：见上；随包携带重建的 `node.napi.node`，`verify-native.cjs` 用 SHA-256 校验发行包内确为补过 RI 的版本
- **界面与交互精修（v1.8）**
  - **关闭按钮 hover 贴边铺满**：`.win-ctrls` 用负 margin 抵消顶栏右 padding 与底边框，悬停红底覆盖按钮全高并贴齐窗口右边缘
  - **配置栏控件等高**：自动重连时间、串口刷新 / 信号线按钮等统一 28px；样式只在 `.config-bar` 作用域生效，不影响数据视图的紧凑控件
  - **TCP 服务端下发目标**：固定宽度改为弹性 `select`（190–300px）+ `title` 完整地址 + 「客户端」清单浮层，可搜索、复制地址、设为目标、恢复广播；IPv6 / 长主机名不再被截断
  - **hover 提示浮窗**：UDP「组播组」、MQTT「订阅主题」旁的 `i` 图标用 `data-tip` + CSS `::after` 显示多行说明，替代被截断的 placeholder，键盘 focus 同样可见
- **变量与长帧（v1.8）**
  - **捕获宽度分级到 255 字节**：`\[N:#name]` / `\[N]` / `\[N:gets(#name)]` 的 N 支持 1–255（`MAX_CAPTURE_WIDTH`）；`\[N:calc(...)]` 校验字段仍严格 1–8（`MAX_CHECKSUM_WIDTH`），因为校验值最多 64 位
  - **全局变量表**（设置 → 全局变量）：名称 / 值 / 编码（`utf8` / `hex` / `u8` / `u16le|be` / `u32le|be`）/ 只读 / 持久化，随 `commbridge.config.json` 保存；工作区快照导出时自动剔除名称含 `token` / `key` / `password` / `secret` 的凭证类变量值
  - **发送引用**：发送框与批量步骤支持 `\[var(#name)]`，发送时替换为编码后的字节；变量值只做字节插入，**不进入 `evalArithmetic()` / `evalComputedField()`**，避免表达式注入
  - **自动应答联动**：规则可勾「写变量」把捕获字节回写变量表；回复可用 `\[var(#name)]` 引用；内置只读变量 `sys_ts`（毫秒时间戳）/ `sys_counter`（命中计数）/ `sys_rx`（本帧字节），优先级为「全局变量 < 内置 < 本帧捕获」
  - 变量名白名单 `^[A-Za-z_]\w*$`（最长 64），值上限 4096 字符；只读变量与非法名称不会被覆盖
- **HTTP / JSON 与工具箱（v1.8）**
  - **HTTP 响应 body 剥离**：字节级 latin1 风格扫描 `\r\n\r\n` / `\n\n`（避免 UTF-8 解码后 `subarray` 偏移错位），解析 headers、`Content-Length` 完整性与 charset；`chunked` / `gzip` 明确给出 warning 而非静默截断
  - **数据视图「{ } JSON」面板**：格式化最新 RX 帧、显示状态行 / Content-Length / body 完整性、列出所有字段路径，支持复制路径与「存为全局变量」
  - **自动应答 JSON 规则**：`AutoReplyRule.matchKind = 'pattern' | 'json'`，按 `$.code` 路径取值与期望值比较（留空=字段存在即命中，`!=xxx`=不等于），可把任意 JSON 字段绑定到全局变量供回复引用
  - **「∑ 工具箱」多 tab 抽屉**：把原单功能校验工具升级为「校验计算 / Base64 编解码 / JSON 格式化」三个标签，顶栏按钮数量与顺序不变；Base64 支持 UTF-8 / HEX 输入输出、URL-safe（`-_`）、去 `=` 填充、MIME 76 字符折行、忽略空白、结果互换与错误码中文提示，纯函数放在独立的 `utils/base64Text.ts`，不污染 IPC 用的 `utils/base64.ts`
- **虚拟串口桥（v1.9，入口在数据视图工具栏「⇄ VSP」）**
  - **双后端**：① 真 COM 口 —— 依赖用户预装的 com0com / VSPD 内核驱动端口对，CommBridge 打开其中一端，复用 `serialport` 的 `get()` / `set()` 完整读写 CTS / DSR / DCD / RI / RTS / DTR / BREAK；② 内置 TCP + RFC 2217 —— `net.createServer` 监听 `127.0.0.1`，零管理员权限、零驱动，可配合 `com2tcp` / `hub4com` 让只认 COMx 的老软件接入
  - **每会话独立映射**：一个会话一条规则，TCP 端口 / 串口端点冲突在保存时明确拦截；规则随 `commbridge.config.json` 持久化，重启自动重建上一轮运行中的映射
  - **原样透传**：桥接字节不套帧封装、动态校验字段与 `\[var(#name)]` 变量替换；主数据区把上位机进来的字节标为 `peer:'vsp'` 的 TX，远端回送上位机的转发只在 VSP 面板显示，避免主视图出现重复行
  - **信号线三态**：驱动不支持 / 未上报显示 `?` 而非低电平；TCP 后端通过 RFC 2217 `NOTIFY-MODEMSTATE`（DCD / RI / DSR / CTS 位）与 `NOTIFY-LINESTATE` 上报状态，**BREAK 与波特率 pacing 只上报状态，不产生真实电平时序**
  - **安全边界**：只用 `serialport.list()` 枚举端口 + 手工指定端口对两端，不调用外部 `setupc.exe`；只检测与引导，不安装、不分发任何内核驱动；TCP 后端默认只监听本机
  - **启动前置校验**：桥接只在目标会话已打开时允许启动，未连接时明确拒绝；程序重启或导入工作区快照只恢复规则，等会话真正连上才自动重建上一轮运行中的映射，不把上位机字节写进空连接
  - **端口对自检**：规则表「自检」按钮对真 COM 口后端临时打开对端端口、写入固定探针并读回，验证端口对方向与驱动透传（对端被上位机占用时明确提示，结束后立即释放）；TCP 后端验证本地端口可连接与 RFC 2217 `COM-PORT-OPTION` 协商。自检不向远端会话注入任何字节
  - **布局约束不变**：入口挂数据视图工具栏，顶栏按钮数量与顺序不变；运行时依赖仍只有 `serialport` / `mqtt`
- **「关于」栏目与发行自动化（v1.9.1）**
  - **设置 → 关于**：显示版本号、联系邮箱 `commbridge@def.run`、Electron / Node / Chromium 版本、平台与架构、配置文件路径与日志目录；`mailto:` 与 GitHub 外链统一交给系统浏览器打开
  - **一键复制诊断信息**：把上述运行环境数据复制到剪贴板，反馈问题时随错误日志一并附上，便于定位版本与运行环境差异
  - **CI 编译修复**：Windows runner 打包步骤改用 `shell: bash` 并给 `-c.xxx=yyy` 参数加引号，消除 PowerShell + `npx.cmd` 的参数拆分；追加 `--publish never` 关闭 CI 检测触发的隐式发布
  - **Release 增强**：每次发布附带 `SHA256SUMS.txt` 校验和与按提交记录自动生成的变更日志；macOS 构建补齐与 Windows 一致的 `verify` / 双 `tsc` 门禁
- **发行加固（v1.9.2）**
  - **macOS 双架构产物修复**：`dmg.artifactName` 加 `${arch}`，x64 与 arm64 不再写同一文件互相覆盖；`verify-mac.cjs` 在上传前校验两个带架构后缀的 dmg、UDIF trailer、`Info.plist` 版本与 darwin 原生模块裁剪
  - **macOS afterPack 路径修正**：资源目录按平台解析，macOS 分支不再跳过 prebuild 裁剪，发行包去掉 9 个无关平台的原生二进制
  - **发布防误发**：`check` 校验 semver、统一输出 `tag` 给下游 job，同名 tag 已指向其它提交时拒绝 `--clobber` 覆盖，重跑同一提交仍幂等
  - **「关于」可测化**：诊断文本抽为 `src/utils/appInfo.ts` 纯函数（`formatDiagnostics` / `isAppInfo`），补 6 项单测；字段缺失逐项降级为 `-`，不整体失效
  - **签名凭据预留与人工验收清单**：CI 仅在 Secrets 非空时导出签名 / 公证变量，未配置时保持未签名产物不变；README 新增 10 项人工验收清单（真 COM 端口对、双架构 dmg 等）
- **数据转发（⇄ 转发）**
  - 将「源会话」**收到的数据**自动发往一个或多个「目标会话」
  - 典型场景：串口收到数据 → 转发到已连接的 TCP 连接发走
  - 仅转发真正收到的数据，目标需处于打开状态；规则本地持久化（localStorage）
- **批量发送（▶ 批量）**
  - 方案管理：多套方案，每套含多条命令，可新增 / 编辑 / 删除 / 上下排序
  - 每条命令独立设置：**发送前延时**、**重复次数**、**重复间隔**；可随时停止并查看进度
  - 命令内容支持全部转义与动态校验字段
  - **从发送历史导入**步骤；方案 **JSON 导入 / 导出**，便于现场复现与备份
- **自动应答（↩ 应答）**
  - 规则化「收到什么 → 回什么」：按报文格式匹配变量字段，命中后在同一会话自动回复
  - 接收模式：`\[N:#name]` 捕获 N 字节为变量、`\[N]` 跳过 N 字节、`\[N:calc(...)]` / `\[N:re(calc(...))]` 对已匹配字节做校验比对；**捕获 / 跳过 / 回填宽度支持 1–255 字节**，校验字段 1–8 字节
  - 回复模式：`\[N:gets(#name)]` 回填捕获变量、`\[N:re(gets(#name))]` 小端回填、`\[N:calc(...)]` 对已生成回复字节算校验、`\[var(#name)]` 引用全局变量
  - **变量与 JSON 联动**：规则可勾「写变量」把捕获字节回写全局变量表；也可切换「JSON 字段」匹配，自动剥离 HTTP 响应头后按 `$.code` 之类的路径判定条件，并把任意字段绑定到变量供回复引用（详见 v1.8 段落）
  - **流式拼帧**：按静默间隔分帧，一帧分多次到达也能正确匹配；支持帧前噪声跳过、背靠背多帧连续消费；静默超时可配（默认 80ms）
  - 规则可按会话限定作用域、单独启停；首条命中即回复；**仅 RX 触发**；RX 抑制按「规则 + 会话」**独立计算**（默认 50ms），一条规则应答不阻塞其他规则
  - **样例学习 + 在线调试器**：粘贴真实帧、点选变量字节即可生成接收模式；输入模式即时查看匹配结果、捕获变量与回复帧
  - 编译期校验模式语法，运行期记录每条应答结果
- **变量递增扫描发送（⤴ 扫描）**
  - 把报文中**任意一个字节**设为变量，按「起始值 → 最大值」逐条发送，每条独立延时，到顶即停止本轮；可配置步长、开始前等待、整轮重复次数，随时停止并查看进度
  - 变量字段：`\[N:var(#name)]`（大端）/ `\[N:re(var(#name))]`（小端），支持 1–8 字节
  - **校验永远正确**：每帧先替换变量字节，再按 token 顺序重新计算模板里的 `\[N:calc(...)]`，校验字段看到的是替换后的字节，不会「先算校验再改字节」
  - **点选字节自动改写**：粘贴原始报文 → 字节预览条里点一下目标字节，模板自动插入变量字段；可载入用户示例 `\x9A\x04\x01\x00\x0A\xdd\[1:calc(1,-1,XOR)]` 一键演示
  - 帧预览显示前 6 帧的实际 HEX（含每帧重算后的校验），方案可增删改并随配置持久化；支持十进制与 `0xNN` 数值输入
  - **从接收历史学习**：把当前会话最近收到的一帧导入为 `\xHH` 原始模板（点选变量字节后即可用）
  - **扫描结果回看 + 导出 CSV**：逐轮逐帧记录变量值、**实际发出的字节**（含帧封装后结果）与发送成败，最多 5000 条；CSV 带 BOM 与双引号转义，可与抓包结果直接对照；结果不写配置文件，重启即清空
  - 发送同样受「帧封装」作用域（含批量发送）影响
- **活动监控（▦ 监控）**
  - **设备多选**：在监控面板中勾选要监视的串口 / 网络会话（默认全部）
  - **设备详情**：按时间戳展示每个被监控设备的打开状态、已运行时长、**波特率 / 数据位 / 停止位 / 校验 / 流控 / RTS / DTR** 等打开详情，以及 RX / TX 字节数
  - **收发内容**：按时间戳逐条展示每个设备的「接收到的内容」与「发送的内容」（HEX + ASCII 双栏）
  - 实时事件日志：会话开关、异常，以及串口设备的插拔（插入 / 拔出）
- **配置持久化**
  - 整份应用配置（会话列表、转发规则、快捷指令、历史、主题、批量方案、自动应答规则与抑制窗口、帧封装方案、置顶状态、**界面语言**、**启动会话设置**、**扫描方案**、**自定义解析模板与别名**、**左侧栏收起状态**、**全局变量表中勾选持久化的变量**）自动保存为 **`commbridge.config.json`**，位于**可执行文件同目录**（便携 / 免安装场景也一并携带）
  - 安装目录只读时自动回退到浏览器 localStorage，不丢数据
- **运行错误 / 崩溃日志（⚠ 日志）**
  - 自动记录 **崩溃 / 错误 / 警告** 三类事件：主进程未捕获异常与 Promise 拒绝、渲染进程脚本错误 / Promise 拒绝 / 控制台错误、React 渲染异常、连接与发送失败、配置读写失败、preload / 页面加载失败、渲染进程与子进程异常退出
  - Electron `crashReporter` **仅在本地生成 minidump**（`uploadToServer: false`，绝不外传）；主进程同步 `appendFileSync` 写盘，崩溃前最后一条错误也不会丢
  - JSONL 单行结构，按天写入可执行文件同目录 `logs/commbridge-YYYY-MM-DD.log`；单文件超 5MB 自动分片（`.1.log` / `.2.log`），保留最近 14 天、最多 60 个分片；同类错误 2 秒内合并并标注被抑制条数
  - **全量脱敏**：收发报文内容、长 HEX / `\xHH` / base64 串、密码 / Token / API Key、证书与私钥路径都不会写入
  - 安装目录只读时自动回退 `userData/logs`；便携版用 `PORTABLE_EXECUTABLE_DIR` 定位真实 exe 目录，避免日志写进临时解压目录后退出即丢
  - 顶栏「⚠ 日志」抽屉：级别筛选 + 计数、关键词搜索（消息 / 堆栈 / 会话）、展开堆栈、导出 `.log`、清空、打开日志目录；显示实际日志目录与崩溃转储目录
  - 未读崩溃 / 错误以红色角标提示；上次异常退出（强杀 / 崩溃 / 未捕获异常）在下次启动顶部提示，可一键查看日志
  - React `ErrorBoundary` 兜住渲染期异常，避免白屏，并提供「重试 / 重新加载」
- **体验**
  - **程序内帮助（? 帮助）**：12 个分节的完整使用说明（快速开始、连接、发送语法、自动应答、帧封装与批量、变量扫描、设置/监控/转发、**错误与崩溃日志**、**数据视图分析工具**、**录制回放 / 文件流 / 连接增强**、**v1.8 全局变量 / JSON / 工具箱**、FAQ），支持**中英文关键词搜索**，随界面语言实时切换
  - **左侧栏收起**：`« / »` 在 248px 完整栏与 44px 图标导轨间切换；收起后仍能点图标切会话、点 `+` 新建会话，状态随配置保存
  - **外观模式**：在「⚙ 设置」里切换暗色 / 亮色主题，切换后立即生效并随配置持久化（顶栏不再单独放主题按钮）
  - **界面语言（中 / EN）**：在「⚙ 设置」的「界面语言」里选择；全量 UI 与运行时文案（连接状态、监控记录、系统日志、主进程状态栏、帮助文档）同步切换，随配置持久化（顶栏不再单独放语言按钮）
  - **顶栏布局**：工具按钮从左到右依次为扫描、转发、监控、批量、帧封装、应答、**∑ 工具箱**、日志、帮助；最右侧固定为「📌 置顶」（倒数第二）与「⚙ 设置」（最后），再往右是窗口最小化 / 最大化 / 关闭。v1.8 把校验工具升级为工具箱，**按钮数量与顺序均未变化**
  - **启动时默认打开会话**：在「⚙ 设置」开启后，程序启动自动新建一个指定类型的会话并选中；可选从已保存会话复制参数、可选新建后自动尝试连接
  - **窗口置顶（📌 置顶）**：一键切换，状态随配置持久化，重启自动恢复
  - 多会话标签并行工作
  - 无边框窗口（自绘标题栏 / 最小化 / 最大化 / 关闭）
  - 应用标题统一为 `CommBridge`（不再带「调试助手」副标题）

---

## 技术架构

```
┌─────────────────────────────┐
│ 渲染进程 (React + Vite)       │  UI / 状态 / 工具函数
│  - 会话管理、数据视图、发送面板 │
└────────────┬────────────────┘
             │  contextBridge (preload, 安全沙箱)
┌────────────┴────────────────┐
│ 主进程 (Electron Main)        │  持有所有连接，原生能力
│  - serialport  → 串口         │
│  - net / dgram → TCP/UDP      │
│  - mqtt        → MQTT Client  │
└─────────────────────────────┘
```

- 主进程独占串口与 Socket 连接，通过 IPC 以 **base64 Buffer** 收发数据，避免二进制跨进程损耗。
- 高速数据流采用 `requestAnimationFrame` 批量刷新，保证界面不卡顿。
- 串口原生模块（`@serialport/bindings-cpp`）使用 **NAPI** 预编译二进制，ABI 在 Node / Electron 间稳定，**无需本地 C++ 编译工具链**即可打包。

---

## 开发环境

```bash
# 1. 安装依赖（已验证 Node 22）
npm install

# 2. 开发模式（Vite + Electron 热更新）
npm run dev

# 3. 仅构建渲染/主进程产物（前置自动跑 check:i18n）
npm run build:renderer   # 输出 dist/

# 4. 运行单元测试（Vitest：校验 / 转义 / 动态校验 / 模式匹配与 255 宽度 / 帧封装 / 变量扫描 / 全局变量表 / HTTP-JSON / Base64 / RFC2217 编解码 / 虚拟串口规则 / 日志脱敏与轮转 / 过滤 / 帧分组 / 比对 / 快照 / 速率 / 回放 / 字段解析 / 解析模板别名 / 串口信号线 / 崩溃回归 / i18n，共 250 项）
npm test

# 5. 重新生成 Logo（SVG / PNG / 多尺寸 ICO，零第三方依赖）
npm run icon

# 6. 提交 / 打包前的完整门禁（i18n 完整性 + 单测 + 依赖审计）
npm run verify

# 7. 打包后校验发行产物（图标 / 版本信息 / zip EOCD / locales / prebuilds）
npm run verify:dist -- build-win29   # 参数是 electron-builder 的输出目录
```

### 构建前置门禁（防止静默回退）

`npm run build`、`npm run dist:*` 都已挂上 `check:i18n`，任一缺失译文都会**直接阻断构建**：

| 脚本 | 检查内容 |
|------|----------|
| `tools/check-i18n.cjs` | 所有 `t()` / `tr()` 中文 key 必须在 `en.ts` 中；译文非空；`{占位符}` 与中文 key 完全一致 |
| `tools/check-audit.cjs` | `npm audit --json`：**运行时依赖**（`mqtt` / `serialport`）被告警则阻断发行；dev-only 告警只提示不阻断（`--strict` 可改为全阻断） |
| `tools/verify-dist.cjs` | 发行产物三件套、zip EOCD、7 尺寸图标、主 exe `ProductName`、locales 裁剪、prebuilds 裁剪、`app.asar` / unpacked 体积 |
| `verify-native.cjs` | 真实加载 `node.napi.node` 并调用原生导出，而非只检查文件存在 |

`npm run verify` = `check:i18n` + `vitest run` + `check:audit`；`npm run dist:win:ci` = 构建 + 完整打包 + `verify:dist`。

---

## 打包发布

### Windows（已在本项目验证）

```bash
npm run dist:win
```

产物位于 `release/win/`：

| 产物 | 说明 | 启动方式 |
|------|------|----------|
| `CommBridge-Setup-<version>.exe` | NSIS 安装包（可自定义安装目录、桌面快捷方式） | 安装后**秒开**，日常使用推荐 |
| `CommBridge-Portable-<version>.exe` | 免安装单文件版 | 每次启动都会解压一次，方便 U 盘携带 |
| `CommBridge-<version>-win-x64.zip` | 解压即用版 | 解压一次，之后**秒开**，无需管理员权限 |

> **单文件版为什么慢？** electron-builder 的 NSIS portable 模板（`portable.nsi`）在每次启动时都会执行 `RMDir /r $INSTDIR` 清空临时目录，再把整个应用目录重新 `File /r` 解压一遍，退出时又删掉，没有缓存机制。这是 portable 单文件形态的固有限制，不是本项目的 bug。因此：要「单文件方便」就用便携版；要「打开快」就用安装包或 zip 解压版。
>
> 项目图标为 `build/icon.ico`（由 `npm run icon` 生成），可替换为品牌图标后重新打包。
> 运行后，整份配置会写到**可执行文件同目录**的 `commbridge.config.json`（便携版随程序目录走，安装版随安装目录走）。
> 若默认输出目录被占用（如防病毒软件锁文件），可用 `npx electron-builder --win -c.directories.output=<自定义目录>` 指定新目录重新打包。

### 本轮交付（v1.9.2）

完整 pack 输出目录为 `build-win29/`，命令与上一轮一致（不使用 `--pd`）：

```bash
npm run build
npx electron-builder --win -c.electronDist=electron-runtime -c.directories.output=build-win29
node tools/verify-dist.cjs build-win29
ELECTRON_RUN_AS_NODE=1 ./build-win29/win-unpacked/CommBridge.exe verify-native.cjs build-win29
```

| 校验 | 结果 |
|------|------|
| `verify-dist.cjs` | **PASSED**：7 尺寸图标、`ProductName` 品牌化、locales 仅 en-US / zh-CN、prebuilds 仅 win32-x64、`app.asar` 4.2 MB / `app.asar.unpacked` 0.3 MB、zip EOCD 完整 |
| `verify-native.cjs` | **PASSED**：真实加载 RI-enabled `node.napi.node`（SHA-256 一致）、`serialport` / `mqtt` 与 `main.js` 模块图均可加载 |
| `npm run verify` | **PASSED**：i18n 996 条 errors=0、250 项单测全绿、`npm audit` 运行时依赖 0 告警（dev-only 工具链告警不阻塞） |
| `tsc -p tsconfig.json` / `tsconfig.node.json` | 均 0 错误 |
| GUI 启动探测 | `LAUNCH_EXIT=124`（timeout 强杀，属预期）；应用日志无渲染脚本错误，仅有强杀产生的 `退出码 143` 与 GPU / Utility 子进程退出告警 |

### CI 完整打包（推荐）

仓库内有两个 workflow，职责分开避免重复构建：

| 文件 | 触发 | 职责 |
|------|------|------|
| `.github/workflows/release.yml` | push 到 `master` 且 `package.json` 变化、**版本号与父提交不同**；或手动 `workflow_dispatch` | 并行构建 Windows + macOS 产物，通过后创建 / 更新 `v<version>` 的 GitHub Release 并上传全部安装包 |
| `.github/workflows/windows-build.yml` | 仅手动 `workflow_dispatch` | 只打 Windows 包、不发布的临时构建场景 |

`release.yml` 的构建链：

```text
check（semver 校验 + 比较 HEAD/HEAD~1 版本 + 防同名 tag 覆盖，输出 version / tag / changed）
  ├─ build-win (windows-latest)：npm ci → verify → 双 tsc → npm run build
  │    → electron-builder --win（完整 pack）→ verify-dist → verify-native → upload artifact
  └─ build-mac (macos-latest)：npm ci → verify → 双 tsc → npm run build
       → 由 build/icon.png 生成 icon.icns → electron-builder --mac（x64 + arm64 dmg）
       → verify-mac.cjs → upload artifact
release (ubuntu-latest)：下载两份 artifact → 生成 SHA256SUMS.txt + RELEASE_NOTES.md
       → gh release create / upload（统一使用 check 输出的 tag，附带校验和与变更日志）
```

**发布防误发**：`check` 现在会拒绝非法 semver、输出统一的 `tag` 供所有下游 job 使用（不再各自拼接 `v$VERSION`），并在同名 tag 已指向**其它提交**时直接失败——避免 `--clobber` 悄悄覆盖已发布资产。重跑同一提交属于幂等操作，允许继续；确需跨提交重发时手动 `Run workflow` 并勾 `force`。

**macOS 架构覆盖修复（v1.9.2）**：`dmg.artifactName` 原为 `CommBridge-${version}.${ext}`，而 `mac.target` 同时构建 x64 与 arm64，CI 日志显示两次都写 `dist-mac/CommBridge-1.9.1.dmg`，后者覆盖前者——v1.9.1 的 macOS Release 实际只剩一个架构。现改为 `CommBridge-${version}-${arch}.${ext}`，两个 dmg 分别保留；`tools/verify-mac.cjs` 强制校验两个带架构后缀的 dmg、UDIF `koly` trailer、`Info.plist` 版本、`app.asar` 与 `darwin` 原生模块裁剪，缺失任一架构即 FAIL，防止该缺陷回归。该脚本在 Windows 上也可用模拟目录自测：完整产物 → `PASSED`（exit 0），去掉架构后缀 → `FAILED`（exit 1）。

**签名凭据已预留**：两个打包 job 用中立名称（`SIGN_CERT` / `SIGN_CERT_PASSWORD` / `NOTARIZE_*`）接收仓库 Secrets，仅在值非空时才 `export` 成 electron-builder 识别的 `CSC_LINK` / `CSC_KEY_PASSWORD` / `APPLE_*`，因此未配置证书时产物仍是未签名版本。**不能把这些变量直接写成空串**：v1.9.2 首次 CI 中 `CSC_LINK=''` 让 electron-builder 误判「证书已配置」，把项目根目录当证书文件解析并报 `⨯ … not a file`，导致 `build-mac` 失败（原判断「空串可安全跳过签名」已据此更正）。公证仍需 `afterSign` 钩子（`@electron/notarize`），本轮未引入，详见下方「代码签名与公证」。

两个打包步骤都设置 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` 指向 npmmirror，降低 Electron 与构建工具二进制下载失败的概率；`release` job 用 `fetch-depth: 0` 取回 tag 历史，用上一个 tag 到 HEAD 的提交记录生成变更日志，并把所有分发产物的 SHA-256 写成 `SHA256SUMS.txt` 一并上传（`sed` 去掉 artifact 子目录前缀，便于直接按下载文件名核对）。

**Windows runner 必须用 `shell: bash` 执行打包步骤**：GitHub Actions 的 Windows 默认 shell 是 PowerShell 7，`npx` 解析到 `npx.cmd` 时会把 `-c.directories.output=dist-win` 拆成两个参数，electron-builder 把后半段当成 `--config` 文件路径并报 `ENOENT`（2026-11-30 首次 CI 失败的根因，原始报错：`ENOENT: no such file or directory, open 'D:\a\CommBridge\CommBridge\.directories.output=dist-win'`）。两个 workflow 的打包步骤都显式指定 `shell: bash`、给参数加引号，并追加 `--publish never` 关闭 CI 检测触发的隐式发布。

该修复已用与 CI 完全相同的命令形式在本机 Git Bash 实测：`npx electron-builder --win --dir "-c.directories.output=dist-ci-check" --publish never` 输出 `appOutDir=dist-ci-check\win-unpacked`，未再出现 `ENOENT`，证明 bash 下 electron-builder 的 `-c.<dot.path>=value` 点号配置能被正确解析，根因确为 PowerShell 的参数拆分。CI 失败日志同时显示 `npm ci` / `verify` / 双 `tsc` / `npm run build` 全部通过，`GITHUB_TOKEN Permissions: Contents: write` 已生效，故障仅限打包步骤。

`afterPack.cjs` 按 `context.electronPlatformName` 裁剪串口原生 prebuild：Windows 保留 `win32-x64` 并注入 RI-enabled 补丁二进制，macOS 保留 `darwin-*` 且跳过 Windows 专用补丁。**资源目录必须按平台解析**：Windows / Linux 是 `<appOutDir>/resources`，macOS 是 `<appOutDir>/CommBridge.app/Contents/Resources`。v1.9.2 第二次 CI 由 `verify-mac.cjs` 发现 macOS 分支沿用了 Windows 路径，导致 `prebuilds` 找不到、裁剪整体跳过，`app.asar.unpacked` 里残留 9 个非 darwin 平台的 `.node`（日志 `foreign=9`，`afterPack` 打印 `dropped prebuilds: none`）；现已改为 `resolveMacResources()`，并在本地用模拟 app bundle 验证两个平台分别只剩 `darwin-*` / `win32-x64`。

> workflow 已随 v1.9.0 入库，`master` 上任何使 `package.json` 版本号变化的 push 都会自动触发 `Version release`（例如 v1.9.0 → v1.9.1；本轮 v1.9.1 → v1.9.2 的推送同样会触发）。也可在 Actions 页手动 `Run workflow` 强制重跑。仓库 Settings → Actions → General → Workflow permissions 需为 **Read and write**，否则 `GITHUB_TOKEN` 无法创建 Release；当前已确认生效。v1.9.1 与 v1.9.2 的四个 job（`check` / `build-win` / `build-mac` / `release`）均已全部 success 并发布 Release；v1.9.2 的 Release 含 6 个资产：x64 / arm64 两个 dmg、Windows 三个安装包与 `SHA256SUMS.txt`。

**刻意不使用 `--pd`**：复用模式会跳过 `electronLanguages` 清理、`afterPack` 钩子和主 exe 的 rcedit 品牌化，历史上有过「图标 0/7、ProductName=Electron、locales 未裁剪」的静默回退。CI 里每一轮都从干净目录完整 pack，并在上传前用 `verify-dist.cjs` / `verify-mac.cjs` 兜底。产物自检通过后才会上传，避免把退化产物当正式版发出去。

### 人工验收清单（CI 不覆盖）

CI 只能验证可自动化的部分：类型、单测、i18n、产物结构与模块加载。以下项目依赖真实硬件或交互桌面，必须在目标机器上人工验收，发布前建议逐项打勾。

| # | 项目 | 前置条件 | 操作与期望结果 |
|---|------|----------|----------------|
| 1 | 真 COM 端口对自检 | com0com / VSPD 已建立一对端口（如 COM10 ↔ COM11），上位机未占用对端 | 「⇄ VSP → 配置映射」新增真 COM 规则，会话打开后启动桥接，点「端口对自检」：探针读回成功、方向正确、结束后对端立即释放。若上位机已占用对端，应明确提示而非超时挂起 |
| 2 | 真 COM 双向透传 | 同上 | 上位机从 COM10 发字节 → 主数据区出现带 `vsp` 标记的 TX；远端回送 → VSP 面板 DCE→DTE 视角可见，主视图不重复出现同一行 |
| 3 | 信号线仿真 | 同上，驱动支持 `get()` / `set()` | 配置抽屉手动置位 RTS / DTR / BREAK，对端 CTS / DSR / DCD / RI 相应变化；驱动不报的线显示 `?` 而非低电平 |
| 4 | TCP / RFC 2217 自检 | 无需驱动 | 新增 TCP 规则并启动，点「端口对自检」：验证 `127.0.0.1:<port>` 可连接且服务端声明 `IAC WILL 44`（COM-PORT-OPTION），且不向会话注入探针字节 |
| 5 | 桥接启动前置校验 | 目标会话未连接 | 直接点规则「启动」应被拒绝并提示「会话未连接」；打开会话后可正常启动 |
| 6 | 快照自启边界 | 已导出含 `enabled` 映射的快照 | 关闭会话 → 导入快照 → 规则保留但**不启动**；重新打开会话后自动重建上一轮运行中的映射 |
| 7 | 设置 → 关于 | 安装版 / 解压版 | 版本号、Electron / Node / Chromium、平台架构、配置文件与日志目录均非空且与本机一致；「复制诊断信息」粘贴后为 6 行；邮箱与 GitHub 链接交由系统浏览器打开 |
| 8 | 外链协议白名单 | — | 非 `http(s)` / `mailto` 的链接不应触发系统打开（可在开发者工具注入 `window.open('file:///…')` 验证返回 deny） |
| 9 | 日志与配置落盘 | 分别在只读目录、可写目录安装一次 | 只读目录下配置回退 localStorage、`logs/` 回退 `userData/logs`，且「关于」显示的日志目录与实际写盘位置一致 |
| 10 | 双架构 dmg | macOS x64 与 arm64 机器各一台 | 分别下载 `CommBridge-<ver>-x64.dmg` 与 `-arm64.dmg`，安装后均能在对应架构启动，「关于」显示版本与文件名一致 |

> 真 COM 项（1–3）无法在 CI 覆盖：GitHub-hosted runner 没有内核驱动端口对，本程序也刻意不安装 / 分发驱动。公司受管机器建议使用微软正式签名的商业 VSPD；com0com 在 Win11 + Secure Boot / 内存完整性下可能报 Code 52。

### 代码签名与公证（未启用）

当前产物**未签名**：Windows SmartScreen 会提示「未知发布者」，macOS Gatekeeper 会拦截未签名且未公证的 app，需手动允许。这是有意的——签名证书与 Apple Developer 账号属于组织资产，不应写进仓库。CI 已预留接入点，配置以下仓库 Secrets 即可启用签名（无需改 workflow）：

| Secret | 平台 | 说明 |
|--------|------|------|
| `CSC_LINK` | Windows / macOS | 证书：`.p12` / `.pfx` 的 Base64 内容或可访问的文件 URL |
| `CSC_KEY_PASSWORD` | Windows / macOS | 证书密码 |
| `APPLE_ID` | macOS | Apple Developer 账号（公证用） |
| `APPLE_APP_SPECIFIC_PASSWORD` | macOS | App 专用密码 |
| `APPLE_TEAM_ID` | macOS | Team ID |

Windows 需 OV / EV 代码签名证书（EV 更快获得 SmartScreen 信誉）；macOS 需 Developer ID Application 证书，且**签名之外还须公证**：`afterSign` 钩子接 `@electron/notarize`，提交 `.app` / `.dmg` 给 Apple 并 staple 票据。该改动会新增构建期依赖，本轮为控制依赖面未引入。未配置 Secrets 时打包脚本**不会导出**这些变量，electron-builder 走未签名路径，产物与当前版本一致；请勿在 workflow 的 `env` 里把它们写成空串（原因见上文「签名凭据已预留」）。

### macOS（需在 macOS 机器上执行）

```bash
npm install
npm run dist:mac
```

产物为 `release/mac/CommBridge-<version>.dmg`（同时包含 x64 与 arm64）。

**macOS 串口权限提示：**
- 使用 `node-serialport`（非 Web Serial），通常不需要特殊 entitlements。
- 若系统提示「无法打开」，请先允许「系统设置 → 隐私与安全性」中的相应授权；USB 转串口芯片（FTDI / CP210x / CH340）需安装对应驱动。
- 如需对外分发，建议自行配置 Apple 开发者签名与公证（notarization）；当前 `mac` 配置未启用 `hardenedRuntime`，可按需开启。

> ⚠️ Windows 上**不能直接打包出 macOS 的 `.dmg`**，反之亦然——需在对应平台上构建。

---

## 图标与打包体积优化

### 图标

新 Logo 采用「双通道数据桥」概念：深色圆角底 + 左右端口竖条 + 上方蓝色 TX 右箭头 / 下方青绿色 RX 左箭头，对应串口「发 / 收」双通道。`tools/gen-logo.mjs` 是零依赖生成器（手写 SDF 圆角矩形、多边形射线法、4×4 超采样抗锯齿、PNG chunk / CRC32 / ICO directory），执行 `npm run icon` 会一次性生成：

| 文件 | 用途 |
|------|------|
| `build/icon-source.svg` | 矢量源文件 |
| `build/icon.png` (512×512) / `public/logo.png` | 高分辨率位图 |
| `public/logo.svg` | 顶栏 `<img>`、`index.html` favicon |
| `build/icon.ico` / `public/favicon.ico` | exe / 安装包图标、BrowserWindow 图标、备用 favicon |

ICO 内含 16 / 24 / 32 / 48 / 64 / 128 / 256 共 7 个尺寸，约 36 KB（旧版单张 256×256 ICO 约 264 KB）。主进程在 `app.isPackaged` 时从 `dist/favicon.ico` 取图标，开发时从 `build/icon.ico` 取图标。

### 体积 / 启动速度

`package.json` 的 `build` 段做了以下裁剪（都不影响运行时功能）：

- `electronLanguages: ["zh-CN", "en-US"]` —— 只保留中简 / 英文语言包，`locales/` 从 55 个 `.pak` 降到 2 个。
- `files` 负向规则 —— 排除 `**/*.map`、`*.ts` / `*.mts` / `*.cts`、`*.c` / `*.cpp` / `*.h`、README / CHANGELOG、`test` / `docs` / `examples` 等纯开发文件；`@types` / `undici-types` 这类只含类型声明的包也不进包。
- `react` / `react-dom` 已移入 `devDependencies` —— 它们由 Vite 打包进 `dist/assets/*.js`，不需要再以 node_modules 形式重复分发。
- `asarUnpack` 收窄为 `**/*.node` —— 只把原生模块实体解包到 `app.asar.unpacked`，JS 仍留在 `app.asar` 内。
- `scripts/afterPack.cjs` —— 打包后删除非 `win32-x64` 的串口 prebuild（android / darwin / linux / win32-ia32 等）与解包目录里残留的文档；许可证 / NOTICE 文本会保留。
- `compression: "normal"` —— 保持默认 LZMA 级别；`maximum` 体积收益很小却会拖慢解压，`store` 会让单文件体积膨胀到整个应用目录大小，均不采用。
- 额外产出 `zip` target —— 给「不想安装、又要秒开」的场景。

`tools/bench-startup.cjs` 是可重复的冷启动基准：把 `--version` 透传给内部 Electron 让它立即退出，测量启动器进程从拉起到退出的耗时，等价于「每次打开都要付的解压成本」。

```bash
node tools/bench-startup.cjs "release/win/CommBridge-Portable-1.9.2.exe" 2
```

### 优化效果（本机实测，Windows x64）

| 指标 | 优化前 | 优化后 | 变化 |
|------|--------|--------|------|
| `locales/` 语言包 | 55 个 `.pak` | 2 个（zh-CN / en-US） | −53 |
| `app.asar` | 10.5 MB / 1390 条目 | 3.9 MB / 937 条目 | −63% |
| `app.asar.unpacked` | 2.1 MB | 332 KB | −84% |
| `win-unpacked` 解压目录 | 370 MB | 314 MB | −56 MB |
| 便携版单文件 | 107 MB | 99 MB | −8 MB |
| 安装版单文件 | 118 MB | 109 MB | −9 MB |
| 便携版冷启动（2 次均值） | 26.4 s | 22.7 s | −14% |
| 解压版 / 安装版启动（3 次均值） | — | 0.65 s | 约为便携版的 1/35 |

> 上表为体积优化当轮的实测数据。后续新增中英文界面、程序内帮助、错误日志、v1.7 调试增强、v1.8 变量 / JSON / 工具箱与 v1.9 虚拟串口桥后，英文字典从 438 条增至 **996 条**，渲染端 JS 约 382 KB、`app.asar` 约 4.1 MB，其余裁剪项保持不变，量级不变。

> 冷启动仍有约 20 s，是 NSIS portable 每次重新解压 239 MB 的 Electron 主程序所致，体积裁剪只能线性改善，无法消除。若追求「打开即用」，请使用安装版或 zip 解压版——它们是一次性落盘，启动耗时与普通桌面程序相同。
>
> **已评估但未采用的方案**：`portable.useZip: true` 能让 NSIS 走 `File /r` 单遍解压（省掉 7z 解到临时目录再 `CopyFiles` 的第二遍 I/O），理论上更快；但 electron-builder 26 对 `makensis` 有 **4 分钟硬超时**（`builder-util/out/util.js` 中写死 `4 * 60 * 1000`，无配置项），314 MB 应用逐文件 zlib 压缩编译不完，实测直接报 `makensis.exe timed out after 4 minutes`。配合 `compression: "store"` 虽然能绕过超时，但单文件会膨胀到 ~314 MB，与「减小体积」目标冲突，故不采用。`compression: "maximum"` 只会拖慢解压，体积收益也极小。

---

## 使用说明

1. 左侧「新建会话」选择 **串口 / TCP 客户端 / TCP 服务端 / UDP / MQTT 客户端**。
2. 在顶部配置栏填写参数，点击「打开 / 连接 / 监听」。
3. 中部数据视图实时显示收发报文；右上角切换 HEX / ASCII / 混合 显示。
4. 底部发送框输入内容（ASCII 或 HEX），点击「发送」或按 `Ctrl/Cmd + Enter`。
5. 顶部「∑ 工具箱」含三个标签：**校验计算**（HEX 数据试算）、**Base64 编解码**（UTF-8 / HEX、URL-safe、去填充、MIME 折行）、**JSON 格式化**（可剥离 HTTP 头、压缩单行）。
6. 数据视图「保存日志」可将完整会话导出为本地 `.log` 文件。
7. 顶部「⇄ 转发」配置转发规则：先打开至少两个会话，选定源会话，逐条添加目标会话，添加规则即可生效；串口收到的数据会自动发往目标会话。
8. 顶部「▦ 监控」：先**勾选要监视的设备**，再按时间戳查看每个设备的打开详情（波特率 / 数据位 / 校验 / RTS / DTR 等）、接收到的内容与发送的内容，以及设备插拔事件。
9. 顶部「▶ 批量」建立方案与命令步骤，选已打开的目标会话后开始 / 停止，按延时与重复参数顺序发送。
10. 顶部「⊞ 帧封装」新建方案、逐段配置帧头 / 帧尾附加位，用示例正文实时预览最终帧，点击「启用此方案」后所有手动发送自动套用。
11. 顶部「↩ 应答」定义接收 / 回复模式与作用域，命中即自动回复；模式语法错误会在保存时提示。
12. 顶部「📌 置顶」切换窗口置顶；状态随程序一起保存。
13. 顶部「🌐 MQTT 客户端」新建会话，填 Broker / 主题 / QoS 后连接；订阅报文进 RX，发送走发布主题。Broker 要求 mTLS 时，开启「TLS / mTLS」并分别选择 CA 证书 / 客户端证书 / 客户端私钥（PEM 文件），按需关闭「校验服务端证书链」。
14. 顶部「⤴ 扫描」新建扫描方案，点「载入原始示例」后点选第 2 个字节把 `\x04` 设为变量，设置起始值 / 最大值 / 步长 / 每条延时，选已打开的目标会话后「开始扫描」。
15. 顶部最右侧「⚙ 设置」统一放置**界面语言**、**外观模式（暗色 / 亮色）**与「启动时默认打开会话」（可指定类型 / 参数模板 / 是否自动连接）；语言与主题不再占用顶栏按钮。倒数第二个「📌 置顶」仍可一键切换窗口置顶。
16. 顶部「? 帮助」打开**程序内使用说明**：13 个分节覆盖快速开始、连接、发送语法、自动应答、帧封装、变量扫描、设置/监控/转发、**错误与崩溃日志**、**数据视图分析工具**、**录制回放 / 文件流 / 连接增强**、**v1.8 全局变量 / JSON / 工具箱**、**虚拟串口桥**与 FAQ；支持中英文关键词搜索，随界面语言切换。忘了语法时优先查这里，不必翻文档。
17. 配置自动保存到**可执行文件同目录**的 `commbridge.config.json`：会话、转发规则、快捷指令、历史、主题、批量方案、自动应答规则、帧封装方案、扫描方案、**自定义解析模板与别名**、**左侧栏收起状态**、界面语言、启动会话设置与置顶状态都会随程序一起保留，拷贝整个目录即可迁移。
18. 顶部「⚠ 日志」查看**运行错误 / 崩溃日志**：按级别筛选、搜索消息 / 堆栈 / 会话、展开堆栈、导出 `.log`、清空或在资源管理器中打开日志目录；有新的错误或崩溃时按钮出现红色未读角标。日志按天写在 `logs/`（只读安装目录自动回退 `userData/logs`），保留最近 14 天，且**报文内容、密码、证书与私钥路径均已脱敏**。若上次运行被强杀或崩溃，下次启动顶部会提示「上次运行未正常退出」，点「查看日志」即可定位。
19. 数据视图工具栏「⌕ 搜索 / Δt / ⇋ 比对 / 📈 统计 / ⚙ 解析 / ⏺ 录制 / 📄 文件」是**可折叠面板**：搜索命中实时高亮；Δt 按间隔切帧；比对时依次点击两行作为 A / B；统计显示速率曲线与帧间隔；解析先点选一帧再按字段模板拆分，模板可在左侧文本框直接编辑——**输入别名后点「另存为」即可保存成一套自定义模板**，之后可下拉切换、点「保存」覆盖正文、点「重命名 / 删除」管理，多套模板随配置持久化；改动未保存时会显示「已修改（未保存）」。
20. 「⏺ 录制」只记录开始录制之后的新帧，可停止、保存为 JSON、载入他人录制；「按原节奏回放」按真实帧间隔发送并支持 0.25x–8x 倍速，RX 帧只本地重现。`📄 文件` 选择任意二进制文件，设定分块大小与块间隔后开始发送，进度可实时查看、随时停止。
21. 「⚙ 设置」的**工作区快照**可导出整份配置（默认剔除 MQTT 密码与凭证类变量值，可勾选包含）或导入替换当前工作区；导入会二次确认，并自动为旧版 / 缺字段快照补齐默认值、去重会话 ID、提示密码为空的 MQTT 会话；虚拟串口映射会一起迁移，指向已删除会话的规则自动丢弃。
22. **全局变量**：「⚙ 设置 → 全局变量」点「新增变量」，填名称（如 `dev_token`）、值、编码（UTF-8 / HEX / u8 / u16 / u32 大小端），勾选「随配置保存」；发送框点「变量」选它即可插入 `\[var(#dev_token)]`，发送时自动替换为字节。批量发送步骤里同样可用。
23. **自动应答写变量 / JSON 规则**：字节模式规则勾「写变量」后，`\[2:#addr]` 之类的捕获值会回写变量表；新建规则时把「匹配方式」切到「JSON 字段」，条件路径填 `$.code`、期望值填 `0`，在「取值绑定」里把 `$.data.token` 绑到变量名 `tok`，回复填 `ACK \[var(#tok)]` 即可按 HTTP 响应内容动态回复。
24. **JSON 面板**：设备返回 `HTTP/1.1 200 OK` + JSON body 时，点数据视图工具栏「{ } JSON」，面板自动剥离响应头、格式化 body 并列出字段路径；点「复制」取路径，点「存为变量」把字段值写进全局变量表。
25. **TCP 下发目标 / 输入提示**：TCP 服务端配置栏「下发目标」旁的「客户端」按钮可搜索、复制、一键设为目标或恢复广播；UDP「组播组」与 MQTT「订阅主题」旁的 `i` 图标悬停即可看完整用法。
26. **虚拟串口桥（无驱动）**：数据视图工具栏点「⇄ VSP」→「配置映射」，新增一条规则选会话、后端切到「TCP / RFC2217（无驱动）」、填本地端口（如 2217），保存后点「启动」。上位机软件用 TCP 连 `127.0.0.1:2217`；若它只认 COMx，用 `com2tcp --telnet \\.\CNCB0 127.0.0.1 2217` 之类命令配合 com0com 端口对接入。
27. **虚拟串口桥（真 COM 口）**：先用 com0com / VSPD 建好一对端口（如 COM10 ↔ COM11），在映射规则里把「CommBridge 打开的端口」设为 COM11、「留给上位机的另一端」设为 COM10，启动后上位机打开 COM10 即可与远端通信。驱动不随本程序分发，签名问题见下方「已知限制」。
28. **查看桥接数据**：VSP 面板按 DTE→DCE（上位机→远端）/ DCE→DTE（远端→上位机）双视角列出 HEX 与 ASCII、信号线状态与收发统计；主数据区里上位机进来的字节显示为带 `vsp` 标记的 TX。信号线可在配置抽屉里手动置位 RTS / DTR / BREAK。
29. **启动前置校验**：先在会话面板打开映射的会话，再点规则表的「启动」；会话未连接时启动会被拒绝并提示原因。重启程序或导入工作区快照后，映射规则会保留但不会立刻启动，等该会话连上才自动重建上一轮运行中的桥接。
30. **端口对自检**：映射运行中时点规则表「端口对自检」。真 COM 口后端会临时打开「留给上位机的另一端」，写入固定探针并读回，据此判断端口对方向与驱动透传是否正确（自检结束立即释放对端；若上位机已占用该端口会明确提示）；TCP 后端验证本地端口可连接且服务端已声明 RFC 2217 `COM-PORT-OPTION`。自检不向远端会话注入任何字节，反向通路请用真实报文确认。
31. **关于与诊断信息**：「⚙ 设置」拉到底部「关于」栏目，可查看版本号、运行环境（Electron / Node / Chromium）、平台架构、配置文件与日志目录，点「复制诊断信息」一键复制到剪贴板；联系邮箱 `commbridge@def.run` 与 GitHub 链接可直接点开。反馈异常时把这段诊断信息与「⚠ 日志」导出的 `.log` 一起附上。
22. 配置栏按会话类型提供更多现场能力：**TCP 服务端**选「下发目标」（广播 / 指定客户端）；**串口**开「信号线」看完整输入 CTS/DSR/DCD/RI、输出 RTS/DTR 与 BREAK（原生 `get()` 已补 RI，驱动不报的线显示 `?`）；**UDP**勾「允许广播」或填「组播组」；所有类型都可开「自动重连」并设定间隔，掉线或串口重新插入后自动重开。
23. 左侧栏标题右侧的 `«` 可把侧栏收成 44px 图标导轨，导轨里的 `»` 再展开；收起状态下点图标即可切换会话、点 `+` 从浮层新建会话，收起状态重启后保持。顶部「⊞ 帧封装」是帧封装的唯一入口，发送框下方不再重复放按钮。

### 变量递增扫描示例

原始报文（第 2 字节 `\x04` 是待扫描变量，末尾 `\xdd` 之后是 1 字节 XOR 校验）：

```text
\x9A\x04\x01\x00\x0A\xdd\[1:calc(1,-1,XOR)]
```

在「⤴ 扫描」里点选第 2 个字节，模板自动改写为：

```text
\x9A\[1:var(#addr)]\x01\x00\x0A\xdd\[1:calc(1,-1,XOR)]
```

设置 `起始值 = 0x04`、`最大值 = 0x0A`、`步长 = 1`、`每条延时 = 200ms`，逐帧发送结果为：

| 变量值 | 实际发出帧（末字节为当帧重算的 XOR） |
| --- | --- |
| 0x04 | `9A 04 01 00 0A DD D2` |
| 0x05 | `9A 05 01 00 0A DD D3` |
| … | 每条都重新计算校验，不会沿用上一帧 |

> 变量字段写在校验字段**之前**时，校验计算会自然包含替换后的变量字节；若把变量放在校验之后，需要按设备协议调整 `calc(start,end,ALGO)` 的计算区间。

### 帧封装（自定义附加位）示例

目标帧：`AA 55` 帧头 + 1 字节长度 + 正文 + CRC16-MODBUS 小端校验。

在「⊞ 帧封装」新建方案并依次添加：

| 位置 | 段类型 | 配置 |
|------|--------|------|
| 帧头 | 固定字节 | ASCII `\xAA\x55` |
| 帧头 | 长度 | 统计正文长度，1 字节，大端 |
| 帧尾 | 校验 | CRC16-MODBUS，2 字节，小端，计算区间全部 |

正文输入 `\x01\x03\x00\x00`，预览得到：

```
AA 55 04 01 03 00 00 <CRC>
```

其中 CRC 覆盖帧头 + 长度 + 正文共 7 字节。若只想在报文末尾追加一段固定字符串（如 `\r\n`）或一个校验，只加一个帧尾段即可。
流水号段可用于构造递增的命令序号，时间戳段可插入秒 / 毫秒时间值；这些都是发送时实时生成，无需在报文里手写。

> 与发送框内 `\[N:calc()]` 的区别：动态校验写在**正文文本里**，随该条报文走；帧封装是**独立方案**，统一套用到发送框 / 快捷指令 / 定时发送（可选含批量）。两者可以叠加，但通常二选一，避免重复附加校验。

### MQTT mTLS 配置

当 Broker 要求双向 TLS（mTLS）时，在 MQTT 会话配置栏中：

1. 将 Broker URL 改为 `mqtts://host:8883`（或 `wss://...`）。
2. 打开「启用 TLS / mTLS」开关。
3. 按 Broker 要求选择 PEM 文件（每项均可留空）：
   - **CA 证书**：用于验证服务端证书链（自签名 Broker 必填）。
   - **客户端证书 / 客户端私钥**：Broker 要求客户端身份时填写，二者需配对。
   - 若使用自签名或内网 CA，且暂时不想校验服务端域名，可关闭「校验服务端证书链」；生产环境建议保持开启并正确配置 CA。
4. 证书路径通过文件选择对话框选取，随配置保存到 `commbridge.config.json`（仅保存路径，不复制证书内容）。

> 仅填写 Broker URL + 账号密码即走普通 MQTT，无需开启上述开关。

### 发送框动态校验字段

在发送内容后追加一段 `\[N:re(calc(start,end,ALGO))]` 即可让工具自动计算并填入校验字节：

- `N`：输出字节数（1–8）
- `re`：（可选）翻转字节序输出，即小端（低字节在前）；省略则为大端
- `calc(start,end,ALGO)`：`start`/`end` 为校验计算的字节区间（**相对于本字段之前已生成的字节**），`end=-1` 表示「到校验位前一位」；`ALGO` 支持 SUM8 / XOR / CRC8 / CRC8-MAXIM / CRC16 / CRC16_MODBUS / CRC16_CCITT / CRC32（大小写 / 连字符不敏感）
- **算术扩展**：`calc(...)` 之外可叠加算术表达式（`+ - * / % & | ^`、括号、十六进制 `0x..`），校验结果会先代入表达式求值再按宽度截取字节——例如 `(calc(0,-1,xor)+0xFE)`

**示例 A**（Modbus 写单寄存器报文，自动追加 CRC16 小端）：

```
\x01\x06\x01\x01\x00\x01\[2:re(calc(0,-1,CRC16_MODBUS))]
```

解析结果：前 6 字节为报文，末尾 2 字节为对全部前导字节计算出的 CRC16_MODBUS，并以小端（翻转）写入。

**示例 B**（XOR 校验再 `+0xFE`，取低 1 字节）：

```
\x01\x06\x01\x01\x00\x01\[1:(calc(0,-1,xor)+0xFE)]
```

解析结果：前 6 字节 XOR = `0x06`，`+0xFE = 0x104`，取低字节 `0x04` 作为末尾校验字节。

### 转义示例

| 输入 | 含义 |
|------|------|
| `Hello\r\n` | 文本 + 回车换行 |
| `\x01\x03\x00\x00\x00\x01` | 直接写十六进制字节 |
| `01 03 00 00 00 01` | HEX 模式下空格分隔 |
| `\u4e2d` | 中文字符（UTF-8 编码） |
| `0102\[1:calc(0,-1,XOR)]` | HEX：前 2 字节后追加 1 字节 XOR 校验 |

### 自动应答示例（Modbus 变长字段回填）

收到「地址 + 功能码 06 + 起始地址 + 数据 + CRC」，自动回复「同地址 + 功能码 03 + 原起始地址 + 原数据 + 新 CRC」：

```
接收模式：\[1:#addr]\x06\[2:#ram]\[2:#data]\[2:re(calc(0,-1,CRC16_MODBUS))]
回复模式：\[1:gets(#addr)]\x03\[2:gets(#ram)]\[2:gets(#data)]\[2:re(calc(0,-1,CRC16_MODBUS))]
```

- `\[1:#addr]` 捕获 1 字节任意值到变量 `addr`；`\[2:#ram]`、`\[2:#data]` 同理捕获 2 字节。
- 接收端的 `\[2:re(calc(...))]` 对**已匹配的报文字节**计算 CRC16/MODBUS 并小端比对，CRC 错误即不命中。
- 回复端的 `\[1:gets(#addr)]` 把捕获到的 `addr` 原样回填；末尾 `calc(...)` 对**已生成的回复字节**重新计算 CRC。
- 若只想跳过某字段而不校验，把 `\[N:...]` 简写为 `\[N]` 即可。

---

## 已知限制 / 注意事项

- 串口与网络同属主进程管理，**一个会话只对应一个连接**；TCP 服务端可同时服务多个客户端（下发为广播）。
- 「∑ 工具箱」里只有**校验计算**标签按 **HEX** 解析输入；Base64 标签默认按 UTF-8 文本、可切 HEX 字节；JSON 标签按 UTF-8 文本解析。
- 日志行在内存中上限 20000 行（滚动窗口），但「保存日志」导出的是该会话**全部**数据。
- 当前未做代码签名，Windows SmartScreen / macOS Gatekeeper 可能拦截，属正常现象，手动允许即可；签名与公证的 Secrets 接入方式见「代码签名与公证（未启用）」。
- 自动应答采用**流式缓冲 + 静默超时拼帧**，一帧分多次到达也能匹配；但静默超时（默认 80ms）需按设备实际帧间隔调整，过快到达的背靠背帧依赖逐字节滑窗区分。
- 自动应答的「抑制窗口」按「规则 + 会话」**独立计算**，一条规则应答不会阻塞其他规则；RX 抑制用于防止自身回复被再次匹配造成环回。
- mTLS 私钥以 PEM 明文读取进内存传给 MQTT 客户端，不落盘、不写日志；证书路径随配置保存到 `commbridge.config.json`，请注意该文件权限（避免把私钥路径写进公开分发的配置）。
- 运行错误 / 崩溃日志与会话日志是两套东西：前者由主进程自动写进 `logs/commbridge-*.log`（JSONL），后者是用户手动「保存日志」导出的会话报文。清空日志只删前者，不会动会话标记与 minidump。
- `crashReporter` 只生成 minidump，不上传；需要反馈问题时，请把抽屉导出的 `.log` 与崩溃转储目录里的 `.dmp` 一起提供。抽屉底部会给出这两个目录的实际路径。
- 日志脱敏是**保守的模式替换**（URL 凭据、密码 / Token 键值、长 HEX / `\xHH` / base64 串、证书与私钥路径），仍应避免把敏感信息直接写进错误消息文本或自定义规则名称；日志限流为 2 秒同类合并，极端高频报错下部分条目会被合并计数。
- 便携版日志目录依赖 electron-builder 注入的 `PORTABLE_EXECUTABLE_DIR`（指向 exe 所在目录）。若把便携版放进只读目录且该变量缺失，日志可能落到临时解压目录并在退出时被 NSIS 清理；这类环境建议改用 zip 解压版或安装版，日志会稳定落在 `userData/logs`。
- 被任务管理器结束、系统关机或强杀进程时，Electron 会把渲染进程标记为 `crashed` 并写入 fatal 标记，下次启动会提示「上次运行发生了未捕获异常」；这是异常退出检测的正常行为，具体退出原因与退出码可在日志中查到。
- v1.7 的「字段解析」只做**通用字段树拆分**，不是完整协议栈：不实现 Modbus 主站状态机、DL/T645 数据域解码或地址反序；需要完整解码请配合外部工具或扩展字段模板。
- 串口输入信号线依赖驱动实现 `get()`。本发行包内的 `@serialport/bindings-cpp` 已**重建并补上 RI**（Win32 `MS_RING_ON` / POSIX `TIOCM_RI`），DCD 由 `MS_RLSD_ON` / `TIOCM_CD` 提供；但部分 USB 转串口芯片仍可能不物理引出 RI，此时该线显示 `?`（不支持）而不是熄灭。BREAK 同理，`set({brk})` 不支持时静默忽略，不会断开连接。
- 自定义解析模板上限 200 套、单套定义文本 64 KB；别名重名会自动追加 `(2)`、`(3)` 序号。旧版单一 `dissectDef` 草稿会在加载配置 / 导入快照时自动升级为一套模板。
- UDP 组播的 `addMembership` 依赖本机网卡 / 路由配置，跨网段还需网络设备开启 IGMP；加入组播后发送目标自动改为组播地址，广播与组播同时开启时以组播优先。
- 回放的 RX 帧只在本地视图重现（peer 标记 `replay`），不会真正注入设备；录制文件最多 20000 帧、单步等待上限 30s，超长空档会被截断以免回放卡死。
- 本轮**未新增 WebSocket / HTTP 会话类型**：会显著扩大主进程依赖面与配置模型，且现有串行 / TCP / UDP / MQTT 已覆盖主要现场调试场景；如需可另行评估，运行时依赖仍保持只有 `serialport` / `mqtt`。
- **v1.8 HTTP / JSON 解析的边界**：只按 `\r\n\r\n` / `\n\n` 拆头与 body，用 `Content-Length` 判断完整性；`Transfer-Encoding: chunked` 与 `Content-Encoding: gzip` 不解码，会给出 `CHUNKED_UNSUPPORTED` / `COMPRESSION_UNSUPPORTED` 警告，需外部先解码再粘贴进「∑ 工具箱」。JSON 文本上限 1 MB，不支持 JSON5 / 注释 / 尾逗号。
- **v1.8 变量的安全边界**：变量名须匹配 `^[A-Za-z_]\w*$`（≤64 字符），值 ≤4096 字符；变量值只按字节插入发送 / 回复缓冲区，绝不参与算术表达式或动态校验求值。未勾选「持久化」的变量仅存在于内存，重启即清空；导出工作区快照时凭证类变量值一律置空。
- **255 字节只针对字节切片**：`\[N:calc(...)]` 的 N 仍限制 1–8，因为校验值本身是 8/16/32/64 位整数；把校验字段写成 `\[255:calc(...)]` 会在编译规则时直接报错，而不是生成 255 字节结果。
- **虚拟串口的真实边界**：Windows 没有用户态 API 能凭空创建 `COMx` 设备节点，`serialport` 只能打开已存在的端口。真 COM 口后端必须依赖内核驱动建立端口对；com0com 官方驱动为测试签名 / legacy 交叉签名，Win11 开启 Secure Boot / 内存完整性时可能报 Code 52（`bcdedit /set TESTSIGNING ON` 虽可绕过，但会降低驱动签名强度并留下桌面水印，生产机器不推荐）。通过微软正式签名的商业 VSPD 可避开该问题。本程序**不检测签名状态、不自动启用测试模式、不安装或分发驱动**，装不上时请改用 TCP 后端。
- **TCP 后端不是真串口**：RFC 2217 只传参数与状态位，BREAK / 波特率 pacing 无法产生真实电平时序，依赖精确波特率定时或硬件握手的协议应走真 COM 口后端；TCP 后端默认只监听 `127.0.0.1`，不主动暴露到局域网。
- **端口对配对关系需手工指定**：`serialport.list()` 只能列出端口，无法得知哪两个属于同一对。本程序刻意不调用外部 `setupc.exe`（外部进程 + 管理员权限 + 不可信路径），由你在配置抽屉里指定两端并随配置保存。
- **桥接字节绕过渲染期处理**：原样透传意味着帧封装、动态校验字段、变量引用与自动应答都不会作用于虚拟串口进来的数据；若需要对桥接数据做封装，请在上位机侧或设备侧完成。

### 主进程打包（原生模块）

- `serialport` / `@serialport/*` / `mqtt` 在主进程构建中必须保持 **external**（运行时 `require`），不能内联进 `main.js`。`@serialport/bindings-cpp` 的 `load-bindings.js` 依赖 `__dirname` 定位 `prebuilds/*.node`，一旦被打包，`__dirname` 会变成 `app.asar` 根目录，启动即报 `No native build was found ...`。
- Vite 8 起 `vite-plugin-electron` 使用 `build.rolldownOptions`（会删除 `build.rollupOptions`），因此 external 必须写在 `rolldownOptions.external`；写 `rollupOptions` 会被静默忽略。
- `asarUnpack` 收窄为 `**/*.node`，保证原生模块实体落在 `app.asar.unpacked`；打包后由 `scripts/afterPack.cjs` 删除其它平台的 prebuild，最终只保留 `prebuilds/win32-x64/node.napi.node`。
- 每次升级构建链后都应执行 `ELECTRON_RUN_AS_NODE=1 "<打包后的exe>" verify-native.cjs <输出目录>`，脚本会真实调用 `node-gyp-build.resolve()` 并加载 `.node`，而不只是检查文件存在；同时用 **SHA-256** 比对发行包内的 `.node` 与 `native/win32-x64/node.napi.node`，确保没有静默退回上游缺 RI 的版本。
- **RI 信号线原生补丁**：上游 `@serialport/bindings-cpp@12.0.1` 的 `GetBaton` 只把 `cts/dsr/dcd` 放进 `get()` 返回值，Windows 漏读 `MS_RING_ON`、POSIX 漏读 `TIOCM_RI`。`scripts/patch-bindings-ri.cjs` 幂等补上 `ri` 字段，`scripts/rebuild-bindings-ri.cjs` 用 MSVC + node-gyp `configure`/`build`（不用 `rebuild`，避免 clean 阶段在受管环境被 safe-delete 钩子拦截）生成 `native/win32-x64/node.napi.node`；`scripts/afterPack.cjs` 在打包时覆盖 `app.asar.unpacked` 内的 `prebuilds/win32-x64/node.napi.node` 与 `build/Release/bindings.node`（`node-gyp-build` 优先找后者，CI 上 `@electron/rebuild` 可能生成未打补丁的同名文件，两条路径都必须覆盖）。**最终用户与打包机都不需要编译器**，二进制随工程保存即可。
- 升级 `serialport` / `@serialport/bindings-cpp` 后必须重新执行上述两个脚本，并重新跑 `verify-native.cjs`；补丁脚本遇到上游源码结构变化会直接报错，不会静默漏打。
- `build.files` 里显式排除了 `!**/node_modules/@serialport/bindings-cpp/build/**`：本地重建产生的 MSVC 中间产物（`.iobj` / `.ipdb` / `.tlog` / `.vcxproj`，约 2 MB）不参与运行，却会被 `asarUnpack` 带进 `app.asar.unpacked` 并触发 `verify-dist.cjs` 的 1 MB 体积门禁。排除后 `node-gyp-build` 会正确回退到 `prebuilds/win32-x64/node.napi.node`（已由 afterPack 换成补丁版），`verify-native.cjs` 仍会加载真实 `.node` 验证。
- **复用模式 `--pd <appOutDir>` 只编译分发 target，不会重跑 pack 阶段的处理**：`electronLanguages` 的 locales 清理、`afterPack` 钩子、以及主 exe 的 rcedit 品牌化（图标 / 版本信息）都会被跳过。若首次全量打包在 pack 阶段被中断，直接 `--pd` 会得到「locales 8 个、prebuilds 8 个平台、主 exe 仍是 Electron 默认图标 / ProductName=Electron」的退化产物。
  - 修复方式：先执行 `node tools/finalize-unpacked.cjs <appOutDir>` 补齐 locales 与 prebuild 裁剪，再用 `rcedit`（`node_modules/electron-winstaller/vendor/rcedit.exe`）给主 exe 设置图标与版本字符串，最后才用 `--pd` 生成分发产物。
  - 另注意 zip target 会做「归档已是最新」判断：被中断留下的**不完整** zip 可能被误判而跳过。重打前先移走旧 zip，或用 `--win zip` 单独重打并用 EOCD 签名验证归档完整性。
- **首次解压被防病毒软件锁住**：Windows Defender 实时防护会扫描刚解压出的 250 MB `electron.exe`，短暂持有句柄，导致 electron-builder 把 `win-unpacked.tmp` 原子重命名为 `win-unpacked` 时报 `EPERM`；随后 copy+delete 回退又要一次性删除 70+ 文件，在受限环境下可能被批量删除保护拦截，打包就此中断。
  - 稳妥做法：把 electron-builder 缓存里的 `electron-v<版本>-win32-x64.zip` 用原生 7za 预解压到独立目录（先删掉 `resources/default_app.asar` 与 `version`，并把 `locales/` 只保留 `en-US.pak` / `zh-CN.pak`），再用 `npx electron-builder --win -c.electronDist=<该目录> -c.directories.output=<全新输出目录>`。
  - 这**仍是完整 pack**：`electronDist` 只替换 Electron 来源，`beforeCopyExtraFiles`（exe 重命名 / rcedit 品牌化 / locales 裁剪）、`afterPack`（prebuilds 裁剪）、asar 完整性等步骤照常执行；只是避开了易失败的原子重命名 + 批量删除路径。打包后务必跑 `verify-dist.cjs` 与 `verify-native.cjs` 复核。

### 依赖安全审计

- 开发依赖已升级至修复版本（Electron 45 / electron-builder 26 / Vite 8 / Vitest 5 / @types/node 22），并对 `electron-builder` 依赖树中命中 DoS 告警（GHSA-g3hv-75wg-m249）的 `minimatch` 使用 `overrides` 精准升级到 11.0.8。
- **2026-11-18 曾出现告警（2026-11-19 复核已消除）**：`CVE-2026-112366` / `GHSA-fc5q-39xc-vjpf`（`picomatch <= 4.0.7` 的 ReDoS，恶意 glob 如 `+(*)` 可阻塞事件循环，CVSS 4.0 = 8.7）。该公告 2026-11-17 才进入 reviewed 状态，当时上游无修复版本，沿 `tinyglobby` → `fdir` → `vite 8` / `vitest 5` / `electron-builder 26` 传播出 11 个 high 条目；该组告警已消除。**当前门禁口径**：`tools/check-audit.cjs` 区分运行时依赖与构建工具链——运行时依赖（`mqtt` / `serialport`）0 告警；剩余告警全部来自 dev-only 工具链（`node-tar` 系列、`cross-spawn` 的 Windows 批处理注入），上游尚无修复版本，记录但不阻塞 `npm run verify`。待修复版本发布后用 `overrides` 精准升级，不要为消除告警回退 electron-builder。
- **评估结论：暂不降级、暂不改 overrides**，理由：
  - `package.json` 的运行时依赖只有 `mqtt` 与 `serialport`；`picomatch` 只在 **devDependencies 的构建工具链**中，`app.asar`、`dist/assets/*.js`、`dist-electron/*.js` 均不含它，**发行产物没有暴露面**。
  - 触发前提是「不可信 glob pattern 被交给 picomatch 编译」；本项目构建期只处理开发者控制的项目路径与配置规则，不接受外部输入。
  - `npm audit` 给出的 `fixAvailable` 是把 `vite` 降到 6.2.7、`vitest` 降到 3.1.4、`electron-builder` 降到 26.0.20，都是 major 降级；降级会丢失 Vite 8 / Rolldown 的 `rolldownOptions.external`（串口原生模块会重新内联，导致 `No native build was found` 启动崩溃），且旧版本自身还有其它告警，故不采用。
  - 缓解措施：不向构建工具传入不可信 glob；待上游发布 > 4.0.7 的修复版本后，用 `overrides` 精准升级并重新跑全量回归。
- 当前 `npm audit`：**0 个告警**（0 critical / 0 high / 0 运行时依赖告警）；`mqtt` / `serialport` 均无告警。历史决策记录保留在上方，便于理解为何当初不降级 Vite / Vitest。
- 升级与本轮开发均通过类型检查、250 项单测与 Vite 生产构建；如后续审计出现新告警，优先精准升级对应工具链版本，不建议为消除告警而回退 electron-builder。
- 新增 `tools/check-audit.cjs` 作为**发行门禁**：只有当 `mqtt` / `serialport` 等运行时依赖被告警时才阻断；上述 dev-only 的 picomatch 告警只打印根因摘要并放行，避免「上游还没修好就永远发不了版」。上游发布 > 4.0.7 后用 `overrides` 精准升级，再跑一次 `npm run verify` 全量回归。可给 CI 挂一个定时 `npm audit` 检查以便第一时间发现修复版本。

### 界面文案 / i18n 维护

- 采用零依赖轻量方案：以**简体中文源文案作为 key**（`t('新建会话')`），`src/i18n/en.ts` 是唯一英文翻译层；缺翻译自动回退中文，不会白屏。插值统一用 `{name}`。
- 组件用 `useI18n().t()`；非组件状态层与主进程用 `tr()`。语言通过 `setLocale` IPC 同步到主进程，`setGlobalLang()` 保证同一次渲染里运行时文案也用新语言。
- 新增中文文案后，依次执行：
  ```bash
  node tools/extract-keys.cjs     # 重新收集 key 到 tools/i18n-keys.json（按中文排序）
  ```
  只需为**新增 key** 补译文，不必手工重排已有数百行：
  ```bash
  # 把新 key 与对应英文逐行放进：
  #   tools/en-pending.json      （新增中文 key 数组）
  #   tools/en-extra-lines.txt   （同序号英文译文，一行一条）
  node tools/merge-en.cjs         # 旧字典 + 新译文按 key 顺序合并成 tools/en-lines.txt
  node tools/gen-en.cjs           # 重新生成 src/i18n/en.ts
  node tools/check-i18n.cjs       # 自检：非空 / 占位符 / 覆盖度
  ```
  `merge-en.cjs` 会校验条数、非空译文与占位符一致性，避免错行。「错误 / 崩溃日志」一轮曾把字典由 514 扩到 604 条；随后顶栏精简（删除语言 / 主题按钮、外观模式移入设置）移除 7 条不再使用的译文、新增 5 条，收敛到 602 条；v1.7 三批调试增强一次性新增 135 条、淘汰 1 条废弃译文，收敛到 736 条；v1.7.1 界面整改（侧栏收起、解析模板别名、完整信号线、帮助更新）新增 26 条、淘汰 9 条废弃译文，收敛到 753 条；v1.8 十项改进（全局变量表、HTTP / JSON 面板与规则、工具箱 / Base64、hover 提示、255 字节宽度、帮助新分节）新增 127 条、淘汰 11 条废弃译文，收敛到 869 条；v1.9 虚拟串口桥（双后端、RFC 2217、信号线仿真、帮助新分节）新增 81 条收敛到 950 条；v1.9.0（启动前置校验、端口对自检、快照映射保留、帮助补说明）再新增 34 条收敛到 984 条；v1.9.1（设置 → 关于栏目、CI 打包参数修复、Release 校验和与变更日志）新增 12 条收敛到 996 条；v1.9.2 全部改动均为工程加固、纯函数与英文单测，**未新增界面文案，保持 996 条**。每轮增量译文留档在 `tools/en-pending.json` / `tools/en-extra-lines.txt`。
  > 注意：`extract-keys.cjs` 会把注释里形如 `t('中文')` 的示例也当成 key。写注释时不要把调用示例写成合法的静态调用形式，否则会多出一条假文案需要补译。
- `src/i18n/strings.test.ts` 额外校验：译文非空、占位符与中文 key 一致，以及**程序内帮助文案全覆盖**（帮助抽屉用 `t(section.title)` 动态取值，静态 `check-i18n` 正则抓不到，因此直接遍历 `HELP_SECTIONS` 断言每条都有真实英文且不残留中文）。
- 帮助正文集中在 `src/i18n/help-content.ts`（纯 TS 数据，不掺 JSX），`HelpDrawer.tsx` 只负责渲染与搜索过滤。
- `tools/check-raw-chinese.cjs` / `tools/check-literals.cjs` 用于排查漏改的可见中文文案（前者查 JSX 文本节点，后者查中文字符串字面量）。

---

## License

MIT © 2026 沐弦
