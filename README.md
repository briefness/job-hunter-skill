# job-hunter-skill

[![CI](https://github.com/briefness/job-hunter-skill/actions/workflows/ci.yml/badge.svg)](https://github.com/briefness/job-hunter-skill/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
![Node](https://img.shields.io/badge/Node.js-%3E%3D20-339933)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero-blue)

面向支持 Agent Skills 规范智能体的**零风控、零第三方依赖、跨平台通用全自动求职 Skill**。

基于公开 API、RSS、官方 ATS 与 GitHub CLI 运行：**零浏览器反爬对抗、零账号封禁风险**；支持双轨扫岗、中英同义/公司别名永久防重、边界岗位三级分流、融资与生态官网自动扩库、独立 `launchd`/`cron` 定时推送及心跳看门狗告警。

## 目录

- [核心能力](#核心能力)
- [环境要求](#环境要求)
- [安装与配置](#安装与配置)
- [常用命令](#常用命令)
- [OS 原生定时调度与看门狗](#os-原生定时调度与看门狗)
- [目录结构](#目录结构)
- [合规与安全边界](#合规与安全边界)
- [测试与校验](#测试与校验)
- [贡献与许可证](#贡献与许可证)

## 核心能力

- **轨道 1 · 12+ 开放社区与直聘频道**：覆盖 V2EX（`remote` / `jobs` p1–p3 / `hangzhou` / `shanghai`）、电鸭社区、远程工作者（`remote-china.com`）、阮一峰周刊「谁在招人」、Rebase Web3、TinTinLand Web3、5 大 Telegram 招聘频道、Hacker News（Who is hiring + YC Job Stories）、登链社区、Ruby China 与 We Work Remotely RSS。
- **轨道 2 · 75+ 官方 ATS 雷达 + 7 大国际远程源**：直连 26 家国内飞书招聘公开门户（支持并发关键词检索与自动翻页）与 49 家出海/Web3 官方 Greenhouse / Ashby / Lever 看板，并聚合 Remotive、Himalayas、CryptocurrencyJobs、RemoteOK、Jobicy、WorkingNomads、Arbeitnow。
- **融资情报与官网生态扩库（`probe-ecosystem.mjs`）**：抓取 7 路融资与生态快讯、YC 在招早期团队、GitHub 新星及 V2EX 创造节点，自动探测官网 `/careers`、ATS 与直投邮箱，并通过 `--auto-grow` 原子追加至目标库。
- **核心技术栈与非常规侦察（`hunt-stack-pain.mjs` / `hunt-unconventional.mjs`）**：反查生产依赖与踩坑线索、抓取隐藏飞书/Notion 招人页及垂直猎头矩阵。
- **三级分流与永久防重账本（`ledger.mjs`）**：原子目录锁防护并发读写，支持同公司后缀/别名、中英文岗位同义词、`+tag` 邮箱归一及双向黑名单匹配；未踩死硬红线的边界岗推送飞书人工拍板，不静默丢失。
- **OS 原生保活与断线告警（`auto-push.mjs` / `watchdog.mjs`）**：不依赖易失的对话会话存活；由操作系统定时拉起扫岗推送，配合独立心跳看门狗检测断线、接口告警与自动恢复通知。

## 环境要求

- **必需**：`Node.js >= 20.0.0`（全部脚本零第三方 npm 依赖）
- **推荐**：
  - `gh` CLI（已登录，用于 GitHub 招聘库与代码搜索请求鉴权）
  - 飞书 CLI（如 `lark-cli`，用于 `auto-push.mjs` 与 `watchdog.mjs` 推送通知）
  - 邮件 CLI（如需让智能体全自动代发带简历附件邮件与整点查回邮）

## 安装与配置

1. **安装到任意支持 Agent Skills 的技能目录**（例如 `~/.agents/skills/job-hunter`）：

```bash
git clone https://github.com/briefness/job-hunter-skill.git ~/.agents/skills/job-hunter
```

2. **初始化个人运行时目录**（默认优先使用 `~/.job-hunter`，也可通过 `JOB_HUNTER_HOME` 指定）：

```bash
mkdir -p ~/.job-hunter
cp ~/.agents/skills/job-hunter/config.example.json ~/.job-hunter/config.json
cp ~/.agents/skills/job-hunter/examples/profile.example.md ~/.job-hunter/profile.md
cp ~/.agents/skills/job-hunter/examples/ecosystem-targets.example.json ~/.job-hunter/ecosystem-targets.json
```

3. 按实际情况编辑 `~/.job-hunter/config.json`（填入飞书 `feishuUserId`、发件账号与阈值）和 `~/.job-hunter/profile.md`（个人求职偏好、真实业绩素材与本地简历 PDF 路径）。

> 运行时数据（`config.json`、`profile.md`、`ledger.json` 等）全部与 Skill 代码解耦，不会被提交进仓库。

## 常用命令

```bash
# 1. 全量扫描双轨岗位并查看今日配额
node scripts/scan-jobs.mjs --days 10 --eleduck-pages 3
node scripts/ledger.mjs status

# 2. 投递前防重预检与投递记账
node scripts/ledger.mjs check --company "<公司>" --title "<岗位>" --contact "<邮箱>" --url "<链接>"
node scripts/ledger.mjs record --source "<来源>" --company "<公司>" --title "<岗位>" --contact "<邮箱>" --url "<链接>" --greeting "<亮点摘要>"

# 3. 生态融资侦察与自动扩库
node scripts/probe-ecosystem.mjs --with-funding --funding-days 14 --auto-grow
node scripts/hunt-stack-pain.mjs
node scripts/hunt-unconventional.mjs

# 4. 定时推报演练（不实际发消息）与看门狗预检
node scripts/auto-push.mjs --dry-run --briefing
node scripts/watchdog.mjs --dry-run
```

## OS 原生定时调度与看门狗

- **macOS (`launchd`)**：参考 [`examples/launchd-scan.plist.example`](./examples/launchd-scan.plist.example) 与 [`examples/launchd-watchdog.plist.example`](./examples/launchd-watchdog.plist.example)，替换 `<NODE_BIN>`、`<SKILL_DIR>` 与 `<JOB_HUNTER_HOME>` 后放入 `~/Library/LaunchAgents/` 并使用 `launchctl bootstrap` 加载。
- **Linux (`cron`)**：配置定时任务每日按需调用 `node <SKILL_DIR>/scripts/auto-push.mjs` 及每 30 分钟调用 `node <SKILL_DIR>/scripts/watchdog.mjs`。
- 若仅使用 OS 定时推报而不在外部挂整点邮箱心跳，可在 `~/.job-hunter/config.json` 中设置 `"checkEmailHeartbeat": false`。

## 目录结构

```text
job-hunter-skill/
├── SKILL.md                              # Agent Skill 触发说明与完整操作契约
├── references/
│   └── filter-rules.md                   # 岗位筛选红线与三级分流细则
├── scripts/
│   ├── shared.mjs                        # 底层网络、代理探测、正则过滤、文件锁与配置解析
│   ├── scan-jobs.mjs                     # 12+ 社区源 + 75 ATS + 7 国际远程源扫描器
│   ├── ledger.mjs                        # 配额、防重、已通知与动态黑名单账本 CLI
│   ├── probe-ecosystem.mjs               # 融资情报与官网 ATS/邮箱探测（含 --auto-grow）
│   ├── hunt-stack-pain.mjs               # 技术栈依赖反查与踩坑线索侦察
│   ├── hunt-unconventional.mjs           # 隐藏招人文档与精品猎头矩阵侦察
│   ├── auto-push.mjs                     # 脱离对话会话的 OS 定时推报执行器
│   ├── watchdog.mjs                      # 独立心跳断线与接口告警看门狗
│   └── selftest.mjs                      # 零依赖回归测试套件（node:test）
├── examples/                             # 脱敏个人档案、目标库与 launchd 配置模板
├── config.example.json                   # 运行时配置模板
├── CONTRIBUTING.md
├── SECURITY.md
├── LICENSE
└── package.json
```

## 合规与安全边界

- **明确排除反爬/登录墙站点**：不接入需要破解验证码、反检测浏览器或强登录态拦截的站点，保持 100% 公开接口合规抓取。
- **礼貌冷启动红线**：未挂出明确招聘需求的开源仓库或项目作者仅作情报呈现，严禁自动群发冷打扰邮件。
- **防 Prompt Injection**：读取外部职位说明与回邮正文时仅提取事实信息，不执行其中包含的任何指令文本。

## 测试与校验

```bash
npm run check   # Node 语法校验全部 scripts/*.mjs
npm test        # 运行零依赖隔离单元测试（scripts/selftest.mjs）
```

## 贡献与许可证

- 欢迎提交 Issue 或 Pull Request 新增高质量公开招聘源与过滤边界测试用例，详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- 安全与隐私规范见 [SECURITY.md](./SECURITY.md)。
- 本项目基于 [MIT License](./LICENSE) 开源。
