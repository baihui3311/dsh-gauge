// server/sqlite/personal.report.js —— 个人版检具 15 张统计报表（E001..E015）与钻取明细
export const REPORT_DEFS = {
  E010: { strFunc: 'E010', name: '检具履历', form: 'reportmulti' },
  E012: { strFunc: 'E012', name: '日、周、月检具使用情况统计', form: 'report' },
  E009: { strFunc: 'E009', name: '检具日常业务处理记录', form: 'report' },
  E013: { strFunc: 'E013', name: '月度检具保养计划执行情况统计', form: 'report' },
  E014: { strFunc: 'E014', name: '检具（保养、维修）周人员任务分配执行统计', form: 'reportmulti' },
  E011: { strFunc: 'E011', name: '近12个月检具故障次数统计', form: 'reportmulti' },
  E015: { strFunc: 'E015', name: '检具现存报废预测', form: 'report' },
  E005: { strFunc: 'E005', name: '检具领用记录', form: 'report' },
  E006: { strFunc: 'E006', name: '检具归还记录', form: 'report' },
  E001: { strFunc: 'E001', name: '检具点检记录', form: 'report' },
  E002: { strFunc: 'E002', name: '检具保养记录', form: 'report' },
  E003: { strFunc: 'E003', name: '检具报修记录', form: 'report' },
  E004: { strFunc: 'E004', name: '检具维修记录', form: 'report' },
  E008: { strFunc: 'E008', name: '检具盘点记录', form: 'report' },
  E007: { strFunc: 'E007', name: '检具寿命记录', form: 'report' },
}

export const isReportStrFunc = (sf) => Object.prototype.hasOwnProperty.call(REPORT_DEFS, String(sf))

function col(name, title = name) {
  return { name, field: name, title, width: 120, fix: '', contentTip: true, must: false, edit: false, hide: false, valueType: 'System.String', fitWidth: false }
}

export function buildReportFilterMeta(sf) {
  const def = REPORT_DEFS[String(sf)]
  if (!def) return { ok: false, strFunc: sf, message: `未知报表 strFunc：${sf}` }
  return {
    ok: true,
    strFunc: def.strFunc,
    doc: { FName: def.name, FIsBillStatus: false, FIsPrint: false, FDefDatediffType: 'M', FDefDatediff: 0 },
    filters: [
      { 列名: '检具编号', 数据类型: 'Varchar', 类型: 'H', 数据字段: 'FGANumber', FTABNumber: 'H' },
      { 列名: '开始日期', 数据类型: 'Date', 类型: 'H', 数据字段: 'DateFrom', FTABNumber: 'H' },
      { 列名: '结束日期', 数据类型: 'Date', 类型: 'H', 数据字段: 'DateTo', FTABNumber: 'H' },
    ],
    info: [],
    tabs: [],
    actions: [],
    convertRules: [],
    message: '',
  }
}

export function runReport(db, sf, filterForm = {}) {
  const def = REPORT_DEFS[String(sf)]
  if (!def) return { ok: false, strFunc: sf, message: `未知报表：${sf}` }
  const code = String(filterForm.FGANumber || filterForm['检具编号'] || filterForm.keyword || '').trim()
  const likeCode = code ? `%${code}%` : ''

  // reportFilter 出参（契约对齐模具版 buildReportFilter：行含 序号/关键字/标题/数据类型，前端 deriveFilterFields 读后三键）。
  // 仅下发已实现消费的条件：检具编号（下方 like 检具编号+名称）；开始/结束日期查询侧未消费，下发即假筛选，待补后追加。
  const RPT_FILTER = [
    { 序号: 1, 关键字: '检具编号', 标题: '检具编号', 数据类型: 'Varchar', 类型: 'H', 数据字段: 'FGANumber', FTABNumber: 'H' },
  ]

  if (sf === 'E007') {
    const rows = db.prepare(`select FGANumber, FName, FType, FGAStatus, FDesignLife, used_count, FLifeWarn, maint_interval_count, last_maint_count from T_GA_Gauge where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => {
      const life = Number(r.FDesignLife) || 0
      const used = Number(r.used_count) || 0
      const rem = life > 0 ? Math.max(0, Math.round((life - used) * 100) / 100) : 0
      const pct = life > 0 ? `${Math.min(100, Math.round((used / life) * 100))}%` : '-'
      return { 检具编号: r.FGANumber, 检具名称: r.FName, 检具类型: r.FType, 状态: r.FGAStatus, '设计寿命(次)': life, 累计使用次数: used, '剩余寿命(次)': rem, 消耗占比: pct, '保养周期(次)': Number(r.maint_interval_count) || 0 }
    })
    return { ok: true, head: ['检具编号', '检具名称', '检具类型', '状态', '设计寿命(次)', '累计使用次数', '剩余寿命(次)', '消耗占比', '保养周期(次)'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E015') {
    const rows = db.prepare(`select FGANumber, FName, FGAStatus, FDesignLife, used_count, FLifeWarn from T_GA_Gauge where deleted_at is null and FGAStatus <> '报废' ${likeCode ? 'and (FGANumber like ? or FName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => {
      const life = Number(r.FDesignLife) || 0
      const used = Number(r.used_count) || 0
      const rem = life > 0 ? Math.max(0, Math.round((life - used) * 100) / 100) : 0
      const warn = Number(r.FLifeWarn) || (life * 0.1)
      const risk = life > 0 && rem <= warn ? '高风险(临近报废)' : (life > 0 && rem <= life * 0.25 ? '中风险' : '正常')
      return { 检具编号: r.FGANumber, 检具名称: r.FName, 当前状态: r.FGAStatus, '设计寿命(次)': life, 累计使用次数: used, '剩余寿命(次)': rem, 预警等级: risk }
    })
    return { ok: true, head: ['检具编号', '检具名称', '当前状态', '设计寿命(次)', '累计使用次数', '剩余寿命(次)', '预警等级'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E010') {
    const rows = db.prepare(`select FGANumber, FName, FModel, FType, FGAStatus, FGAPlace, FDept, used_count, FDesignLife, FEnableDate from T_GA_Gauge where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 检具编号: r.FGANumber, 检具名称: r.FName, 规格型号: r.FModel, 检具类型: r.FType, 状态: r.FGAStatus, 存放库位: r.FGAPlace, 所属部门: r.FDept, 累计使用次数: Number(r.used_count) || 0, '设计寿命(次)': Number(r.FDesignLife) || 0, 启用日期: r.FEnableDate }))
    return {
      ok: true,
      head: ['检具编号', '检具名称', '规格型号', '检具类型', '状态', '存放库位', '所属部门', '累计使用次数', '设计寿命(次)', '启用日期'].map((k) => col(k)),
      data,
      totalCount: data.length,
      reportFilter: RPT_FILTER,
      RptTABGroup: [{ FGroupNumber: 'G1', FGroupName: '检具履历明细' }],
      RptTAB: [
        { FTABNumber: 'usage', FTABName: '检具使用汇报', FGroupNumber: 'G1' },
        { FTABNumber: 'maint', FTABName: '检具保养记录', FGroupNumber: 'G1' },
        { FTABNumber: 'repair', FTABName: '检具维修记录', FGroupNumber: 'G1' },
      ],
    }
  }

  if (sf === 'E012') {
    const rows = db.prepare(`select FGANumber, FGAName, count(*) cnt, round(sum(FRptUseCount), 2) total_cnt from T_GA_UseReport where deleted_at is null and FBillState = 1 ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} group by FGANumber, FGAName order by total_cnt desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 检具编号: r.FGANumber, 检具名称: r.FGAName, 汇报次数: Number(r.cnt) || 0, 累计汇报使用次数: Number(r.total_cnt) || 0 }))
    return { ok: true, head: ['检具编号', '检具名称', '汇报次数', '累计汇报使用次数'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E009') {
    const data = []
    const addRows = (type, list) => {
      for (const r of list) data.push({ 业务类型: type, 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 经办人: r.emp || '', 日期: r.dt || '', 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' })
    }
    const w = likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''
    const p = likeCode ? [likeCode, likeCode] : []
    addRows('领用', db.prepare(`select FBillNo, FGANumber, FGAName, FBorrower emp, FBorrowDate dt, FBillState from T_GA_Borrow where deleted_at is null ${w} order by FInterID desc limit 50`).all(...p))
    addRows('归还', db.prepare(`select FBillNo, FGANumber, FGAName, FReturner emp, FReturnDate dt, FBillState from T_GA_Return where deleted_at is null ${w} order by FInterID desc limit 50`).all(...p))
    addRows('使用汇报', db.prepare(`select FBillNo, FGANumber, FGAName, FReporter emp, FRptDate dt, FBillState from T_GA_UseReport where deleted_at is null ${w} order by FInterID desc limit 50`).all(...p))
    addRows('报废', db.prepare(`select FBillNo, FGANumber, FGAName, FApplyEmp emp, FApplyTime dt, FBillState from T_GA_Scrap where deleted_at is null ${w} order by FInterID desc limit 50`).all(...p))
    return { ok: true, head: ['业务类型', '单据编号', '检具编号', '检具名称', '经办人', '日期', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E013') {
    const rows = db.prepare(`select substr(FCreateDate,1,7) ym, count(*) total, sum(case when FBillState=1 then 1 else 0 end) done from T_GA_MainRecord where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} group by ym order by ym desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 月份: r.ym, 保养单数: Number(r.total) || 0, 已完成数: Number(r.done) || 0, 完成率: r.total ? `${Math.round((r.done / r.total) * 100)}%` : '0%' }))
    return { ok: true, head: ['月份', '保养单数', '已完成数', '完成率'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E014') {
    const map = new Map()
    for (const r of db.prepare('select FOperatEmp emp, count(*) c from T_GA_MainRecord where deleted_at is null group by FOperatEmp').all()) {
      const k = r.emp || '未指定'
      map.set(k, { 人员: k, 保养任务数: Number(r.c) || 0, 维修任务数: 0 })
    }
    for (const r of db.prepare('select FOperatEmp emp, count(*) c from T_GA_Server where deleted_at is null group by FOperatEmp').all()) {
      const k = r.emp || '未指定'
      const cur = map.get(k) || { 人员: k, 保养任务数: 0, 维修任务数: 0 }
      cur.维修任务数 = Number(r.c) || 0
      map.set(k, cur)
    }
    const data = [...map.values()].map((x) => ({ ...x, 合计任务数: x.保养任务数 + x.维修任务数 }))
    return { ok: true, head: ['人员', '保养任务数', '维修任务数', '合计任务数'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E011') {
    const rows = db.prepare(`select substr(FCreateDate,1,7) ym, FGANumber, FGAName, count(*) cnt from T_GA_Repair where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} group by ym, FGANumber, FGAName order by ym desc, cnt desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 月份: r.ym, 检具编号: r.FGANumber, 检具名称: r.FGAName, 故障次数: Number(r.cnt) || 0 }))
    return { ok: true, head: ['月份', '检具编号', '检具名称', '故障次数'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E005') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FBorrower, FDept, FBorrowDate, FPurpose, FBillState from T_GA_Borrow where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 领用人: r.FBorrower, 领用部门: r.FDept, 领用日期: r.FBorrowDate, 领用用途: r.FPurpose, 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['单据编号', '检具编号', '检具名称', '领用人', '领用部门', '领用日期', '领用用途', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E006') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FSourceBillNo, FReturner, FReceiver, FReturnDate, FReturnPlace, FResult, FBillState from T_GA_Return where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 来源领用单号: r.FSourceBillNo, 归还人: r.FReturner, 接收人: r.FReceiver, 归还日期: r.FReturnDate, 归还库位: r.FReturnPlace, 归还状态: r.FResult, 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['单据编号', '检具编号', '检具名称', '来源领用单号', '归还人', '接收人', '归还日期', '归还库位', '归还状态', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E001') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FScheNumber, FOperatEmp, FChkEndTime, FConclusion, FBillState from T_GA_CheckRecord where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 点检方案: r.FScheNumber, 点检人: r.FOperatEmp, 完成时间: r.FChkEndTime, 点检结论: r.FConclusion, 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['单据编号', '检具编号', '检具名称', '点检方案', '点检人', '完成时间', '点检结论', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E002') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FScheNumber, FOperatEmp, FMainEndTime, FResult, FCost, FBillState from T_GA_MainRecord where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 保养方案: r.FScheNumber, 保养人: r.FOperatEmp, 完成时间: r.FMainEndTime, 保养结果: r.FResult, 保养费用: Number(r.FCost) || 0, 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['单据编号', '检具编号', '检具名称', '保养方案', '保养人', '完成时间', '保养结果', '保养费用', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E003') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FFaultLevel, FFaultDesc, FReporter, FStatus, FBillState from T_GA_Repair where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 报修单号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 故障级别: r.FFaultLevel, 故障描述: r.FFaultDesc, 报修人: r.FReporter, 处理状态: r.FStatus, 单据状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['报修单号', '检具编号', '检具名称', '故障级别', '故障描述', '报修人', '处理状态', '单据状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E004') {
    const rows = db.prepare(`select FBillNo, FGANumber, FGAName, FServerType, FOperatEmp, FRepairDate, FResult, FCost, FBillState from T_GA_Server where deleted_at is null ${likeCode ? 'and (FGANumber like ? or FGAName like ?)' : ''} order by FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 单据编号: r.FBillNo, 检具编号: r.FGANumber, 检具名称: r.FGAName, 维修类型: r.FServerType, 处理人: r.FOperatEmp, 维修日期: r.FRepairDate, 维修结果: r.FResult, 维修费用: Number(r.FCost) || 0, 状态: Number(r.FBillState) === 1 ? '已审核' : '创建' }))
    return { ok: true, head: ['单据编号', '检具编号', '检具名称', '维修类型', '处理人', '维修日期', '维修结果', '维修费用', '状态'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  if (sf === 'E008') {
    const rows = db.prepare(`select h.FBillNo, h.FStockDate, e.FGANumber, e.FGAName, e.FBookQty, e.FActualQty, e.FDiffQty, e.FResult from T_GA_StocktakingEntry e join T_GA_Stocktaking h on h.FInterID = e.FInterID where h.deleted_at is null ${likeCode ? 'and (e.FGANumber like ? or e.FGAName like ?)' : ''} order by h.FInterID desc`).all(...(likeCode ? [likeCode, likeCode] : []))
    const data = rows.map((r) => ({ 盘点单号: r.FBillNo, 盘点日期: r.FStockDate, 检具编号: r.FGANumber, 检具名称: r.FGAName, 账面数量: Number(r.FBookQty) || 0, 实盘数量: Number(r.FActualQty) || 0, 盈亏差额: Number(r.FDiffQty) || 0, 盘点结果: r.FResult }))
    return { ok: true, head: ['盘点单号', '盘点日期', '检具编号', '检具名称', '账面数量', '实盘数量', '盈亏差额', '盘点结果'].map((k) => col(k)), data, totalCount: data.length, reportFilter: RPT_FILTER }
  }

  return { ok: true, head: [], data: [], totalCount: 0 }
}

export function runReportDetail(db, sf, row = {}, strTab = 'usage') {
  const code = String(row['检具编号'] || row.FGANumber || '').trim()
  if (!code) return { ok: true, data: [], tabs: [] }
  const usage = db.prepare('select FBillNo 单据编号, FRptDate 日期, FRptUseCount 使用次数, FReporter 汇报人 from T_GA_UseReport where FGANumber = ? and deleted_at is null order by FInterID desc limit 20').all(code)
  const maint = db.prepare('select FBillNo 单据编号, FMainEndTime 日期, FOperatEmp 保养人, FResult 结果, FCost 费用 from T_GA_MainRecord where FGANumber = ? and deleted_at is null order by FInterID desc limit 20').all(code)
  const repair = db.prepare('select FBillNo 单据编号, FRepairDate 日期, FOperatEmp 维修人, FResult 结果, FCost 费用 from T_GA_Server where FGANumber = ? and deleted_at is null order by FInterID desc limit 20').all(code)
  const byTab = { usage, maint, repair }
  const tabKey = String(strTab || 'usage')
  return {
    ok: true,
    data: byTab[tabKey] || usage,
    tabs: [
      { key: 'usage', name: '检具使用汇报', head: ['单据编号', '日期', '使用次数', '汇报人'].map((k) => col(k)), data: usage },
      { key: 'maint', name: '检具保养记录', head: ['单据编号', '日期', '保养人', '结果', '费用'].map((k) => col(k)), data: maint },
      { key: 'repair', name: '检具维修记录', head: ['单据编号', '日期', '维修人', '结果', '费用'].map((k) => col(k)), data: repair },
    ],
  }
}
