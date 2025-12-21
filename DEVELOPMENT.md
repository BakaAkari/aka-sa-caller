# aka-sa-caller - 开发进度文档

## 📋 项目概述

**aka-sa-caller** 是一个 Koishi 插件，用于集成 Stock Advisor 服务，在 Koishi 聊天机器人中实现股票分析功能。

- **仓库**: `BakaAkari/aka-sa-caller`
- **NPM**: `koishi-plugin-aka-sa-caller`
- **当前版本**: `0.0.6`
- **依赖**: Koishi ^4.18.9

---

## ✅ 已完成功能

### 核心功能
- ✅ **动态股票指令**：根据 Stock Advisor 中的股票列表自动注册指令
  - 示例：输入 `NVDA` 自动触发 NVDA 股票分析
- ✅ **异步分析**：
  - 提交分析任务到 Stock Advisor
  - 自动轮询任务状态（2秒间隔，最多60次 = 2分钟）
  - 支持嵌套 result 结构解析
- ✅ **格式化输出**：
  - 分析报告标题
  - 市场情绪（积极/消极/中性）
  - 操作建议（加仓/减仓/持有/观望）
  - 新闻摘要
  - 基本面分析
  - 市场情绪详情
  - 投资总结
- ✅ **指令支持**：
  - `代码` - 查看所有可用股票代码
  - `更新股票代码` - 刷新股票列表
  - `<SYMBOL>` - 分析指定股票（动态注册）
- ✅ **错误处理**：
  - 连接失败提示
  - 任务超时处理
  - 详细日志输出

---

## 🔧 技术实现

### API 集成
```typescript
// 提交任务
POST ${apiUrl}/api/analysis/submit?symbol=NVDA

// 轮询状态
GET ${apiUrl}/api/analysis/task/{task_id}

// 解析嵌套结构
task.result.result.symbol  // 单股票（嵌套！）
task.result.results[...]   // 多股票
```

### 配置项
| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `apiUrl` | `http://localhost:2380` | Stock Advisor API 地址 |
| `pollInterval` | `2000` | 轮询间隔（毫秒） |
| `maxPollAttempts` | `60` | 最大轮询次数（约2分钟） |

---

## 🏗️ 代码结构

```typescript
src/index.ts
├── Config 接口和 Schema
├── fetchStocks()         # 获取股票列表
├── submitAnalysis()       # 提交分析任务
├── pollTaskStatus()       # 轮询任务状态（核心逻辑）
├── formatAnalysis()       # 格式化分析结果
└── apply()                # 插件入口
    ├── ctx.on('ready')   # 初始化，注册股票指令
    ├── '代码' 指令
    └── '更新股票代码' 指令
```

---

## 🐛 已修复的关键问题

### 问题 1：API 返回结构不一致
**症状**: 插件一直超时，无法获取分析结果
**原因**: Stock Advisor 对单股票分析返回嵌套结构
```json
{
  "task": {
    "result": {
      "success": true,
      "result": {  // ← 嵌套的 result！
        "symbol": "NVDA",
        ...
      }
    }
  }
}
```
**解决**: 优先检查 `task.result.result.symbol`

### 问题 2：查询参数 vs 请求体
**症状**: 任务 ID 包含 `_all` 而不是股票代码
**原因**: API 期望查询参数 `?symbol=XXX`，而不是 JSON body
**解决**: 使用 `POST .../submit?symbol=${symbol}`

---

## 📦 发布流程

### 编译
```bash
npm run compile
```

### 发布到 NPM
```bash
npm version patch  # 0.0.5 → 0.0.6
npm publish
```

---

## 🎯 使用场景

### 典型对话流程
```
用户: 代码
Bot: 📋 可用股票代码:
     • NVDA - NVIDIA CORP
     • BABA - BABA
     • META - META
     
用户: NVDA
Bot: 正在分析 NVDA...
     
Bot: 📊 NVDA 分析报告
     ⏰ 2025-12-21 20:50:11
     
     📈 市场情绪: ✅ 积极
     
     🎯 操作建议: 🟢 持有
     理由: 考虑到持仓成本为179.95美元...
     
     📝 新闻摘要:
     近期NVIDIA在AI领域的表现...
     
     📌 投资总结:
     NVIDIA在AI领域的领导地位...
```

---

## 🚀 下一步计划

### 短期优化
- [ ] 添加分析历史查询指令
- [ ] 支持批量分析（多只股票）
- [ ] 缓存机制（避免重复分析）
- [ ] 更丰富的格式化选项（图表、链接）

### 中期功能
- [ ] 价格提醒功能
- [ ] 定时推送日报
- [ ] 自定义分析维度
- [ ] 与 Koishi 权限系统集成

### 长期规划
- [ ] 多账户支持
- [ ] 投资组合追踪
- [ ] 社群分享功能

---

## 🔗 依赖项目

- **Stock Advisor**: 后端分析服务
  - Docker Hub: `bkari/stock-advisor:latest`
  - 必须运行在网络可达的位置

---

## 📝 开发备注

### Koishi 插件开发要点
1. 动态指令注册：使用 `ctx.command()`
2. 异步操作：所有 HTTP 请求使用 `await`
3. 日志输出：使用 `ctx.logger.info/warn/error`
4. 消息发送：使用 `session.send()`

### 调试技巧
```typescript
// 检查 API 响应结构
ctx.logger.info(`Response keys: ${JSON.stringify(Object.keys(task.result))}`)

// 检查任务状态
ctx.logger.info(`Task status: ${task.status}`)
```

### TypeScript 编译
确保类型正确：
```typescript
interface AnalysisResult {
  symbol: string
  timestamp: string
  // ... 其他字段
}
```

---

## 🌐 网络配置

### 本地开发
```yaml
apiUrl: http://localhost:2380
```

### NAS 部署
```yaml
apiUrl: http://192.168.50.55:2380
```

### Docker 网络
```yaml
apiUrl: http://stock-advisor:8080  # 容器名
```

---

## 📞 故障排查

### 问题：无法连接到 Stock Advisor
- 检查 `apiUrl` 配置是否正确
- 确认 Stock Advisor 服务正在运行
- 测试网络连通性：`curl http://192.168.50.55:2380/health`

### 问题：分析超时
- 检查 Stock Advisor 日志
- 增加 `maxPollAttempts` 值
- 确认 LLM 服务响应正常

### 问题：股票列表为空
- 确认 Stock Advisor 中已添加股票
- 运行 `更新股票代码` 指令
- 检查插件日志

---

**最后更新**: 2025-12-21  
**状态**: ✅ 功能完整，生产可用  
**版本**: v0.0.6
