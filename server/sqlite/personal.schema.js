// server/sqlite/personal.schema.js —— 个人版检具档案（203201）字段映射、契约翻译与派生计算
import { convertRulesFor } from './personal.push.js'

export const GAUGE_FIELDS = [
  { metaKey: '使用组织', dbCol: 'FORGID', title: '使用组织', type: 'dict', dict: 'org', itemRef: 'GaOrg', readonly: true, showLock: true },
  { metaKey: '单据内码', dbCol: 'FInterID', title: '内码', type: 'int', hidden: true },
  { metaKey: '检具编号', dbCol: 'FGANumber', title: '检具编号', type: 'text', required: true },
  { metaKey: '检具名称', dbCol: 'FName', title: '检具名称', type: 'text', required: true },
  { metaKey: '检具简称', dbCol: 'FBriefName', title: '检具简称', type: 'text' },
  { metaKey: '规格型号', dbCol: 'FModel', title: '规格型号', type: 'text' },
  { metaKey: '类型', dbCol: 'FType', title: '检具类型', type: 'dict', dict: 'gauge_type', itemRef: 'GaType' },
  { metaKey: '检具小类', dbCol: 'FSmallType', title: '检具小类', type: 'text' },
  { metaKey: '状态', dbCol: 'FGAStatus', title: '检具状态', type: 'enum', enum: ['在库', '生产', '点检', '保养', '维修', '停用', '报废'], default: '在库' },
  { metaKey: '存放库位', dbCol: 'FGAPlace', title: '存放库位', type: 'dict', dict: 'gauge_location', itemRef: 'GaLocation' },
  { metaKey: '检具组', dbCol: 'FGAGroup', title: '检具组', type: 'dict', dict: 'gauge_group', itemRef: 'GaGroup' },
  { metaKey: '所属部门', dbCol: 'FDept', title: '车间/部门', type: 'dict', dict: 'dept', itemRef: 'GaDept' },
  { metaKey: '生产中心', dbCol: 'FProdLine', title: '生产中心', type: 'dict', dict: 'prod_line', itemRef: 'GaProdLine' },
  { metaKey: '存放仓库', dbCol: 'FStock', title: '存放仓库', type: 'dict', dict: 'stock', itemRef: 'GaStock' },
  { metaKey: '存放仓位', dbCol: 'FStorageLoc', title: '存放仓位', type: 'dict', dict: 'storage_loc', itemRef: 'GaLocation' },
  { metaKey: '保养方案', dbCol: 'FMainSche', title: '保养方案', type: 'text' },
  { metaKey: '点检方案', dbCol: 'FCheckSche', title: '点检方案', type: 'text' },
  { metaKey: '保养岗位', dbCol: 'FMainRole', title: '保养岗位', type: 'dict', dict: 'position', itemRef: 'GaPosition' },
  { metaKey: '点检岗位', dbCol: 'FCheckRole', title: '点检岗位', type: 'dict', dict: 'position', itemRef: 'GaPosition' },
  { metaKey: '供应商', dbCol: 'FSupplier', title: '供应商', type: 'dict', dict: 'supplier', itemRef: 'GaSupplier' },
  { metaKey: '客户', dbCol: 'FCust', title: '客户', type: 'dict', dict: 'customer', itemRef: 'GaCustomer' },
  { metaKey: '接收日期', dbCol: 'FReceiverDate', title: '接收日期', type: 'date' },
  { metaKey: '启用日期', dbCol: 'FEnableDate', title: '启用日期', type: 'date' },
  { metaKey: '报废日期', dbCol: 'FScrapDate', title: '报废日期', type: 'date' },
  { metaKey: '变更日期', dbCol: 'FGAChargeDate', title: '变更日期', type: 'date' },
  { metaKey: '金额', dbCol: 'FGACost', title: '检具金额', type: 'decimal' },
  { metaKey: '设计寿命', dbCol: 'FDesignLife', title: '设计寿命(次)', type: 'decimal' },
  { metaKey: '寿命报警线', dbCol: 'FLifeWarn', title: '寿命报警线(次)', type: 'decimal' },
  { metaKey: '累计使用次数', dbCol: 'used_count', title: '累计使用次数', type: 'decimal', readonly: true, showReadonly: true },
  { metaKey: '剩余寿命', dbCol: 'FRemainLifeQty', title: '剩余寿命(次)', type: 'decimal', readonly: true, showReadonly: true },
  { metaKey: '保养周期', dbCol: 'maint_interval_count', title: '保养周期(次)', type: 'decimal' },
  { metaKey: '上次保养次数', dbCol: 'last_maint_count', title: '上次保养(次)', type: 'decimal', readonly: true, showReadonly: true },
  { metaKey: '备注', dbCol: 'remark', title: '备注', type: 'memo' },
  { metaKey: '封面图', dbCol: '', title: '封面图', type: 'image', noList: true },
  { metaKey: '创建时间', dbCol: 'FCreateDate', title: '创建时间', type: 'datetime', readonly: true },
  { metaKey: '更新时间', dbCol: 'FModifyTime', title: '更新时间', type: 'datetime', readonly: true },
]

export const LIST_FIELDS = GAUGE_FIELDS.filter((f) => !f.hidden && !f.noList)
export const FORM_FIELDS = GAUGE_FIELDS.filter((f) => !f.hidden && (!f.readonly || f.showLock || f.showReadonly))
export const NUMERIC_METAKEYS = new Set(GAUGE_FIELDS.filter((f) => /^(int|decimal)$/i.test(f.type)).map((f) => f.metaKey))

const META2DB = new Map(GAUGE_FIELDS.map((f) => [f.metaKey, f.dbCol]))
const DB2META = new Map(GAUGE_FIELDS.map((f) => [f.dbCol, f.metaKey]))

export function toContractRow(row) {
  const out = {}
  for (const [dbCol, v] of Object.entries(row || {})) {
    const k = DB2META.get(dbCol)
    if (k) out[k] = v
  }
  if (row && row.FStatus !== undefined) {
    out['FStatus'] = String(row.FStatus)
    out['单据状态'] = ({ '1': '已审核', '6': '已关闭' })[String(row.FStatus)] || '创建'
  }
  if (row && row.FCreater !== undefined) out['FCreater'] = row.FCreater
  if (row && row.FApproverID !== undefined) out['FApproverID'] = row.FApproverID
  if (row && row.FApproverDate !== undefined) out['FApproverDate'] = row.FApproverDate
  return out
}

export function fromContractRow(contract) {
  const out = {}
  for (const [k, v] of Object.entries(contract || {})) {
    const dbCol = META2DB.get(k)
    if (dbCol) out[dbCol] = v === undefined ? null : v
  }
  if (Object.prototype.hasOwnProperty.call(contract || {}, 'FCreater')) out.FCreater = contract.FCreater
  return out
}

function dtypeOf(f) {
  switch (f.type) {
    case 'int': return { FDataType: 'Int', FInputType: '手工录入' }
    case 'decimal': return { FDataType: 'Decimal', FInputType: '手工录入' }
    case 'datetime': return { FDataType: 'DateTime', FInputType: '手工录入' }
    case 'date': return { FDataType: 'Date', FInputType: '手工录入' }
    case 'memo': return { FDataType: 'Varchar', FInputType: '手工录入' }
    case 'image': return { FDataType: 'Image', FInputType: '手工录入' }
    case 'dict':
    case 'enum': return { FDataType: 'Varchar', FInputType: '下拉查询选择' }
    default: return { FDataType: 'Varchar', FInputType: '手工录入' }
  }
}

export function buildFilterMeta(strFunc = '203201', dictOptions = {}, itemOptions = {}, curOrgName = '') {
  const infoRow = (f) => {
    const dt = dtypeOf(f)
    const row = {
      FField: f.metaKey,
      FFieldName: f.title || f.metaKey,
      FType: 'H',
      FTABNumber: 'H',
      FDataType: dt.FDataType,
      FInputType: dt.FInputType,
      FIsMust: f.required ? 1 : 0,
      FDefaultValue: f.showLock ? curOrgName : (f.metaKey === '状态' ? '在库' : (f.default || '')),
      FIsAlter: f.readonly ? 0 : 1,
      FIsAPAlter: 0,
      FDecPlaces: dt.FDataType === 'Decimal' ? 2 : (dt.FDataType === 'Int' ? 0 : -1),
      FLength: dt.FDataType === 'Varchar' ? 256 : 0,
    }
    const opts = (f.itemRef && Array.isArray(itemOptions[f.itemRef]))
      ? itemOptions[f.itemRef]
      : ((f.dict && Array.isArray(dictOptions[f.dict])) ? dictOptions[f.dict] : (Array.isArray(f.enum) ? f.enum : null))
    if (opts && opts.length) row._options = opts.map((v) => ({ value: String(v), label: String(v) }))
    // itemRef 字段源表 0 行时不再降级「手工录入」：保持「下拉查询选择」语义，由前端空态下拉兜底
    //   （只能从列表选、不能自由乱填，杜绝脏数据）。此前降级会让供应商/客户等空基础资料字段变成自由文本框
    //   （2026-12-09 走查 #2：基础资料关联缺失；同 pages.js infoRow 口径）。
    return row
  }
  const filterRow = (f) => {
    const dt = dtypeOf(f)
    return { 列名: f.title || f.metaKey, 数据类型: dt.FDataType, 类型: 'H', 数据字段: f.metaKey, FTABNumber: 'H' }
  }
  const byMeta = (k) => GAUGE_FIELDS.find((f) => f.metaKey === k)
  return {
    ok: true,
    strFunc,
    doc: {
      FName: '检具档案',
      FTableName: 'T_GA_Gauge',
      FIsBody: false,
      FBodyName: '',
      FIsBillStatus: true,
      FIsCloseStatus: false,
      FIsPrint: false,
      FIsBRPrint: false,
      FBRFuncNumber: '',
      FBRFilterStr: '',
      FBRFilterCol: '',
      FDefDatediffType: 'M',
      FDefDatediff: 0,
    },
    columnCount: FORM_FIELDS.length,
    info: FORM_FIELDS.map(infoRow),
    tabs: [
      { FTABNumber: 'H', FType: 'H', FTABName: '基本信息', FTableName: 'T_GA_Gauge', FIsMust: 0, FIsAlter: 1, FIndex: 1, FBodyIsDel: false, FBodyIsSave: true, FBodyIsVisable: true },
    ],
    filters: ['检具编号', '检具名称', '类型', '状态', '存放库位', '创建时间'].map((k) => filterRow(byMeta(k))),
    actions: [],
    convertRules: convertRulesFor(strFunc),
    printTemplates: [],
    tpList: [],
    message: '',
  }
}

export function buildBillInit(strFunc = '203201', dictOptions = {}, itemOptions = {}, curOrgName = '') {
  const meta = buildFilterMeta(strFunc, dictOptions, itemOptions, curOrgName)
  return {
    Info: meta.info,
    List: [meta.doc],
    Tab: meta.tabs,
    Action: [],
    BTF_ConvertRule: [],
    bodyheader: {},
    srcbtn: [],
    pageset: {},
    template: {},
  }
}

export function buildDataHead() {
  return LIST_FIELDS.map((f) => {
    const dt = dtypeOf(f)
    return {
      name: f.metaKey,
      title: f.title || f.metaKey,
      fix: '',
      type: 'normal',
      contentTip: true,
      must: f.required === true,
      edit: false,
      hide: false,
      valueType: dt.FDataType === 'Int' ? 'System.Int32' : dt.FDataType === 'Decimal' ? 'System.Decimal' : 'System.String',
      fitWidth: false,
    }
  })
}

export function withDerived(contractRow) {
  const life = Number(contractRow['设计寿命']) || 0
  const used = Number(contractRow['累计使用次数']) || 0
  const interval = Number(contractRow['保养周期']) || 0
  const last = Number(contractRow['上次保养次数']) || 0
  const remainLife = life > 0 ? Math.max(0, Math.round((life - used) * 100) / 100) : 0
  const lifePct = life > 0 ? Math.max(0, Math.min(100, Math.round(((life - used) / life) * 100))) : null
  const sinceMaint = Math.max(0, Math.round((used - last) * 100) / 100)
  const remainMaint = interval > 0 ? Math.max(0, Math.round((interval - sinceMaint) * 100) / 100) : null
  return {
    ...contractRow,
    剩余寿命: remainLife,
    剩余寿命百分比: lifePct,
    距下次保养次数: remainMaint,
  }
}

export function filterColOf(name) {
  const base = String(name || '').replace(/^H_H_/, '').replace(/_(From|To)$/i, '')
  return META2DB.get(base) || ''
}
