import { Context, Schema, h } from 'koishi'

export const name = 'aka-sa-caller'

export interface Config {
  apiUrl: string
  pollInterval: number
  maxPollAttempts: number
  adminUsers: string[]
}

export const Config: Schema<Config> = Schema.object({
  apiUrl: Schema.string().default('http://localhost:2380').description('Stock Advisor API地址'),
  pollInterval: Schema.number().default(2000).description('轮询间隔（毫秒）'),
  maxPollAttempts: Schema.number().default(60).description('最大轮询次数（约2分钟）'),
  adminUsers: Schema.array(String).default([]).description('管理员用户列表（用户ID），留空则所有人可用'),
})

interface Stock {
  symbol: string
  name: string
  cost_price: number
  quantity: number
}

interface AnalysisResult {
  symbol: string
  timestamp: string
  sentiment: 'positive' | 'negative' | 'neutral'
  action?: string
  [key: string]: any  // 接受任意字段，自动适配SA服务的任何返回格式
}

export function apply(ctx: Context, config: Config) {
  let stockCache: Stock[] = []

  // 权限检查函数
  function isAdmin(userId: string): boolean {
    // 如果管理员列表为空，则所有人都可以使用
    if (!config.adminUsers || config.adminUsers.length === 0) {
      return true
    }
    // 检查用户是否在管理员列表中
    return config.adminUsers.includes(userId)
  }

  // 获取股票列表
  async function fetchStocks(): Promise<Stock[]> {
    try {
      const response = await ctx.http.get<{ success: boolean; stocks: Stock[] }>(
        `${config.apiUrl}/api/stocks`
      )
      if (response.success) {
        return response.stocks
      }
      return []
    } catch (error) {
      ctx.logger.error(`获取股票列表失败: ${error}`)
      return []
    }
  }

  // 提交分析任务
  async function submitAnalysis(symbol: string): Promise<string | null> {
    try {
      // FastAPI 的这个端点使用查询参数，不是 body
      const response = await ctx.http.post<{ success: boolean; task_id: string }>(
        `${config.apiUrl}/api/analysis/submit?symbol=${encodeURIComponent(symbol)}`
      )
      if (response.success) {
        return response.task_id
      }
      return null
    } catch (error) {
      ctx.logger.error(`提交分析任务失败: ${error}`)
      return null
    }
  }

  // 轮询任务状态
  async function pollTaskStatus(taskId: string, symbol: string): Promise<AnalysisResult | null> {
    for (let i = 0; i < config.maxPollAttempts; i++) {
      try {
        const response = await ctx.http.get<{
          success: boolean
          task: {
            task_id: string
            symbol: string | null
            status: 'pending' | 'running' | 'completed' | 'failed'
            result?: any
            error?: string
          }
        }>(`${config.apiUrl}/api/analysis/task/${taskId}`)

        if (response.success) {
          const task = response.task

          if (task.status === 'completed' && task.result) {
            // 详细日志：查看实际数据结构
            ctx.logger.info(`🔍 调试信息:`);
            ctx.logger.info(`  task.result类型: ${typeof task.result}`);
            ctx.logger.info(`  task.result键: ${JSON.stringify(Object.keys(task.result))}`);
            ctx.logger.info(`  task.result.success: ${task.result.success}`);
            ctx.logger.info(`  task.result.message: ${task.result.message}`);

            // 检查后端分析是否成功
            if (task.result.success === false) {
              ctx.logger.error(`❌ 后端分析失败: ${task.result.message}`);
              return null;
            }

            if (task.result.result !== undefined) {
              ctx.logger.info(`  task.result.result存在: true`);
              ctx.logger.info(`  task.result.result类型: ${typeof task.result.result}`);
              if (typeof task.result.result === 'object' && task.result.result !== null) {
                ctx.logger.info(`  task.result.result键: ${JSON.stringify(Object.keys(task.result.result))}`);
                if (task.result.result.symbol) {
                  ctx.logger.info(`  task.result.result.symbol: ${task.result.result.symbol}`);
                }
              }
            } else {
              ctx.logger.info(`  task.result.result不存在`);
            }

            // API返回格式：
            // 单股票: { success, message, result: {symbol, ...} } - 嵌套的result!

            // 1. 检查嵌套的 result.result (Backend标准格式)
            if (task.result.result && typeof task.result.result === 'object' && task.result.result.symbol) {
              ctx.logger.info(`✅ 单股票分析完成: ${task.result.result.symbol}`);
              return task.result.result as AnalysisResult;
            }

            // 2. 检查 results 数组 (多股票)
            if (Array.isArray(task.result.results)) {
              const results = task.result.results;
              if (results.length > 0) {
                const analysis = results.find((a: AnalysisResult) => a.symbol === symbol);
                if (analysis) {
                  ctx.logger.info(`✅ 从results找到: ${symbol}`);
                  return analysis;
                }
                return results[0];
              }
            }

            // 3. 检查 analyses 数组 (兼容旧版本)
            if (Array.isArray(task.result.analyses)) {
              const analyses = task.result.analyses;
              if (analyses.length > 0) {
                const analysis = analyses.find((a: AnalysisResult) => a.symbol === symbol);
                if (analysis) {
                  return analysis;
                }
                return analyses[0];
              }
            }

            // 4. 直接的 AnalysisResult (备用)
            if (task.result.symbol) {
              ctx.logger.info(`✅ 直接result: ${task.result.symbol}`);
              return task.result as AnalysisResult;
            }

            // 无法解析
            ctx.logger.error(`❌ 无法解析result，键: ${JSON.stringify(Object.keys(task.result))}`);
          } else if (task.status === 'failed') {
            ctx.logger.error(`任务失败: ${task.error}`);
            return null;
          }
        }
      } catch (error) {
        ctx.logger.error(`查询任务状态失败: ${error}`);
      }

      // 等待后重试
      await new Promise(resolve => setTimeout(resolve, config.pollInterval));
    }

    ctx.logger.warn(`任务 ${taskId} 超时`);
    return null;
  }

  // 格式化分析结果（动态适配所有字段）
  function formatAnalysis(analysis: AnalysisResult, stock?: any, isPrivacyMode: boolean = false): string {
    const parts: string[] = []

    // 标题（固定）
    parts.push(`📊 ${analysis.symbol} 分析报告`)

    // 隐私模式下不显示持仓信息
    if (!isPrivacyMode && stock?.cost_price && stock?.quantity) {
      parts.push(`💰 成本: $${stock.cost_price} × ${stock.quantity}股`)
    }

    parts.push(`⏰ ${new Date(analysis.timestamp).toLocaleString('zh-CN')}`)
    parts.push('')

    // 情绪（固定）
    const sentimentEmoji = {
      positive: '✅ 积极',
      negative: '❌ 消极',
      neutral: '⚪ 中性'
    }
    parts.push(`📈 市场情绪: ${sentimentEmoji[analysis.sentiment] || '未知'}`)
    parts.push('')

    // 字段映射配置（预定义常用字段的显示样式）
    const fieldMapping: Record<string, { emoji: string; name: string; order: number }> = {
      action: { emoji: '🎯', name: '操作建议', order: 1 },
      action_reason: { emoji: '💭', name: '操作理由', order: 2 },
      short_term_outlook: { emoji: '⚡', name: '短期展望(1周)', order: 3 },
      mid_term_outlook: { emoji: '📈', name: '中期展望(1-3月)', order: 4 },
      technical_view: { emoji: '📊', name: '技术面分析', order: 5 },
      news_summary: { emoji: '📰', name: '新闻摘要', order: 6 },
      risk_warning: { emoji: '⚠️', name: '风险提示', order: 7 },
      conclusion: { emoji: '📌', name: '投资总结', order: 8 },
      // 旧字段兼容
      fundamental_analysis: { emoji: '🏢', name: '基本面分析', order: 10 },
      market_sentiment: { emoji: '💹', name: '市场情绪', order: 11 },
      analyst_opinion: { emoji: '👨‍💼', name: '分析师观点', order: 12 },
      future_prediction: { emoji: '🔮', name: '未来趋势预判', order: 13 },
      technical_indicators: { emoji: '📊', name: '技术指标', order: 14 }
    }

    const fieldsToDisplay: Array<{ key: string; value: string; order: number }> = []

    // 动态适配所有字段
    for (const [key, value] of Object.entries(analysis)) {
      // 跳过固定字段和系统字段
      if (['symbol', 'timestamp', 'sentiment'].includes(key)) continue
      if (typeof value !== 'string') continue  // 只处理字符串类型的字段

      // 过滤掉无意义的默认值
      const meaninglessValues = [
        '暂无相关分析', '分析数据不足', '无法获取数据', '暂未提供', '暂无',
        '数据解析失败', '基本面分析数据不足', '市场情绪分析数据不足',
        '分析师观点数据不足', '未来趋势预判数据不足', '技术指标数据不足',
        '请注意市场风险，理性投资', '建议保持观望', '暂无数据'
      ]
      if (meaninglessValues.includes(value)) continue

      const mapping = fieldMapping[key]
      fieldsToDisplay.push({
        key,
        value,
        order: mapping?.order || 99  // 未定义的字段放最后
      })
    }

    // 按order排序
    fieldsToDisplay.sort((a, b) => a.order - b.order)

    // 格式化输出
    for (const field of fieldsToDisplay) {
      const mapping = fieldMapping[field.key]

      if (mapping) {
        // 已知字段：使用emoji + 中文名
        parts.push(`${mapping.emoji} ${mapping.name}:`)
        parts.push(field.value)
        parts.push('')
      } else {
        // 未知字段：自动转换字段名
        const displayName = field.key
          .replace(/_/g, ' ')  // 下划线转空格
          .replace(/([A-Z])/g, ' $1')  // 驼峰转空格
          .trim()
        parts.push(`• ${displayName}:`)
        parts.push(field.value)
        parts.push('')
      }
    }

    if (isPrivacyMode) {
      parts.push('🔒 (隐私模式已启用)')
    }

    return parts.join('\n').trim()
  }

  // 初始化时获取股票列表
  ctx.on('ready', async () => {
    stockCache = await fetchStocks()
    ctx.logger.info(`已加载 ${stockCache.length} 只股票`)

    // 动态注册股票指令
    for (const stock of stockCache) {
      ctx.command(`${stock.symbol}`, `分析 ${stock.name}`)
        .action(async ({ session }) => {
          // 权限检查
          if (!isAdmin(session.userId)) {
            return '❌ 无权限使用此功能'
          }

          await session.send(`正在分析 ${stock.symbol}...`)

          const taskId = await submitAnalysis(stock.symbol)
          if (!taskId) {
            return '❌ 提交分析任务失败，请稍后重试'
          }

          const result = await pollTaskStatus(taskId, stock.symbol)
          if (!result) {
            return '❌ 分析失败或超时，请稍后重试'
          }

          return formatAnalysis(result)
        })
    }
  })

  // 查看可用股票代码
  ctx.command('代码', '查看所有可用的股票代码')
    .action(async ({ session }) => {
      // 权限检查
      if (!isAdmin(session.userId)) {
        return '❌ 无权限使用此功能'
      }

      if (stockCache.length === 0) {
        return '⚠️ 暂无股票，请在 Stock Advisor 中添加'
      }

      const lines = ['📋 可用股票代码:']
      for (const stock of stockCache) {
        lines.push(`• ${stock.symbol} - ${stock.name}`)
      }
      lines.push('')
      lines.push('💡 直接输入股票代码即可查询分析')

      return lines.join('\n')
    })

  // 更新股票列表
  ctx.command('更新股票代码', '从 Stock Advisor 刷新股票列表')
    .action(async ({ session }) => {
      // 权限检查
      if (!isAdmin(session.userId)) {
        return '❌ 无权限使用此功能'
      }

      await session.send('正在更新...')

      const oldCount = stockCache.length
      stockCache = await fetchStocks()
      const newCount = stockCache.length

      // 重新注册指令（Koishi 会自动处理重复注册）
      for (const stock of stockCache) {
        ctx.command(`${stock.symbol}`, `分析 ${stock.name}`)
          .option('privacy', '-p 隐私模式（隐藏价格和持仓）')
          .action(async ({ session, options }) => {
            // 权限检查
            if (!isAdmin(session.userId)) {
              return '❌ 无权限使用此功能'
            }

            await session.send(`正在分析 ${stock.symbol}...`)

            const taskId = await submitAnalysis(stock.symbol)
            if (!taskId) {
              return '❌ 提交分析任务失败，请稍后重试'
            }

            const result = await pollTaskStatus(taskId, stock.symbol)
            if (!result) {
              return '❌ 分析失败或超时，请稍后重试'
            }

            return formatAnalysis(result, stock, options?.privacy || false)
          })
      }

      if (newCount > oldCount) {
        return `✅ 更新成功！新增 ${newCount - oldCount} 只股票，当前共 ${newCount} 只`
      } else if (newCount < oldCount) {
        return `✅ 更新成功！减少 ${oldCount - newCount} 只股票，当前共 ${newCount} 只`
      } else {
        return `✅ 更新成功！当前共 ${newCount} 只股票`
      }
    })

  // 分析黄金
  ctx.command('分析黄金', '分析黄金市场行情')
    .action(async ({ session }) => {
      const userId = session?.userId
      if (!userId) {
        return '❌ 无法获取用户信息'
      }

      if (!isAdmin(userId)) {
        return '❌ 权限不足：仅管理员可以使用分析功能'
      }

      await session.send('⏳ 正在分析黄金市场...')

      const taskId = await submitAnalysis('GOLD')
      if (!taskId) {
        return '❌ 提交分析任务失败'
      }

      const result = await pollTaskStatus(taskId, 'GOLD')
      if (!result) {
        return '❌ 分析超时或失败'
      }

      return formatAnalysis(result, undefined, false)
    })

  // 分析白银
  ctx.command('分析白银', '分析白银市场行情')
    .action(async ({ session }) => {
      const userId = session?.userId
      if (!userId) {
        return '❌ 无法获取用户信息'
      }

      if (!isAdmin(userId)) {
        return '❌ 权限不足：仅管理员可以使用分析功能'
      }

      await session.send('⏳ 正在分析白银市场...')

      const taskId = await submitAnalysis('SILVER')
      if (!taskId) {
        return '❌ 提交分析任务失败'
      }

      const result = await pollTaskStatus(taskId, 'SILVER')
      if (!result) {
        return '❌ 分析超时或失败'
      }

      return formatAnalysis(result, undefined, false)
    })

  // 总体分析命令
  ctx.command('总体分析 [options:text]', '获取投资组合总体分析')
    .option('privacy', '-p 隐私模式（隐藏金额和持仓数量）')
    .action(async ({ session, options }) => {
      if (!isAdmin(session.userId)) {
        return '❌ 无权限使用此功能'
      }

      await session.send('正在生成总体分析...')

      try {
        const response = await ctx.http.get<{
          success: boolean
          data?: {
            timestamp: string
            summary: {
              total_stocks: number
              total_cost: number
              total_value: number
              total_profit: number
              profit_percent: number
            }
            stocks: Array<{
              symbol: string
              current_price: number
              profit_loss_percent: number
              short_comment: string
              trend: string
              action: string
            }>
            overall_suggestion: string
          }
          message?: string
        }>(`${config.apiUrl}/api/portfolio/overview`)

        if (!response.success || !response.data) {
          return `❌ ${response.message || '获取分析失败'}`
        }

        const data = response.data
        const isPrivacyMode = options?.privacy || false
        const parts: string[] = []

        parts.push('📊 投资组合总体分析')
        parts.push(`⏰ ${new Date(data.timestamp).toLocaleString('zh-CN')}`)
        parts.push('')

        if (!isPrivacyMode) {
          // 完整模式
          parts.push('💰 投资组合概况:')
          parts.push(`总市值: $${data.summary.total_value.toLocaleString()}`)
          parts.push(`总成本: $${data.summary.total_cost.toLocaleString()}`)
          parts.push(`总盈亏: ${data.summary.total_profit >= 0 ? '+' : ''}$${Math.abs(data.summary.total_profit).toLocaleString()} (${data.summary.profit_percent >= 0 ? '+' : ''}${data.summary.profit_percent.toFixed(2)}%)`)
          parts.push(`持仓数: ${data.summary.total_stocks} 只`)
        } else {
          // 隐私模式
          const profitStatus = data.summary.profit_percent >= 5 ? '盈利较好 📗' :
            data.summary.profit_percent >= 0 ? '盈利 📗' :
              data.summary.profit_percent >= -5 ? '小幅亏损 📕' : '亏损 📕'
          parts.push('📊 整体状态:')
          parts.push(profitStatus)
        }
        parts.push('')

        parts.push('📈 个股情况:')
        for (const stock of data.stocks) {
          const trendEmoji = { positive: '✅', neutral: '⚪', negative: '❌' }
          parts.push(`${trendEmoji[stock.trend] || '⚪'} ${stock.symbol}: ${stock.action}`)

          if (!isPrivacyMode) {
            parts.push(`  当前: $${stock.current_price.toFixed(2)} (${stock.profit_loss_percent >= 0 ? '+' : ''}${stock.profit_loss_percent.toFixed(2)}%)`)
          }

          parts.push(`  ${stock.short_comment}`)
          parts.push('')
        }

        parts.push('💡 今日操作建议:')
        parts.push(data.overall_suggestion)

        if (isPrivacyMode) {
          parts.push('')
          parts.push('🔒 (隐私模式已启用)')
        }

        return parts.join('\n')
      } catch (error) {
        ctx.logger.error(`获取总体分析失败: ${error}`)
        return '❌ 获取总体分析失败，请检查服务状态'
      }
    })
}
