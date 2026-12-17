# AI检具管理（DeepSeek Harness 插件）

[![Version](https://img.shields.io/badge/version-v0.1.13-blue)](https://github.com/baihui3311/dsh-gauge/tree/v0.1.13)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.13-339933)](https://nodejs.org/)

> 面向工厂计量/品质现场的检具全生命周期管理插件（个人版）。数据存本机 SQLite，无需 SQL Server、无需外部网关，断网也能用。

**一套系统覆盖检具从进厂到报废的主线：** 建档、领用/归还、点检、保养、维修、使用汇报、盘点、报废，以及全过程报表追溯。

## 快速开始

### 1. 安装

在 Harness「插件」→「添加插件」中填写：

```text
https://github.com/baihui3311/dsh-gauge.git#v0.1.13
```

> 首次安装建议锁 tag；跟随主线可去掉 `#v0.1.13`。其他安装方式见[安装方式怎么选](#安装方式怎么选)。

### 2. 首次使用

1. 首次启动已自动预置「总部」组织与常用基础资料（检具类型、存放库位、车间/部门、人员、计量单位等字典项），可直接开始建档；需要调整时到「基础资料」分组维护。
2. 进入「检具管理 → 检具档案」，新增第一套检具。
3. 按现场节奏创建领用/归还、点检、保养、报修、盘点等单据。

### 3. 数据说明

- 每台电脑各自保存一套本地数据，目录为 `~/.m10-gauge-personal`。
- 安装包**不包含**你的检具台账、单据或本地数据库。
- 首次启动仅创建字典与默认基础资料，**不生成业务单据与检具档案**；`cordis.patch.yml` 的 `config.sampleGauges: true` 可在空库时插入一台示例检具（名称含「可删除」）。
- 升级或重装插件不会删除本地数据；备份 = 拷贝 `gauge-personal.db`。

## 功能模块总览

侧栏共 9 个分组、50 张页面（16 基础资料 + 17 业务页 + 15 报表）。

| 分组 | 页面数 | 主要内容 |
|---|---:|---|
| 基础资料 | 16 | 检具类型、检具部件分类、存放库位、检具组、供应商、客户、车间/部门、生产中心、仓库、人员、计量单位、币别、岗位/角色、点检项目类型、保养项目类型、组织 |
| 检具管理 | 3 | 检具档案、检具部件档案、检具备件档案 |
| 点检管理基础资料 | 2 | 检具点检项目、检具点检方案 |
| 点检管理 | 2 | 检具点检任务单、检具点检记录 |
| 保养管理基础资料 | 2 | 检具保养项目、检具保养方案 |
| 保养管理 | 2 | 检具保养任务单、检具保养记录 |
| 维修管理 | 3 | 检具报修单、检具维修任务单、检具维修记录 |
| 业务处理 | 5 | 检具领用记录单、检具归还记录单、检具使用汇报单、检具盘点记录单、检具报废单 |
| 报表分析 | 15 | 检具履历、日/周/月使用情况统计、日常业务处理记录、月度保养计划执行统计、周人员任务分配执行统计、近12个月故障次数统计、现存报废预测，以及领用/归还/点检/保养/报修/维修/盘点/寿命记录 |
| AI 助手 | — | AI 工作台（智能问答、模糊指令直达、快捷建单）、用户记忆 / 知识库 / 技能沉淀与挂载、数据分析（配置 AI 接口后可对报表/台账做智能解读） |

### 与企业版/原厂 MES 的口径差异（请先看）

本插件刻意只覆盖**检具侧闭环**，以下不在范围内，需要时请走企业版或原厂 MES/ERP：

- 计量校准/检定证书管理（MSA、溯源计划）
- 与 ERP 采购/库存联动的备件补货审批流
- 多组织多账套、审批流与权限矩阵（个人版为单机单账套）

## 运行前提

| 项 | 要求 | 说明 |
|---|---|---|
| DeepSeek Harness（宿主） | 已安装 | 提供页面容器与 HTTP 服务 |
| Node.js | ≥ 22.13（推荐 24.x） | 使用内置 `node:sqlite` |
| 第三方 npm 依赖 | 无 | 插件 `dependencies` 为空对象 |

## 关键约定

- **路由前缀**：`/m10-gauge-personal/api/*`（`config.routePrefix` 可改）
- **数据目录**：`~/.m10-gauge-personal`，优先级为 `cordis.patch.yml` 的 `config.dataDir` > 环境变量 `M10_GAUGE_PERSONAL_DATA_DIR` > 默认值
- **首启行为**：建库 → 迁移 → 幂等灌字典与默认基础资料（含「总部」组织），**不含业务单据与检具档案**
- **示例数据开关（默认关）**：`cordis.patch.yml` 的 `config.sampleGauges: true` 会在检具台账为空时插入一台示例检具
- **面板标识**：侧栏面板 id = `m10-gauge-personal`，`moduleKey` = `gauge`，侧栏排序 `22`（紧邻设备 `21`）

## 安装方式怎么选

| 方式 | 适用 | 前提 |
|---|---|---|
| **A：插件页贴 GitHub 地址** | 默认推荐，跟随仓库源码或指定 tag | 目标机能连 github.com |
| **B：插件页填本地路径** | 内网机 / 离线交付 | 先把仓库/解压包放到本机某目录 |
| **C：npm 安装** | 已发布到 npm 的版本 | 能访问 registry.npmjs.org |
| **D：手改 profile** | 宿主是源码仓形态、或要批量部署 | 见下文 |

### 方式 A：Harness「插件」页直接贴 GitHub 地址

1. 打开 Harness →「插件」→「添加插件」，安装源填：

   ```
   https://github.com/baihui3311/dsh-gauge.git
   ```

   等价写法：`github:baihui3311/dsh-gauge`。锁版本在末尾加 `#` 和 tag / 分支 / commit：

   ```
   https://github.com/baihui3311/dsh-gauge.git#v0.1.13
   ```

2. 宿主对 git 地址不做包内容预检，整仓交给 pnpm，读的是**仓库根的 `package.json`**——本仓采用「根即插件包」布局正是为此。
3. 装完宿主会自行校验 `dsh.bundle`、加载 `cordis.patch.yml`、把包名写进当前 profile 的 `bundles` 并启用。
4. 重启实例后侧栏出现「AI检具管理」。

### 方式 B：插件页填本地路径

「添加插件」里填**绝对路径**，指向 clone/解压目录根（路径中不要带中文/空格更稳）：

```
D:/dsh-plugins/dsh-gauge
```

宿主要求该目录有 `package.json` 且声明 `dsh.bundle`，否则回 `declares no dsh.bundle` 拒掉。相对路径不接受。

### 方式 C：npm 安装（已发布时可用）

```powershell
dsh plugin --profile web add dsh-plugin-m10-gauge-personal
```

`web` 换成本机实际使用的 profile 名（浏览器版通常是 `web`，桌面版通常是 `desktop` 或 `desktop-NNN`）。

### 方式 D：手动配 profile

1. 把目录根放到目标机固定位置，例如 `D:/dsh-plugins/dsh-gauge`。
2. 编辑 profile 的 `package.json`（`%USERPROFILE%/.dsh/profiles/<profile>/package.json`），把包名加进 `bundles`，并在 `dependencies` 里用 `link:` 指向该目录：

   ```json
   {
     "dependencies": {
       "dsh-plugin-m10-gauge-personal": "link:D:/dsh-plugins/dsh-gauge"
     },
     "dsh": {
       "profile": {
         "bundles": ["dsh-plugin-m10-gauge-personal"]
       }
     }
   }
   ```

3. 用宿主自带 pnpm 执行 install，然后重启 harness。**不要在插件目录裸跑 `npm install`**。

## 局域网多端访问

设置页可查看本机访问地址与二维码，手机/平板扫码即可打开同一套本地数据（同一局域网内）。宿主桌面端默认只绑 `127.0.0.1`，需要局域网访问时按设置页提示启动局域网实例（包内 `scripts/personalLan.ps1` 一键完成：找宿主、拉实例、放行防火墙、落盘授权文件）；目标机若无 Node 或防火墙未放行，会表现为「能打开但连不上」。

## 常见问题

**Q：装完侧栏没有入口？**
A：先确认插件已启用并重启实例；再检查 `locale/en.json`、`zh.json` 是否随包装齐（缺失时卡片只显示包名）。

**Q：换电脑怎么迁移数据？**
A：拷贝 `~/.m10-gauge-personal/gauge-personal.db` 到新机器的同名目录；版本升级会自动跑迁移，不要用旧版本程序打开新库。

**Q：支持多用户并发吗？**
A：单机单账套设计，多人同时写同一库没有冲突控制，工厂多人协同请使用企业版（SQL Server）。

**Q：与模具/设备个人版什么关系？**
A：三个独立插件、三套独立本地库（本插件为 `~/.m10-gauge-personal`），互不影响，可单独安装、单独升级。

## 许可

插件本体随发布仓分发；数据库与业务数据归使用者所有，不含任何凭据、账套或第三方数据。
