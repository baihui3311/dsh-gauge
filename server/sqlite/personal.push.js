// server/sqlite/personal.push.js —— 个人版检具下推规则（R1..R8）与执行器
export const PUSH_RULES = [
  // —— 维修主线：检具档案 → 报修单 → 维修任务单 → 维修记录 ——
  { FRuleID: 'R1', src: '203201', tgt: '203230', tgtName: '检具报修单', headMap: { 报修检具: '检具编号' } },
  { FRuleID: 'R2', src: '203230', tgt: '203231', tgtName: '检具维修任务单', headMap: { 检具编码: '报修检具', 来源报修单号: '报修单号', 报修内容: '故障描述' } },
  { FRuleID: 'R3', src: '203231', tgt: '203233', tgtName: '检具维修记录', headMap: { 检具编码: '检具编码', 来源任务单号: '单据编号', 维修类型: '维修类型', 维修内容: '报修内容', 负责人: '接收人' } },
  // —— 点检链：点检方案(含B1) → 点检任务单 → 点检记录 ——
  {
    FRuleID: 'R4', src: '203211', tgt: '203214', tgtName: '检具点检任务单',
    headMap: { 检具编码: '检具编码', 点检方案编码: '点检方案编码' },
    bodyMap: { B1: { 点检项目类型: '点检项目类型', 点检项目编码: '点检项目编码', 点检项目: '点检项目', 点检要求: '点检要求', 点检标准: '点检标准', 备注: '备注' } },
  },
  {
    FRuleID: 'R5', src: '203214', tgt: '203216', tgtName: '检具点检记录',
    headMap: { 检具编码: '检具编码', 点检方案编码: '点检方案编码', 来源任务单号: '单据编号' },
    bodyMap: { B1: { 点检项目类型: '点检项目类型', 点检项目编码: '点检项目编码', 点检项目: '点检项目', 点检要求: '点检要求', 点检数值: '点检数值', 点检结果: '点检结果', 备注: '备注' } },
  },
  // —— 保养链：保养方案(含B1) → 保养任务单 → 保养记录 ——
  {
    FRuleID: 'R6', src: '203221', tgt: '203224', tgtName: '检具保养任务单',
    headMap: { 检具编码: '检具编码', 保养方案编码: '保养方案编码' },
    bodyMap: { B1: { 保养项目类型: '保养项目类型', 保养项目编码: '保养项目编码', 保养项目: '保养项目', 保养要求: '保养要求', 备注: '备注' } },
  },
  {
    FRuleID: 'R7', src: '203224', tgt: '203226', tgtName: '检具保养记录',
    headMap: { 检具编码: '检具编码', 保养方案编码: '保养方案编码', 来源任务单号: '单据编号' },
    bodyMap: { B1: { 保养项目类型: '保养项目类型', 保养项目编码: '保养项目编码', 保养项目: '保养项目', 保养要求: '保养要求', 保养结果: '保养结果', 备注: '备注' } },
    bodyValueMap: { B1: { 保养结果: { 合格: '正常', 不合格: '异常' } } },
  },
  // —— 领用 → 归还闭环 ——
  { FRuleID: 'R8', src: '203242', tgt: '203243', tgtName: '检具归还记录单', headMap: { 检具编码: '检具编码', 检具名称: '检具名称', 来源领用单号: '单据编号', 归还人: '领用人' } },
]

export function convertRulesFor(strFunc) {
  const src = String(strFunc)
  return PUSH_RULES.filter((r) => r.src === src)
    .map((r) => ({ FRuleID: r.FRuleID, FTargetFormNumber: r.tgt, FTargetName: r.tgtName }))
}

function rowIdOf(row) {
  if (!row || typeof row !== 'object') return ''
  return String(row['单据内码'] ?? row.FInterID ?? '')
}

function pickByMap(src, map) {
  const out = {}
  for (const [tgtKey, srcKey] of Object.entries(map)) {
    const v = src[srcKey]
    if (v !== undefined && v !== null && v !== '') out[tgtKey] = v
  }
  return out
}

export function buildPushNextRow(adapter, source) {
  const strFunc = String(source && source.strFunc || '')
  const ruleId = String(source && source.FRuleID || '')
  const rule = PUSH_RULES.find((r) => r.src === strFunc && r.FRuleID === ruleId)
  if (!rule) throw new Error('未知下推规则，请刷新页面后重试')
  const rows = Array.isArray(source.Rows) ? source.Rows : []
  const fid = rowIdOf(rows[0])
  if (fid === '') throw new Error('请先选择要下推的源单据行')
  const isGaSrc = rule.src === '203201'
  const srcRow = isGaSrc ? adapter.getGauge(fid) : adapter.getPage(rule.src, fid)
  if (!srcRow) throw new Error('源单据不存在或已被删除')
  const next = { H: [pickByMap(srcRow, rule.headMap)] }
  if (rule.bodyMap) {
    const srcBodies = isGaSrc ? {} : adapter.getPageBodies(rule.src, fid)
    for (const [tab, map] of Object.entries(rule.bodyMap)) {
      const srcRows = Array.isArray(srcBodies[tab]) ? srcBodies[tab] : []
      const vmap = (rule.bodyValueMap && rule.bodyValueMap[tab]) || null
      next[tab] = srcRows.map((r) => {
        const picked = pickByMap(r, map)
        if (vmap) {
          for (const [col, tbl] of Object.entries(vmap)) {
            if (picked[col] != null && tbl[String(picked[col])] !== undefined) picked[col] = tbl[String(picked[col])]
          }
        }
        return picked
      })
    }
  }
  return next
}
