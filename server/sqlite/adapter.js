// server/sqlite/adapter.js —— PersonalGaugeAdapter（个人版检具核心 SQLite 数据层）
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, seedDefaults, getUserVersion } from './db.js'
import { toContractRow, fromContractRow, withDerived, filterColOf } from './personal.schema.js'
import {
  PAGE_DEFS, pageContractToRow, pageRowToContract, pageColsInsert,
  pageFilterColOf, pageBillNo, pageBodyContractToRow, pageBodyRowToContract,
  auditableColOf, BILL_DOWNSTREAM_REFS, BILL_TABLE_NAMES,
} from './personal.pages.js'
import { ITEM_DEFS, getItemList, itemOperate } from './personal.item.js'

const GAUGE_COLS_INSERT = [
  'FGANumber', 'FName', 'FBriefName', 'FModel', 'FType', 'FSmallType', 'FGAStatus', 'FGAPlace', 'FGAGroup',
  'FDept', 'FProdLine', 'FStock', 'FStorageLoc', 'FMainSche', 'FCheckSche', 'FMainRole', 'FCheckRole',
  'FSupplier', 'FCust', 'FReceiverDate', 'FEnableDate', 'FScrapDate', 'FGAChargeDate',
  'FGACost', 'FDesignLife', 'used_count', 'FLifeWarn',
  'maint_interval_count', 'last_maint_count', 'remark', 'FORGID', 'FCreater',
]

export function mimeOf(buf) {
  if (!buf || buf.length < 12) return ''
  const h = buf.subarray(0, 12)
  if (h[0] === 0x89 && h[1] === 0x50 && h[2] === 0x4e && h[3] === 0x47) return 'image/png'
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return 'image/jpeg'
  if (h[0] === 0x47 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x38) return 'image/gif'
  if (h[0] === 0x42 && h[1] === 0x4d) return 'image/bmp'
  if (String.fromCharCode(h[0], h[1], h[2], h[3]) === 'RIFF' && String.fromCharCode(h[8], h[9], h[10], h[11]) === 'WEBP') return 'image/webp'
  return ''
}

export class PersonalGaugeAdapter {
  constructor({ dataDir, seed = {} } = {}) {
    const handle = openDatabase(dataDir)
    this.db = handle.db
    this.dataDir = handle.dataDir
    this.dbPath = handle.dbPath
    this._orgName = ''
    seedDefaults(this.db, { dicts: seed.dicts !== false, sampleGauges: seed.sampleGauges === true })
  }

  setSessionOrg(name) { this._orgName = String(name || '').trim() }

  listActiveOrgs() {
    return this.db.prepare("select FID, FNumber, FName from T_GA_Item where FItemType = 'GaOrg' and deleted_at is null and FStatus = 0 order by FID").all()
  }

  orgRows() {
    return this.listActiveOrgs().map((o) => ({ id: String(o.FID), name: String(o.FName) }))
  }

  curOrgName() {
    if (this._orgName) return this._orgName
    const saved = this.getSetting('org.current', '')
    const active = this.listActiveOrgs()
    if (saved && active.some((o) => o.FName === saved)) return saved
    return active[0] ? String(active[0].FName) : ''
  }

  curOrg() {
    const orgs = this.orgRows()
    const name = this.curOrgName()
    return orgs.find((o) => o.name === name) || orgs[0] || null
  }

  orgPayload() {
    const c = this.curOrg()
    return c ? { id: c.id, name: c.name, orgs: this.orgRows() } : null
  }

  orgGate() {
    const name = this.curOrgName()
    if (!name) throw new Error('请先在「基础资料 → 组织」新增并启用至少一个组织后再建单')
    return name
  }

  getSetting(key, dflt = '') {
    const r = this.db.prepare('select value from app_setting where key = ?').get(String(key))
    return r ? String(r.value ?? '') : dflt
  }

  setSetting(key, val) {
    this.db.prepare('insert into app_setting(key, value) values (?, ?) on conflict(key) do update set value = excluded.value').run(String(key), String(val ?? ''))
  }

  schemaVersion() { return getUserVersion(this.db) }

  getDictOptions() {
    const rows = this.db.prepare('select category, value from dict_option order by category, sort_order, value').all()
    const out = {}
    for (const r of rows) {
      if (!out[r.category]) out[r.category] = []
      out[r.category].push(r.value)
    }
    return out
  }

  // ---------- 检具档案（203201） ----------
  listGauges({ keyword = '', page = 1, pageSize = 20, FilterList = [], filterForm = {} } = {}) {
    const where = ['deleted_at IS NULL']
    const params = []
    const org = this.curOrgName()
    if (org) { where.push("(FORGID = '' OR FORGID IS NULL OR FORGID = ?)"); params.push(org) }
    const kw = String(keyword || '').trim()
    if (kw) {
      where.push('(FGANumber LIKE ? OR FName LIKE ? OR FModel LIKE ? OR FGAPlace LIKE ? OR remark LIKE ?)')
      for (let i = 0; i < 5; i++) params.push(`%${kw}%`)
    }
    for (const f of Array.isArray(FilterList) ? FilterList : []) {
      const col = filterColOf(f.name)
      const val = String(f.value ?? '').trim()
      if (!val) continue
      if (!col) { where.push('1 = 0'); continue }
      if (/_From$/i.test(String(f.name))) { where.push(`${col} >= ?`); params.push(val) }
      else if (/_To$/i.test(String(f.name))) { where.push(`${col} <= ?`); params.push(val.length === 10 ? `${val} 23:59:59` : val) }
      else { where.push(`${col} LIKE ?`); params.push(`%${val}%`) }
    }
    for (const [k, v0] of Object.entries(filterForm || {})) {
      const val = String(v0 ?? '').trim()
      if (!val) continue
      const col = filterColOf(k)
      if (!col) continue
      if (/_From$/i.test(k)) { where.push(`${col} >= ?`); params.push(val) }
      else if (/_To$/i.test(k)) { where.push(`${col} <= ?`); params.push(val.length === 10 ? `${val} 23:59:59` : val) }
      else { where.push(`${col} LIKE ?`); params.push(`%${val}%`) }
    }
    const w = where.join(' AND ')
    const total = Number(this.db.prepare(`select count(*) c from T_GA_Gauge where ${w}`).get(...params).c)
    const lim = Math.max(1, Math.min(100000, Number(pageSize) || 20))
    const off = (Math.max(1, Number(page) || 1) - 1) * lim
    const rows = this.db.prepare(`select * from T_GA_Gauge where ${w} order by FInterID desc limit ? offset ?`).all(...params, lim, off)
    return { head: rows.map((r) => withDerived(toContractRow(r))), totalCount: total }
  }

  getGauge(id) {
    const r = this.db.prepare('select * from T_GA_Gauge where FInterID = ? and deleted_at is null').get(Number(id))
    return r ? withDerived(toContractRow(r)) : null
  }

  saveGauge(contract) {
    const row = fromContractRow(contract)
    const id = Number(row.FInterID) || 0
    this.orgGate()
    row.FORGID = this.curOrgName()
    if (!id) {
      if (!String(row.FGANumber || '').trim()) throw new Error('检具编号不能为空')
      if (!String(row.FName || '').trim()) throw new Error('检具名称不能为空')
    }
    if (id) {
      const cur = this.db.prepare('select * from T_GA_Gauge where FInterID = ? and deleted_at is null').get(id)
      if (!cur) throw new Error(`检具 ${id} 不存在或已删除`)
      if (String(cur.FStatus) === '1') throw new Error(`${this.billLabel('203201', cur)}已审核，不能修改，请先反审核`)
      const cols = GAUGE_COLS_INSERT.filter((c) => c !== 'used_count' && c !== 'last_maint_count' && row[c] !== undefined && row[c] !== null)
      try {
        if (cols.length) {
          const sets = cols.map((c) => `${c} = ?`).join(', ')
          this.db.prepare(`update T_GA_Gauge set ${sets}, FModifyTime = datetime('now','localtime') where FInterID = ? and deleted_at is null`)
            .run(...cols.map((c) => row[c]), id)
        }
      } catch (e) {
        if (/UNIQUE/i.test(String(e.message))) throw new Error(`检具编号「${row.FGANumber}」已存在`)
        throw e
      }
      return { ok: true, id, mode: 'update' }
    }
    const cols = GAUGE_COLS_INSERT.filter((c) => row[c] !== undefined && row[c] !== null)
    let r
    try {
      r = this.db.prepare(`insert into T_GA_Gauge(${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => row[c]))
    } catch (e) {
      if (/UNIQUE/i.test(String(e.message))) throw new Error(`检具编号「${row.FGANumber}」已存在`)
      throw e
    }
    return { ok: true, id: Number(r.lastInsertRowid), mode: 'add' }
  }

  deleteGauge(id) {
    const why = this.deleteBlockReason('203201', id)
    if (why.kind !== 'ok') throw new Error(why.msg)
    const r = this.db.prepare("update T_GA_Gauge set deleted_at = datetime('now','localtime'), FModifyTime = datetime('now','localtime') where FInterID = ? and deleted_at is null").run(Number(id))
    if (r.changes === 0) throw new Error(`检具 ${id} 不存在或已删除`)
    return { ok: true, id: Number(id) }
  }

  // ---------- 审核 / 反审核 & 业务反写 ----------
  getBillStatus(strFunc, id) {
    const sf = String(strFunc)
    const col = auditableColOf(sf)
    if (!col) return ''
    const table = sf === '203201' ? 'T_GA_Gauge' : (PAGE_DEFS[sf] && PAGE_DEFS[sf].table)
    if (!table) return ''
    const row = this.db.prepare(`select ${col} st from ${table} where FInterID = ? and deleted_at is null`).get(Number(id))
    return row ? String(row.st ?? '0') : ''
  }

  setBillStatus(strFunc, id, targetStatus, auditor = '') {
    const why = this.statusBlockReason(strFunc, id, targetStatus)
    if (why.kind !== 'ok') throw new Error(why.msg)
    const next = targetStatus === '5' ? '1' : '0'
    this.updateBillStatusCol(strFunc, id, next, auditor)
    return { ok: true, id: Number(id), status: next }
  }

  updateBillStatusCol(strFunc, id, value, auditor = '') {
    const sf = String(strFunc)
    const col = auditableColOf(sf)
    const table = sf === '203201' ? 'T_GA_Gauge' : PAGE_DEFS[sf].table
    const auditing = String(value) === '1'
    const auditSet = auditing ? `, FApproverID = ?, FApproverDate = datetime('now','localtime')` : `, FApproverID = '', FApproverDate = ''`
    const sql = `update ${table} set ${col} = ?${auditSet}, FModifyTime = datetime('now','localtime') where FInterID = ? and deleted_at is null`
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const before = this.db.prepare(`select * from ${table} where FInterID = ? and deleted_at is null`).get(Number(id))
      if (!before) throw new Error('所选单据已不存在或已被删除，请刷新列表后重试')
      if (auditing) this.db.prepare(sql).run(Number(value), String(auditor || ''), Number(id))
      else this.db.prepare(sql).run(Number(value), Number(id))
      this.applyBillAuditWriteBack(sf, before, auditing)
      this.db.exec('COMMIT')
    } catch (e) {
      try { this.db.exec('ROLLBACK') } catch { /* ignore */ }
      throw e
    }
  }

  applyBillAuditWriteBack(strFunc, row, auditing) {
    if (!row) return
    const today = new Date().toISOString().slice(0, 10)
    const findGa = (code) => {
      const c = String(code || '').trim()
      return c ? this.db.prepare('select FInterID, FGAStatus, used_count, FGAPlace from T_GA_Gauge where FGANumber = ? and deleted_at is null').get(c) : null
    }

    // 203249 检具使用汇报单：审核累加使用次数，反审核精确回退
    if (strFunc === '203249') {
      const g = findGa(row.FGANumber)
      const delta = Number(row.FRptUseCount) || 0
      const tag = `检具使用汇报单:${String(row.FBillNo || row.FInterID)}`
      if (!g || delta <= 0) return
      if (auditing) {
        this.db.prepare('insert into usage_log(gauge_id, log_date, delta_count, shift, remark) values (?,?,?,?,?)')
          .run(Number(g.FInterID), today, delta, String(row.FShift || ''), tag)
        this.db.prepare("update T_GA_Gauge set used_count = round(used_count + ?, 2), FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(delta, Number(g.FInterID))
      } else {
        this.db.prepare('delete from usage_log where gauge_id = ? and remark = ?').run(Number(g.FInterID), tag)
        this.db.prepare("update T_GA_Gauge set used_count = max(0, round(used_count - ?, 2)), FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(delta, Number(g.FInterID))
      }
      return
    }

    // 203242 检具领用记录单：审核 -> 生产；反审核 -> 恢复领用前状态
    if (strFunc === '203242') {
      const g = findGa(row.FGANumber)
      if (!g) return
      if (auditing) {
        if (!row.FBeforeStatus) {
          this.db.prepare('update T_GA_Borrow set FBeforeStatus = ? where FInterID = ?').run(String(g.FGAStatus || '在库'), Number(row.FInterID))
        }
        if (g.FGAStatus !== '报废') {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '生产', FGAChargeDate = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
            .run(String(row.FBorrowDate || '').trim() || today, Number(g.FInterID))
        }
      } else if (g.FGAStatus === '生产') {
        this.db.prepare("update T_GA_Gauge set FGAStatus = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(String(row.FBeforeStatus || '在库'), Number(g.FInterID))
      }
      return
    }

    // 203243 检具归还记录单：审核 -> 在库(+更新归还库位)；反审核 -> 退回生产
    if (strFunc === '203243') {
      const g = findGa(row.FGANumber)
      if (!g) return
      if (auditing) {
        if (g.FGAStatus !== '报废') {
          const nextSt = row.FResult === '异常需修' ? '维修' : '在库'
          this.db.prepare("update T_GA_Gauge set FGAStatus = ?, FGAPlace = coalesce(nullif(?, ''), FGAPlace), FGAChargeDate = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
            .run(nextSt, String(row.FReturnPlace || ''), String(row.FReturnDate || '').trim() || today, Number(g.FInterID))
        }
      } else if (g.FGAStatus === '在库' || g.FGAStatus === '维修') {
        const backSt = String(row.FSourceBillNo || '').trim() ? '生产' : '在库'
        this.db.prepare("update T_GA_Gauge set FGAStatus = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(backSt, Number(g.FInterID))
      }
      return
    }

    // 203246 检具报废单：审核 -> 报废 + 写报废日期；反审核 -> 在库 + 清报废日期
    if (strFunc === '203246') {
      const g = findGa(row.FGANumber)
      if (!g) return
      if (auditing) {
        this.db.prepare("update T_GA_Gauge set FGAStatus = '报废', FScrapDate = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(String(row.FApplyTime || '').trim() || today, Number(g.FInterID))
      } else if (g.FGAStatus === '报废') {
        this.db.prepare("update T_GA_Gauge set FGAStatus = '在库', FScrapDate = '', FModifyTime = datetime('now','localtime') where FInterID = ?")
          .run(Number(g.FInterID))
      }
      return
    }

    // 203224 保养任务单：审核 -> 保养；反审核 -> 在库
    if (strFunc === '203224') {
      const g = findGa(row.FGANumber)
      if (!g) return
      if (auditing) {
        if (g.FGAStatus !== '报废') {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '保养', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
        }
      } else if (g.FGAStatus === '保养') {
        this.db.prepare("update T_GA_Gauge set FGAStatus = '在库', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
      }
      return
    }

    // 203216 点检记录 & 203226 保养记录
    if (strFunc === '203216' || strFunc === '203226') {
      const g = findGa(row.FGANumber)
      const isMaint = strFunc === '203226'
      const logType = isMaint ? '保养' : '点检'
      const tag = `${logType}记录:${String(row.FBillNo || row.FInterID)}`
      const mtrlTbl = isMaint ? 'T_GA_MainRecordEntry_A' : 'T_GA_CheckRecordEntry_A'
      const mtrls = this.db.prepare(`select FMtrlNumber, FMtrlUseQty from ${mtrlTbl} where FInterID = ? and FMtrlNumber <> ''`).all(Number(row.FInterID))
      if (auditing) {
        if (g) {
          const dt = String((isMaint ? (row.FMainEndTime || row.FMainStartTime) : (row.FChkEndTime || row.FChkStartTime)) || '').trim() || today
          const op = String(row.FOperatEmp || '').trim()
          const cnt = Number(g.used_count) || 0
          this.db.prepare('insert into maintenance_log(gauge_id, log_type, log_date, items_json, result, cost, count_at_log, operator, remark, image_ids_json) values (?,?,?,?,?,?,?,?,?,?)')
            .run(Number(g.FInterID), logType, dt, '[]', isMaint ? '已保养' : '已点检', Number(row.FCost) || 0, cnt, op, tag, '[]')
          if (isMaint) {
            const nextSt = g.FGAStatus === '保养' ? '在库' : g.FGAStatus
            this.db.prepare("update T_GA_Gauge set last_maint_count = ?, FGAStatus = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
              .run(cnt, nextSt, Number(g.FInterID))
          }
        }
        for (const item of mtrls) {
          const q = Number(item.FMtrlUseQty) || 0
          if (q > 0) this.db.prepare("update T_GA_Spare set qty = max(0, round(qty - ?, 4)), FModifyTime = datetime('now','localtime') where FSpareNumber = ? and deleted_at is null").run(q, String(item.FMtrlNumber))
        }
      } else {
        if (g) {
          this.db.prepare('delete from maintenance_log where gauge_id = ? and remark = ?').run(Number(g.FInterID), tag)
          if (isMaint) {
            const prev = this.db.prepare("select count_at_log from maintenance_log where gauge_id = ? and log_type = '保养' order by id desc limit 1").get(Number(g.FInterID))
            const backSt = (String(row.FSourceBillNo || '').trim() && g.FGAStatus === '在库') ? '保养' : g.FGAStatus
            this.db.prepare("update T_GA_Gauge set last_maint_count = ?, FGAStatus = ?, FModifyTime = datetime('now','localtime') where FInterID = ?")
              .run(prev ? Number(prev.count_at_log) || 0 : 0, backSt, Number(g.FInterID))
          }
        }
        for (const item of mtrls) {
          const q = Number(item.FMtrlUseQty) || 0
          if (q > 0) this.db.prepare("update T_GA_Spare set qty = round(qty + ?, 4), FModifyTime = datetime('now','localtime') where FSpareNumber = ? and deleted_at is null").run(q, String(item.FMtrlNumber))
        }
      }
      return
    }

    // 203231 维修任务单：审核 -> 报修单维修中 + 检具维修；反审核双退回
    if (strFunc === '203231') {
      const g = findGa(row.FGANumber)
      const rb = String(row.FRepairBillNo || '').trim()
      if (auditing) {
        if (rb) {
          this.db.prepare("update T_GA_Repair set FStatus = '维修中', FHandler = coalesce(nullif(FHandler,''), ?), FModifyTime = datetime('now','localtime') where FBillNo = ? and deleted_at is null and FStatus = '待处理'")
            .run(String(row.FReceiverEmp || ''), rb)
        }
        if (g && g.FGAStatus !== '报废') {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '维修', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
        }
      } else {
        if (rb) {
          this.db.prepare("update T_GA_Repair set FStatus = '待处理', FModifyTime = datetime('now','localtime') where FBillNo = ? and deleted_at is null and FStatus = '维修中'").run(rb)
        }
        if (g && g.FGAStatus === '维修') {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '在库', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
        }
      }
      return
    }

    // 203233 维修记录：审核 -> 检具在库 + 报修单已修复 + 部件库存扣减；反审核精确回退
    if (strFunc === '203233') {
      const g = findGa(row.FGANumber)
      const srcTaskNo = String(row.FSourceBillNo || '').trim()
      const taskRow = srcTaskNo ? this.db.prepare('select FRepairBillNo from T_GA_ServerTask where FBillNo = ? and deleted_at is null').get(srcTaskNo) : null
      const rb = taskRow ? String(taskRow.FRepairBillNo || '').trim() : ''
      const parts = this.db.prepare("select FPartNumber, FQty from T_GA_ServerEntry where FInterID = ? and FPartNumber <> ''").all(Number(row.FInterID))
      if (auditing) {
        if (rb) {
          this.db.prepare("update T_GA_Repair set FStatus = '已修复', FModifyTime = datetime('now','localtime') where FBillNo = ? and deleted_at is null").run(rb)
        }
        if (g && g.FGAStatus === '维修') {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '在库', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
        }
        for (const p of parts) {
          const q = Number(p.FQty) || 0
          if (q > 0) this.db.prepare("update T_GA_Part set qty = max(0, round(qty - ?, 4)), FModifyTime = datetime('now','localtime') where FPartNumber = ? and deleted_at is null").run(q, String(p.FPartNumber))
        }
      } else {
        if (rb) {
          this.db.prepare("update T_GA_Repair set FStatus = '维修中', FModifyTime = datetime('now','localtime') where FBillNo = ? and deleted_at is null and FStatus = '已修复'").run(rb)
        }
        if (g && g.FGAStatus === '在库' && srcTaskNo) {
          this.db.prepare("update T_GA_Gauge set FGAStatus = '维修', FModifyTime = datetime('now','localtime') where FInterID = ?").run(Number(g.FInterID))
        }
        for (const p of parts) {
          const q = Number(p.FQty) || 0
          if (q > 0) this.db.prepare("update T_GA_Part set qty = round(qty + ?, 4), FModifyTime = datetime('now','localtime') where FPartNumber = ? and deleted_at is null").run(q, String(p.FPartNumber))
        }
      }
    }
  }

  billLabel(strFunc, row) {
    const sf = String(strFunc)
    if (sf === '203201') return `检具档案「${row.FGANumber || row.FInterID}」`
    const def = PAGE_DEFS[sf]
    const no = row.FBillNo || (def && def.codeCol && row[def.codeCol]) || row.FInterID
    return `${(def && def.name) || sf}「${no}」`
  }

  downstreamRefMsg(strFunc, row) {
    const sf = String(strFunc)
    const refs = BILL_DOWNSTREAM_REFS[sf] || []
    if (!refs.length) return ''
    const def = PAGE_DEFS[sf]
    const code = sf === '203201' ? String(row.FGANumber || '') : String((def && def.codeCol && row[def.codeCol]) || '')
    const billno = String(row.FBillNo || '')
    const hits = []
    for (const ref of refs) {
      const val = ref.match === 'billno' ? billno : code
      if (!val) continue
      const sql = ref.entry
        ? `select count(*) c from ${ref.table} e join ${ref.head} h on h.FInterID = e.FInterID where e.${ref.col} = ? and h.deleted_at is null`
        : `select count(*) c from ${ref.table} where ${ref.col} = ? and deleted_at is null`
      const n = Number(this.db.prepare(sql).get(val).c)
      if (n > 0) hits.push(`${BILL_TABLE_NAMES[ref.head || ref.table] || ref.table}(${n}条)`)
    }
    return hits.length ? `${this.billLabel(sf, row)}已被下游引用（${hits.join('、')}），请先处理下游单据` : ''
  }

  deleteBlockReason(strFunc, id) {
    const sf = String(strFunc)
    const table = sf === '203201' ? 'T_GA_Gauge' : (PAGE_DEFS[sf] && PAGE_DEFS[sf].table)
    if (!table) return { kind: 'missing', msg: `未知页面 ${sf}` }
    const row = this.db.prepare(`select * from ${table} where FInterID = ? and deleted_at is null`).get(Number(id))
    if (!row) return { kind: 'missing', msg: '单据不存在或已删除' }
    const audCol = auditableColOf(sf)
    if (audCol && String(row[audCol]) === '1') {
      return { kind: 'audited', label: this.billLabel(sf, row), msg: `${this.billLabel(sf, row)}已审核，不能删除，请先反审核` }
    }
    const refMsg = this.downstreamRefMsg(sf, row)
    if (refMsg) return { kind: 'downstream', msg: refMsg }
    return { kind: 'ok' }
  }

  statusBlockReason(strFunc, id, targetStatus) {
    const sf = String(strFunc)
    const audCol = auditableColOf(sf)
    if (!audCol) return { kind: 'unsupported', msg: '该页面不支持审核/反审核' }
    const table = sf === '203201' ? 'T_GA_Gauge' : PAGE_DEFS[sf].table
    const row = this.db.prepare(`select * from ${table} where FInterID = ? and deleted_at is null`).get(Number(id))
    if (!row) return { kind: 'missing', msg: '单据不存在或已删除' }
    const cur = String(row[audCol])
    if (targetStatus === '5' && cur === '1') return { kind: 'repeat', label: this.billLabel(sf, row), msg: `${this.billLabel(sf, row)}已审核，无需重复操作` }
    if (targetStatus === '1' && cur !== '1') return { kind: 'notaudited', label: this.billLabel(sf, row), msg: `${this.billLabel(sf, row)}未审核，不能反审核` }
    if (targetStatus === '1') {
      const refMsg = this.downstreamRefMsg(sf, row)
      if (refMsg) return { kind: 'downstream', msg: refMsg }
    }
    return { kind: 'ok' }
  }

  // ---------- 通用子页 CRUD ----------
  gaNumbers() {
    const org = this.curOrgName()
    const w = org ? "and (FORGID = '' OR FORGID IS NULL OR FORGID = ?)" : ''
    const rows = this.db.prepare(`select FGANumber from T_GA_Gauge where deleted_at is null and FGAStatus <> '报废' ${w} order by FGANumber`).all(...(org ? [org] : []))
    return rows.map((r) => String(r.FGANumber))
  }

  pageDropdownCtx() {
    const itemOptions = {}
    for (const k of Object.keys(ITEM_DEFS)) {
      itemOptions[k] = getItemList(this.db, k, null, this.curOrgName()).data.filter((r) => r['状态'] === '启用').map((r) => r['名称'])
    }
    const refValues = {}
    const refRows = {}
    for (const def of Object.values(PAGE_DEFS)) {
      const allFields = [...def.fields, ...(def.bodies || []).flatMap((b) => b.fields)]
      for (const f of allFields) {
        if (!f.refOf || f.refOf in refValues) continue
        const t = PAGE_DEFS[f.refOf]
        if (!t || !t.codeCol) continue
        const rows = this.db.prepare(`select * from ${t.table} where deleted_at is null order by ${t.codeCol}`).all()
        refValues[f.refOf] = rows.map((r) => String(r[t.codeCol]))
        refRows[f.refOf] = rows
      }
    }
    const org = this.curOrgName()
    const w = org ? "and (FORGID = '' OR FORGID IS NULL OR FORGID = ?)" : ''
    const gaRows = this.db.prepare(`select * from T_GA_Gauge where deleted_at is null and FGAStatus <> '报废' ${w}`).all(...(org ? [org] : []))
    return { itemOptions, refValues, refRows, gaRows }
  }

  listPage(strFunc, { keyword = '', page = 1, pageSize = 20, FilterList = [], filterForm = {} } = {}) {
    const def = PAGE_DEFS[String(strFunc)]
    if (!def) throw new Error(`未知子页 strFunc：${strFunc}`)
    const where = ['deleted_at IS NULL']
    const params = []
    const org = this.curOrgName()
    if (org) { where.push("(FORGID = '' OR FORGID IS NULL OR FORGID = ?)"); params.push(org) }
    const kw = String(keyword || '').trim()
    if (kw) {
      const searchCols = def.fields.filter((f) => f.type === 'text' && f.dbCol).slice(0, 4).map((f) => `${f.dbCol} LIKE ?`)
      if (searchCols.length) { where.push(`(${searchCols.join(' OR ')})`); searchCols.forEach(() => params.push(`%${kw}%`)) }
    }
    for (const f of Array.isArray(FilterList) ? FilterList : []) {
      const col = pageFilterColOf(strFunc, f.name)
      const val = String(f.value ?? '').trim()
      if (!val) continue
      if (!col) { where.push('1 = 0'); continue }
      where.push(`${col} LIKE ?`); params.push(`%${val}%`)
    }
    for (const [k, v0] of Object.entries(filterForm || {})) {
      const val = String(v0 ?? '').trim()
      if (!val) continue
      const col = pageFilterColOf(strFunc, k)
      if (!col) continue
      where.push(`${col} LIKE ?`); params.push(`%${val}%`)
    }
    const w = where.join(' AND ')
    const total = Number(this.db.prepare(`select count(*) c from ${def.table} where ${w}`).get(...params).c)
    const lim = Math.max(1, Math.min(100000, Number(pageSize) || 20))
    const off = (Math.max(1, Number(page) || 1) - 1) * lim
    const rows = this.db.prepare(`select * from ${def.table} where ${w} order by FInterID desc limit ? offset ?`).all(...params, lim, off)
    return { head: rows.map((r) => pageRowToContract(strFunc, r)), totalCount: total }
  }

  getPage(strFunc, id) {
    const def = PAGE_DEFS[String(strFunc)]
    if (!def) return null
    const r = this.db.prepare(`select * from ${def.table} where FInterID = ? and deleted_at is null`).get(Number(id))
    return r ? pageRowToContract(strFunc, r) : null
  }

  getPageBodies(strFunc, id) {
    const def = PAGE_DEFS[String(strFunc)]
    const out = {}
    if (!def || !def.bodies) return out
    for (const b of def.bodies) {
      const rows = this.db.prepare(`select * from ${b.table} where FInterID = ? order by FEntryID`).all(Number(id))
      out[b.tab] = rows.map((r) => pageBodyRowToContract(strFunc, b.tab, r))
    }
    return out
  }

  savePage(strFunc, contract, bodiesMap = null) {
    const sf = String(strFunc)
    const def = PAGE_DEFS[sf]
    if (!def) throw new Error(`未知子页 strFunc：${sf}`)
    this.orgGate()
    const row = pageContractToRow(sf, contract)
    const id = Number(row.FInterID) || 0
    row.FORGID = this.curOrgName()

    for (const f of def.fields) {
      if (f.required && !f.readonly && !String(row[f.dbCol] ?? '').trim()) {
        throw new Error(`${f.title || f.metaKey}不能为空`)
      }
    }
    if (sf === '203249') {
      const cnt = Number(row.FRptUseCount)
      if (!Number.isFinite(cnt) || cnt <= 0) throw new Error('汇报使用次数必须大于 0')
    }

    const allowedCols = pageColsInsert(sf)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      let savedId = id
      let mode = 'update'
      if (id) {
        const cur = this.db.prepare(`select * from ${def.table} where FInterID = ? and deleted_at is null`).get(id)
        if (!cur) throw new Error(`${def.name} ${id} 不存在或已删除`)
        const audCol = auditableColOf(sf)
        if (audCol && String(cur[audCol]) === '1') throw new Error(`${this.billLabel(sf, cur)}已审核，不能修改，请先反审核`)
        const cols = allowedCols.filter((c) => c !== 'FBillNo' && row[c] !== undefined && row[c] !== null)
        if (cols.length) {
          this.db.prepare(`update ${def.table} set ${cols.map((c) => `${c} = ?`).join(', ')}, FModifyTime = datetime('now','localtime') where FInterID = ?`)
            .run(...cols.map((c) => row[c]), id)
        }
      } else {
        mode = 'add'
        if (def.billNoPrefix && !String(row.FBillNo || '').trim()) {
          const seq = Number(this.db.prepare(`select count(*) c from ${def.table}`).get().c) + 1
          row.FBillNo = pageBillNo(sf, seq)
        }
        const cols = [...allowedCols, ...(row.FCreater ? ['FCreater'] : [])].filter((c) => row[c] !== undefined && row[c] !== null)
        const r = this.db.prepare(`insert into ${def.table}(${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]))
        savedId = Number(r.lastInsertRowid)
      }

      if (bodiesMap && def.bodies) {
        for (const b of def.bodies) {
          if (!Array.isArray(bodiesMap[b.tab])) continue
          this.db.prepare(`delete from ${b.table} where FInterID = ?`).run(savedId)
          for (const rawRow of bodiesMap[b.tab]) {
            const brow = pageBodyContractToRow(sf, b.tab, rawRow)
            if (sf === '203251' && b.tab === 'B1') {
              const bk = Number(brow.FBookQty ?? 1) || 0
              const ac = Number(brow.FActualQty ?? 1) || 0
              brow.FDiffQty = Math.round((ac - bk) * 100) / 100
            }
            const bcols = b.fields.map((x) => x.dbCol).filter((c) => brow[c] !== undefined && brow[c] !== null)
            this.db.prepare(`insert into ${b.table}(FInterID${bcols.length ? ', ' + bcols.join(', ') : ''}) values (?${bcols.map(() => ', ?').join('')})`)
              .run(savedId, ...bcols.map((c) => brow[c]))
          }
        }
      }
      this.db.exec('COMMIT')
      return { ok: true, id: savedId, mode }
    } catch (e) {
      try { this.db.exec('ROLLBACK') } catch { /* ignore */ }
      if (/UNIQUE/i.test(String(e.message))) throw new Error(`编号已存在，请勿重复录入`)
      throw e
    }
  }

  deletePage(strFunc, id) {
    const why = this.deleteBlockReason(strFunc, id)
    if (why.kind !== 'ok') throw new Error(why.msg)
    const def = PAGE_DEFS[String(strFunc)]
    const r = this.db.prepare(`update ${def.table} set deleted_at = datetime('now','localtime'), FModifyTime = datetime('now','localtime') where FInterID = ? and deleted_at is null`).run(Number(id))
    if (r.changes === 0) throw new Error('单据不存在或已删除')
    return { ok: true, id: Number(id) }
  }

  // ---------- 基础资料 ----------
  listItem(strFunc, filterForm = null) { return getItemList(this.db, strFunc, filterForm, this.curOrgName()) }
  itemOperate(body) { return itemOperate(this.db, body, this.curOrgName()) }

  // ---------- 封面图 ----------
  saveImage(gaugeId, { FImage, FThumbImage = '', isCover = true } = {}) {
    const buf = Buffer.from(String(FImage || ''), 'base64')
    const mime = mimeOf(buf)
    if (!mime) throw new Error('不支持的图片格式')
    const ext = mime.split('/')[1].replace('jpeg', 'jpg')
    const imgDir = join(this.dataDir, 'images')
    mkdirSync(imgDir, { recursive: true })
    const fileName = `ga_${gaugeId}_${Date.now()}.${ext}`
    writeFileSync(join(imgDir, fileName), buf)
    let thumbName = ''
    if (FThumbImage) {
      thumbName = `ga_${gaugeId}_${Date.now()}_thumb.${ext}`
      writeFileSync(join(imgDir, thumbName), Buffer.from(String(FThumbImage), 'base64'))
    }
    if (isCover) this.deleteImage(gaugeId)
    this.db.prepare('insert into gauge_image(gauge_id, file_name, thumb_name, mime, is_cover) values (?,?,?,?,?)').run(Number(gaugeId), fileName, thumbName, mime, isCover ? 1 : 0)
    return { ok: true }
  }

  deleteImage(gaugeId) {
    const rows = this.db.prepare('select file_name, thumb_name from gauge_image where gauge_id = ?').all(Number(gaugeId))
    for (const r of rows) {
      try { if (r.file_name) rmSync(join(this.dataDir, 'images', r.file_name), { force: true }) } catch { /* ignore */ }
      try { if (r.thumb_name) rmSync(join(this.dataDir, 'images', r.thumb_name), { force: true }) } catch { /* ignore */ }
    }
    this.db.prepare('delete from gauge_image where gauge_id = ?').run(Number(gaugeId))
  }

  getImage({ id, thumb = false } = {}) {
    const r = this.db.prepare('select * from gauge_image where gauge_id = ? order by is_cover desc, id desc limit 1').get(Number(id))
    if (!r) return { dataUrl: '' }
    const fn = thumb && r.thumb_name ? r.thumb_name : r.file_name
    const abs = join(this.dataDir, 'images', fn)
    if (!existsSync(abs)) return { dataUrl: '' }
    return { dataUrl: `data:${r.mime};base64,${readFileSync(abs).toString('base64')}` }
  }
}
