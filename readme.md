# koishi-plugin-aka-sa-caller

Koishi 插件，用于集成 Stock Advisor 服务，实现股票分析功能。

## 功能特性

- 🔄 **动态股票指令**：根据 Stock Advisor 中的股票列表自动创建指令
- 📊 **异步分析**：提交分析任务并自动轮询结果
- 📋 **股票列表**：查看所有可用的股票代码
- 🔄 **实时更新**：刷新股票列表以获取最新添加的股票
- ⚠️ **错误处理**：完整的错误提示和超时处理

## 安装

在 Koishi 插件市场搜索 `aka-sa-caller` 或使用以下命令安装：

```bash
npm install koishi-plugin-aka-sa-caller
```

## 配置

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `apiUrl` | `http://localhost:2380` | Stock Advisor API 地址 |
| `pollInterval` | `2000` | 轮询间隔（毫秒） |
| `maxPollAttempts` | `60` | 最大轮询次数（约2分钟） |

## 使用方法

### 1. 查看可用股票代码

```
代码
```

返回所有可用的股票代码列表。

### 2. 分析股票

直接输入股票代码即可触发分析：

```
NVDA
```

插件会：
1. 提交分析任务到 Stock Advisor
2. 显示"正在分析..."提示
3. 自动轮询任务状态
4. 返回完整的分析结果

### 3. 更新股票列表

当在 Stock Advisor 中添加新股票后，使用此指令刷新：

```
更新股票代码
```

## 前置条件

1. Stock Advisor 服务需要运行（默认 `http://localhost:2380`）
2. Stock Advisor 已配置好 API 和股票列表
3. 确保网络连接正常

## 许可证

MIT

## 作者

Baka_Akari
