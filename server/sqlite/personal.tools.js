// server/sqlite/personal.tools.js —— 个人版检具宿主 AI 工具注册
export function registerPersonalTools(ctx, adapter) {
  if (!ctx || !ctx.tools || typeof ctx.tools.register !== 'function') return
  try {
    ctx.tools.register({
      name: 'm10_gauge_personal_summary',
      description: '查询本地个人版检具台账汇总、保养预警与寿命状态',
      parameters: { type: 'object', properties: { keyword: { type: 'string' } } },
      execute: async (args = {}) => {
        const { head } = adapter.listGauges({ keyword: args.keyword || '', page: 1, pageSize: 100 })
        return { ok: true, total: head.length, items: head.slice(0, 20) }
      },
    })
  } catch { /* ignore when host tools unavailable */ }
}
