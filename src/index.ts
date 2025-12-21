import { Context, Schema, h } from 'koishi'

export const name = 'aka-sa-caller'

export interface Config {
  apiUrl: string
  pollInterval: number
  maxPollAttempts: number
}

export const Config: Schema<Config> = Schema.object({
  apiUrl: Schema.string().default('http://localhost:2380').description('Stock Advisor API地址'),
  pollInterval: Schema.number().default(2000).description('轮询间隔（毫秒）'),
  maxPollAttempts: Schema.number().default(60).description('最大轮询次数（约2分钟）'),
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
  news_summary: string
  action?: string
  action_reason?: string
  conclusion?: string
  fundamental_analysis?: string
  market_sentiment?: string
  analyst_view?: string
}

export function apply(ctx: Context, config: Config) {
  let stockCache: Stock[] = []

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
            // API返回格式：
            // 单股票: { success, message, result: {symbol, ...} } - 嵌套的result!
            // 多股票: { success, message, results: [...] }

            // 1. 检查嵌套的 result.result.symbol (单股票)
            if (task.result.result && task.result.result.symbol) {
              ctx.logger.info(`✅ 单股票分析完成: ${task.result.result.symbol}`)
              return task.result.result as AnalysisResult
            }

            // 2. 检查 results 数组 (多股票)
            if (Array.isArray(task.result.results)) {
              const results = task.result.results
              if (results.length > 0) {
                const analysis = results.find((a: AnalysisResult) => a.symbol === symbol)
                if (analysis) {
                  ctx.logger.info(`✅ 从results找到: ${symbol}`)
                  return analysis
                }
                return results[0]
              }
            }

            // 3. 检查 analyses 数组 (兼容旧版本)
            if (Array.isArray(task.result.analyses)) {
              const analyses = task.result.analyses
              if (analyses.length > 0) {
                const analysis = analyses.find((a: AnalysisResult) => a.symbol === symbol)
                if (analysis) {
                  return analysis
                }
                return analyses[0]
              }
            }

            // 4. 直接的 AnalysisResult (备用)
            if (task.result.symbol) {
              ctx.logger.info(`✅ 直接result: ${task.result.symbol}`)
              return task.result as AnalysisResult
            }

            // 无法解析
            ctx.logger.error(`❌ 无法解析result，键: ${JSON.stringify(Object.keys(task.result))}`)
          } else if (task.status === 'failed') {
            ctx.logger.error(`任务失败: ${task.error}`)
            return null
          }
        }
      } catch (error) {
        ctx.logger.error(`查询任务状态失败: ${error}`)
      }

      // 等待后重试
      await new Promise(resolve => setTimeout(resolve, config.pollInterval))
    }

    ctx.logger.warn(`任务 ${taskId} 超时`)
    return null
  }

  // 格式化分析结果
  function formatAnalysis(analysis: AnalysisResult): string {
    const parts: string[] = []

    // 标题
    parts.push(`📊 ${analysis.symbol} 分析报告`)
    parts.push(`⏰ ${new Date(analysis.timestamp).toLocaleString('zh-CN')}`)
    parts.push('')

    // 情绪
    const sentimentEmoji = {
      positive: '✅  积极',
      negative: '❌ 消极',
      neutral: '⚪ 中性'
    }
    parts.push(`📈 市场情绪: ${sentimentEmoji[analysis.sentiment] || '未知'}`)
    parts.push('')

    // 操作建议
    if (analysis.action) {
      const actionEmoji = {
        '加仓': '🟢',
        '减仓': '🔴',
        '持有': '🟡',
        '观望': '⚪'
      }
      parts.push(`🎯 操作建议: ${actionEmoji[analysis.action] || ''} ${analysis.action}`)
      if (analysis.action_reason) {
        parts.push(`理由: ${analysis.action_reason}`)
      }
      parts.push('')
    }

    // 新闻摘要
    if (analysis.news_summary) {
      parts.push('📝 新闻摘要:')
      parts.push(analysis.news_summary)
      parts.push('')
    }

    // 基本面分析
    if (analysis.fundamental_analysis &&
      analysis.fundamental_analysis !== '数据解析失败' &&
      analysis.fundamental_analysis !== '基本面分析数据不足') {
      parts.push('🏢 基本面分析:')
      parts.push(analysis.fundamental_analysis)
      parts.push('')
    }

    // 市场情绪
    if (analysis.market_sentiment &&
      analysis.market_sentiment !== '市场情绪分析数据不足') {
      parts.push('💹 市场情绪:')
      parts.push(analysis.market_sentiment)
      parts.push('')
    }

    // 投资总结
    if (analysis.conclusion) {
      parts.push('📌 投资总结:')
      parts.push(analysis.conclusion)
    }

    return parts.join('\n')
  }

  // 初始化时获取股票列表
  ctx.on('ready', async () => {
    stockCache = await fetchStocks()
    ctx.logger.info(`已加载 ${stockCache.length} 只股票`)

    // 动态注册股票指令
    for (const stock of stockCache) {
      ctx.command(`${stock.symbol}`, `分析 ${stock.name}`)
        .action(async ({ session }) => {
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
    .action(async () => {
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
      await session.send('正在更新...')

      const oldCount = stockCache.length
      stockCache = await fetchStocks()
      const newCount = stockCache.length

      // 重新注册指令（Koishi 会自动处理重复注册）
      for (const stock of stockCache) {
        ctx.command(`${stock.symbol}`, `分析 ${stock.name}`)
          .action(async ({ session }) => {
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

      if (newCount > oldCount) {
        return `✅ 更新成功！新增 ${newCount - oldCount} 只股票，当前共 ${newCount} 只`
      } else if (newCount < oldCount) {
        return `✅ 更新成功！减少 ${oldCount - newCount} 只股票，当前共 ${newCount} 只`
      } else {
        return `✅ 更新成功！当前共 ${newCount} 只股票`
      }
    })
}
