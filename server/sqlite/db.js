// server/sqlite/db.js —— 个人版检具 SQLite 初始化、迁移与默认基础资料种子
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, readdirSync, copyFileSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = join(HERE, '..', 'migrations')
export const DB_FILENAME = 'gauge-personal.db'

export function resolveDataDir(override) {
  return override || process.env.M10_GAUGE_PERSONAL_DATA_DIR || join(homedir(), '.m10-gauge-personal')
}

export function getUserVersion(db) {
  const r = db.prepare('pragma user_version').get()
  return Number(r && r.user_version) || 0
}

function runMigrations(db) {
  const cur = getUserVersion(db)
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/i.test(f))
    .sort()
  for (const f of files) {
    const ver = parseInt(f.split('_')[0], 10)
    if (!Number.isFinite(ver) || ver <= cur) continue
    const sql = readFileSync(join(MIGRATIONS_DIR, f), 'utf8')
    db.exec('BEGIN')
    try {
      db.exec(sql)
      db.exec(`pragma user_version = ${ver}`)
      db.exec('COMMIT')
    } catch (e) {
      try { db.exec('ROLLBACK') } catch { /* ignore */ }
      throw e
    }
  }
}

export function openDatabase(dataDirOpt) {
  const dataDir = resolveDataDir(dataDirOpt)
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(join(dataDir, 'images'), { recursive: true })
  mkdirSync(join(dataDir, 'backups'), { recursive: true })
  const dbPath = join(dataDir, DB_FILENAME)
  const db = new DatabaseSync(dbPath)
  db.exec('pragma journal_mode = WAL')
  db.exec('pragma foreign_keys = ON')
  db.exec('pragma busy_timeout = 5000')
  runMigrations(db)
  return { db, dataDir, dbPath }
}

const DEFAULT_DICTS = {
  gauge_type: ['通止规', '三坐标检具', '综合检具', '位置度检具', '卡尺/千分尺', '轮廓检具', '其他'],
  gauge_status: ['在库', '生产', '点检', '保养', '维修', '停用', '报废'],
  gauge_location: ['计量室A区', '计量室B区', '一车间检具架', '二车间检具架', '待修区', '报废区'],
  fault_level: ['一般', '重要', '紧急'],
  repair_status: ['待处理', '维修中', '已修复'],
  server_type: ['内部维修', '委外维修'],
  part_type: ['定位销', '基准块', '夹紧机构', '百分表', '底座组件'],
  spare_property: ['易损件', '标准件', '专用件', '耗材'],
  unit: ['个', '件', '套', '把', '支', '块'],
  currency: ['人民币', '美元', '欧元', '日元'],
  scrap_type: ['正常报废', '精度超差报废', '损坏报废'],
}

export function seedDefaults(db, { dicts = true, sampleGauges = false } = {}) {
  if (dicts) {
    const ins = db.prepare('insert or ignore into dict_option(category, value, sort_order) values (?, ?, ?)')
    for (const [cat, arr] of Object.entries(DEFAULT_DICTS)) {
      arr.forEach((v, i) => ins.run(cat, v, i + 1))
    }
    const hasOrg = db.prepare("select count(*) c from T_GA_Item where FItemType = 'GaOrg' and deleted_at is null").get().c
    if (!hasOrg) {
      db.prepare("insert into T_GA_Item(FItemType, FNumber, FName, FStatus, FORGID) values ('GaOrg', 'ORG01', '总部', 0, '总部')").run()
    }
    const seedItems = [
      ['GaType', 'GT01', '综合检具'], ['GaType', 'GT02', '通止规'], ['GaType', 'GT03', '位置度检具'],
      ['GaLocation', 'GL01', '计量室A区'], ['GaLocation', 'GL02', '一车间检具架'], ['GaLocation', 'GL03', '二车间检具架'],
      ['GaDept', 'D01', '品质部'], ['GaDept', 'D02', '冲压车间'], ['GaDept', 'D03', '注塑车间'],
      ['GaProdLine', 'PL01', '总检1线'], ['GaProdLine', 'PL02', '冲压2线'],
      ['GaEmployee', 'E01', '张伟'], ['GaEmployee', 'E02', '李明'], ['GaEmployee', 'E03', '赵工'],
      ['GaUnit', 'U01', '套'], ['GaUnit', 'U02', '个'], ['GaUnit', 'U03', '把'],
      ['GaCurrency', 'CNY', '人民币'],
    ]
    const insItem = db.prepare("insert or ignore into T_GA_Item(FItemType, FNumber, FName, FStatus, FORGID) values (?, ?, ?, 0, '总部')")
    for (const [cls, no, name] of seedItems) insItem.run(cls, no, name)
  }
  if (sampleGauges) {
    const exists = db.prepare('select count(*) c from T_GA_Gauge where deleted_at is null').get().c
    if (!exists) {
      db.prepare(`insert into T_GA_Gauge(
        FGANumber, FName, FModel, FType, FGAStatus, FGAPlace, FDept, FProdLine,
        FDesignLife, used_count, FLifeWarn, maint_interval_count, last_maint_count, FStatus, FORGID, remark
      ) values ('GA-SAMPLE-001', '示例前门综合检具（可删除）', 'QJ-2026A', '综合检具', '在库', '计量室A区', '品质部', '总检1线',
        10000, 0, 1000, 500, 0, 1, '总部', '开箱示例检具，可自由编辑或删除')`).run()
    }
  }
}

export function restoreFromBackup(curDb, backupFile, dataDirOpt) {
  const dataDir = resolveDataDir(dataDirOpt)
  const dbPath = join(dataDir, DB_FILENAME)
  try { curDb.close() } catch { /* ignore */ }
  for (const suffix of ['-wal', '-shm']) {
    try { unlinkSync(dbPath + suffix) } catch { /* ignore */ }
  }
  copyFileSync(backupFile, dbPath)
  return openDatabase(dataDirOpt)
}
