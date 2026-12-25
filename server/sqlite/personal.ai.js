// server/sqlite/personal.ai.js —— 个人版检具本地 AI 数据分析、用户记忆、知识库 RAG 与 Skill 驱动（断网可用）
import { extractDocumentText, splitIntoChunks } from './personal.kb.parser.js'

export function getAiConfig(adapter) {
  return {
    ok: true,
    enabled: adapter.getSetting('ai.enabled', '0') === '1',
    baseUrl: adapter.getSetting('ai.baseUrl', 'http://127.0.0.1:11434/v1'),
    model: adapter.getSetting('ai.model', ''),
    hasKey: Boolean(adapter.getSetting('ai.apiKey', '')),
  }
}

export function saveAiConfig(adapter, body = {}) {
  adapter.setSetting('ai.enabled', body.enabled ? '1' : '0')
  if (body.baseUrl !== undefined) adapter.setSetting('ai.baseUrl', String(body.baseUrl || '').trim())
  if (body.model !== undefined) adapter.setSetting('ai.model', String(body.model || '').trim())
  if (body.apiKey) adapter.setSetting('ai.apiKey', String(body.apiKey))
  return getAiConfig(adapter)
}

/* ==================== 用户记忆 CRUD ==================== */

export function listMemories(adapter, opts = {}) {
  const onlyEnabled = opts.onlyEnabled === true
  const sql = onlyEnabled
    ? 'SELECT FID AS id, category, content, source, enabled, hit_count AS hitCount, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_AiMemory WHERE enabled = 1 ORDER BY FID DESC'
    : 'SELECT FID AS id, category, content, source, enabled, hit_count AS hitCount, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_AiMemory ORDER BY enabled DESC, FID DESC'
  const items = adapter.db.prepare(sql).all().map((r) => ({ ...r, enabled: Boolean(r.enabled) }))
  return { ok: true, items }
}

/** 剥离对话回复中的模板引用段与异常回落前缀，避免模板噪音被存为记忆。 */
function sanitizeMemoryContent(text) {
  let s = String(text || '')
  s = s.replace(/【已参考用户记忆[^】]*】[\s\S]*$/, '').trim()
  s = s.replace(/^（大模型调用异常[^）]*已自动回落本地规则分析）\s*/, '')
  return s.trim()
}

export function saveMemory(adapter, body = {}) {
  const id = body.id ? Number(body.id) : 0
  const category = String(body.category || '偏好').trim() || '偏好'
  const content = sanitizeMemoryContent(body.content)
  const source = String(body.source || 'manual').trim() || 'manual'
  const enabled = body.enabled === undefined ? 1 : (body.enabled ? 1 : 0)

  if (id > 0) {
    if (body.toggleOnly) {
      adapter.db.prepare("UPDATE T_GA_AiMemory SET enabled = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?").run(enabled, id)
    } else {
      if (!content) return { ok: false, message: '记忆内容不能为空' }
      adapter.db.prepare("UPDATE T_GA_AiMemory SET category = ?, content = ?, enabled = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?")
        .run(category, content, enabled, id)
    }
    return { ok: true, ...listMemories(adapter) }
  }

  if (!content) return { ok: false, message: '记忆内容不能为空' }
  const dup = adapter.db.prepare('SELECT FID FROM T_GA_AiMemory WHERE content = ? LIMIT 1').get(content)
  if (dup) {
    adapter.db.prepare("UPDATE T_GA_AiMemory SET enabled = 1, category = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?").run(category, dup.FID)
    return { ok: true, deduplicated: true, ...listMemories(adapter) }
  }
  const info = adapter.db.prepare('INSERT INTO T_GA_AiMemory (category, content, source, enabled) VALUES (?, ?, ?, ?)')
    .run(category, content, source, enabled)
  return { ok: true, id: Number(info.lastInsertRowid), ...listMemories(adapter) }
}

export function deleteMemory(adapter, id) {
  const num = Number(id)
  if (!num) return { ok: false, message: '无效的记忆 ID' }
  adapter.db.prepare('DELETE FROM T_GA_AiMemory WHERE FID = ?').run(num)
  return { ok: true, ...listMemories(adapter) }
}

export function clearMemories(adapter) {
  adapter.db.prepare('DELETE FROM T_GA_AiMemory').run()
  return { ok: true, items: [] }
}

/* ==================== 知识库 CRUD & 检索 ==================== */

export function listKbDocs(adapter, opts = {}) {
  const onlyEnabled = opts.onlyEnabled === true
  const sql = onlyEnabled
    ? 'SELECT FID AS id, title, file_name AS fileName, file_ext AS fileExt, category, char_count AS charCount, chunk_count AS chunkCount, enabled, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_KbDoc WHERE enabled = 1 ORDER BY FID DESC'
    : 'SELECT FID AS id, title, file_name AS fileName, file_ext AS fileExt, category, char_count AS charCount, chunk_count AS chunkCount, enabled, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_KbDoc ORDER BY FID DESC'
  const items = adapter.db.prepare(sql).all().map((r) => ({ ...r, enabled: Boolean(r.enabled) }))
  return { ok: true, items }
}

export function createKbDoc(adapter, body = {}) {
  const fileName = String(body.fileName || '').trim()
  const category = String(body.category || '通用文档').trim() || '通用文档'
  let parsed
  try {
    parsed = extractDocumentText({
      fileName,
      content: body.content ? String(body.content) : '',
      fileBase64: body.fileBase64 ? String(body.fileBase64) : '',
    })
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) }
  }
  const text = parsed.text
  if (!text) return { ok: false, message: '文档内容为空，无法入库' }

  const title = String(body.title || '').trim() || (fileName ? fileName.replace(/\.[^.]+$/, '') : '未命名文档')
  const chunks = splitIntoChunks(text, 480, 80)
  if (chunks.length === 0) return { ok: false, message: '未能切分出有效文本片段' }

  adapter.db.exec('BEGIN')
  try {
    const info = adapter.db.prepare(
      'INSERT INTO T_GA_KbDoc (title, file_name, file_ext, category, char_count, chunk_count, enabled) VALUES (?, ?, ?, ?, ?, ?, 1)'
    ).run(title, fileName || `${title}.${parsed.ext}`, parsed.ext, category, text.length, chunks.length)
    const docId = Number(info.lastInsertRowid)
    const ins = adapter.db.prepare('INSERT INTO T_GA_KbChunk (doc_id, chunk_index, content, char_count) VALUES (?, ?, ?, ?)')
    for (let i = 0; i < chunks.length; i++) {
      ins.run(docId, i, chunks[i], chunks[i].length)
    }
    adapter.db.exec('COMMIT')
    return { ok: true, id: docId, chunkCount: chunks.length, ...listKbDocs(adapter) }
  } catch (e) {
    try { adapter.db.exec('ROLLBACK') } catch { /* ignore */ }
    return { ok: false, message: String((e && e.message) || e) }
  }
}

export function toggleKbDoc(adapter, id, enabled) {
  const num = Number(id)
  if (!num) return { ok: false, message: '无效的文档 ID' }
  adapter.db.prepare("UPDATE T_GA_KbDoc SET enabled = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?")
    .run(enabled ? 1 : 0, num)
  return { ok: true, ...listKbDocs(adapter) }
}

export function deleteKbDoc(adapter, id) {
  const num = Number(id)
  if (!num) return { ok: false, message: '无效的文档 ID' }
  adapter.db.prepare('DELETE FROM T_GA_KbDoc WHERE FID = ?').run(num)
  return { ok: true, ...listKbDocs(adapter) }
}

export function getKbDocChunks(adapter, docId) {
  const num = Number(docId)
  if (!num) return { ok: false, message: '无效的文档 ID', chunks: [] }
  const chunks = adapter.db.prepare(
    'SELECT FID AS id, chunk_index AS chunkIndex, content, char_count AS charCount FROM T_GA_KbChunk WHERE doc_id = ? ORDER BY chunk_index ASC'
  ).all(num)
  return { ok: true, chunks }
}

/** 中英文混合分词（过滤高频通用停用词，提升离线检索精准度）。 */
const KB_STOPWORDS = new Set(['检具', '怎么', '什么', '一下', '帮我', '请问', '如何', '哪些', '多少', '可以', '需要', '应该', '推荐', '使用'])

function tokenizeQuery(q) {
  const s = String(q || '').toLowerCase().trim()
  if (!s) return []
  const tokens = new Set()
  const enMatches = s.match(/[a-z0-9_.-]{2,}/g) || []
  for (const w of enMatches) tokens.add(w)
  const zhRuns = s.match(/[\u4e00-\u9fa5]{2,}/g) || []
  for (const run of zhRuns) {
    if (!KB_STOPWORDS.has(run)) tokens.add(run)
    for (let i = 0; i <= run.length - 2; i++) {
      const bg = run.slice(i, i + 2)
      if (!KB_STOPWORDS.has(bg)) tokens.add(bg)
    }
  }
  if (tokens.size === 0 && s.length >= 1) tokens.add(s)
  return [...tokens]
}

export function searchKbChunks(adapter, query, topK = 4) {
  const q = String(query || '').trim()
  if (!q) return []
  const tokens = tokenizeQuery(q)
  if (tokens.length === 0) return []

  const rows = adapter.db.prepare(`
    SELECT c.FID AS chunkId, c.doc_id AS docId, c.chunk_index AS chunkIndex, c.content,
           d.title, d.category, d.file_ext AS fileExt
    FROM T_GA_KbChunk c
    JOIN T_GA_KbDoc d ON d.FID = c.doc_id
    WHERE d.enabled = 1
  `).all()

  const qLower = q.toLowerCase()
  const scored = []
  for (const r of rows) {
    const hay = `${r.title} ${r.category} ${r.content}`.toLowerCase()
    let score = 0
    if (hay.includes(qLower)) score += 12
    for (const tk of tokens) {
      if (hay.includes(tk)) {
        score += tk.length >= 3 ? 3 : 1.5
      }
    }
    if (score > 0) {
      scored.push({
        chunkId: r.chunkId,
        docId: r.docId,
        title: r.title,
        category: r.category,
        fileExt: r.fileExt,
        chunkIndex: r.chunkIndex,
        content: r.content,
        score: Number(score.toFixed(1)),
      })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  const topScore = scored[0]?.score || 0
  return scored.filter((x) => x.score >= Math.max(3, topScore * 0.45)).slice(0, topK)
}

/* ==================== Skill 技能驱动 CRUD & 匹配 ==================== */

export function listSkills(adapter, opts = {}) {
  const onlyEnabled = opts.onlyEnabled === true
  const sql = onlyEnabled
    ? 'SELECT FID AS id, name, trigger_keywords AS triggerKeywords, description, prompt_template AS promptTemplate, use_kb AS useKb, use_memory AS useMemory, enabled, is_builtin AS isBuiltin, hit_count AS hitCount, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_AiSkill WHERE enabled = 1 ORDER BY hit_count DESC, FID ASC'
    : 'SELECT FID AS id, name, trigger_keywords AS triggerKeywords, description, prompt_template AS promptTemplate, use_kb AS useKb, use_memory AS useMemory, enabled, is_builtin AS isBuiltin, hit_count AS hitCount, FCreateDate AS createdAt, FModifyTime AS updatedAt FROM T_GA_AiSkill ORDER BY enabled DESC, is_builtin DESC, FID ASC'
  const items = adapter.db.prepare(sql).all().map((r) => ({
    ...r,
    useKb: Boolean(r.useKb),
    useMemory: Boolean(r.useMemory),
    enabled: Boolean(r.enabled),
    isBuiltin: Boolean(r.isBuiltin),
  }))
  return { ok: true, items }
}

export function saveSkill(adapter, body = {}) {
  const id = body.id ? Number(body.id) : 0
  const name = String(body.name || '').trim()
  const triggerKeywords = String(body.triggerKeywords || '').trim()
  const description = String(body.description || '').trim()
  const promptTemplate = String(body.promptTemplate || '').trim()
  const useKb = body.useKb === undefined ? 1 : (body.useKb ? 1 : 0)
  const useMemory = body.useMemory === undefined ? 1 : (body.useMemory ? 1 : 0)
  const enabled = body.enabled === undefined ? 1 : (body.enabled ? 1 : 0)

  if (id > 0) {
    if (body.toggleOnly) {
      adapter.db.prepare("UPDATE T_GA_AiSkill SET enabled = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?").run(enabled, id)
    } else {
      if (!name || !promptTemplate) return { ok: false, message: '技能名称和执行指令不能为空' }
      adapter.db.prepare(
        "UPDATE T_GA_AiSkill SET name = ?, trigger_keywords = ?, description = ?, prompt_template = ?, use_kb = ?, use_memory = ?, enabled = ?, FModifyTime = datetime('now','localtime') WHERE FID = ?"
      ).run(name, triggerKeywords, description, promptTemplate, useKb, useMemory, enabled, id)
    }
    return { ok: true, ...listSkills(adapter) }
  }

  if (!name || !promptTemplate) return { ok: false, message: '技能名称和执行指令不能为空' }
  const info = adapter.db.prepare(
    'INSERT INTO T_GA_AiSkill (name, trigger_keywords, description, prompt_template, use_kb, use_memory, enabled, is_builtin) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
  ).run(name, triggerKeywords, description, promptTemplate, useKb, useMemory, enabled)
  return { ok: true, id: Number(info.lastInsertRowid), ...listSkills(adapter) }
}

export function deleteSkill(adapter, id) {
  const num = Number(id)
  if (!num) return { ok: false, message: '无效的技能 ID' }
  adapter.db.prepare('DELETE FROM T_GA_AiSkill WHERE FID = ?').run(num)
  return { ok: true, ...listSkills(adapter) }
}

export function matchSkill(adapter, question = '', skillId = 0) {
  const skills = listSkills(adapter, { onlyEnabled: true }).items
  if (skills.length === 0) return null
  if (skillId) {
    const exact = skills.find((s) => s.id === Number(skillId))
    if (exact) return exact
  }
  const q = String(question || '').trim().toLowerCase()
  if (!q) return null
  let best = null
  let bestScore = 0
  for (const sk of skills) {
    const kws = String(sk.triggerKeywords || '').split(/[,，\s]+/).map((k) => k.trim().toLowerCase()).filter(Boolean)
    let score = 0
    for (const kw of kws) {
      if (q.includes(kw)) score += kw.length >= 3 ? 3 : 2
    }
    if (q.includes(sk.name.toLowerCase())) score += 5
    if (score > bestScore) {
      bestScore = score
      best = sk
    }
  }
  return bestScore > 0 ? best : null
}

/* ==================== 本地规则分析 + 真实大模型问答（含记忆 & 知识库注入） ==================== */

function summarizeGauges(adapter) {
  const { head: rows } = adapter.listGauges({ page: 1, pageSize: 10000 })
  const total = rows.length
  const inStock = rows.filter((r) => r['状态'] === '在库').length
  const producing = rows.filter((r) => r['状态'] === '生产').length
  const maintAlerts = rows.filter((r) => r['距下次保养次数'] != null && Number(r['距下次保养次数']) <= 0)
  const lifeAlerts = rows.filter((r) => r['剩余寿命百分比'] != null && Number(r['剩余寿命百分比']) <= 10)
  const metrics = [
    { label: '检具总数', value: String(total) },
    { label: '在库 / 生产', value: `${inStock} / ${producing}` },
    { label: '保养预警', value: String(maintAlerts.length), tone: maintAlerts.length ? 'warn' : '' },
    { label: '寿命<10%', value: String(lifeAlerts.length), tone: lifeAlerts.length ? 'err' : '' },
  ]
  return { rows, total, inStock, producing, maintAlerts, lifeAlerts, metrics }
}

export function analyzeLocal(adapter, question = '', kbHits = [], matchedSkill = null, memories = []) {
  const { rows, total, inStock, producing, maintAlerts, lifeAlerts, metrics } = summarizeGauges(adapter)
  const skillBanner = matchedSkill ? `【已触发 Skill：${matchedSkill.name}】\n` : ''
  const memSection = memories.length
    ? `\n\n【已参考用户记忆（${memories.length} 条）】\n` + memories.slice(0, 3).map((m) => `• [${m.category}] ${m.content}`).join('\n')
    : ''
  const kbSection = kbHits.length
    ? `\n\n【知识库参考（命中 ${kbHits.length} 条）】\n` + kbHits.map((k, i) => `${i + 1}. 《${k.title}》：\n${k.content.slice(0, 260)}${k.content.length > 260 ? '…' : ''}`).join('\n\n')
    : ''

  const q = String(question || '').trim().toLowerCase()
  const hit = q ? rows.find((r) => String(r['检具编号'] || '').toLowerCase().includes(q) || String(r['检具名称'] || '').toLowerCase().includes(q)) : null
  if (hit) {
    return {
      ok: true,
      mode: 'local',
      metrics,
      reply: `${skillBanner}检具 ${hit['检具编号']}（${hit['检具名称']}）：状态=${hit['状态']}，存放库位=${hit['存放库位'] || '-'}，累计使用=${hit['累计使用次数'] || 0} 次，设计寿命=${hit['设计寿命'] || 0} 次，剩余寿命=${hit['剩余寿命'] || 0} 次。${kbSection}${memSection}`,
    }
  }

  // 若知识库已精准命中且用户并非专门问台账预警/数量，则直接以知识库+记忆为主回答，不再硬塞台账统计
  const askInventory = /总数|多少套|库存|台账|预警|保养|到期|寿命|健康/i.test(q)
  if (kbHits.length > 0 && !askInventory) {
    return {
      ok: true,
      mode: 'local',
      metrics,
      reply: `${skillBanner}已为您检索本地知识库（共命中 ${kbHits.length} 条相关规范）并结合个人记忆（${memories.length} 条）：${kbSection}${memSection}`,
    }
  }

  if (!total) {
    return {
      ok: true,
      mode: 'local',
      metrics,
      reply: `${skillBanner}当前本地检具台账暂无数据（0 套检具）。请先新增检具后再进行数据分析。${kbSection}${memSection}`,
    }
  }
  const lines = [
    `${skillBanner}当前本地共有 ${total} 套检具（在库 ${inStock}、生产 ${producing}）。`,
    maintAlerts.length
      ? `• 有 ${maintAlerts.length} 套检具达到或超出保养周期：${maintAlerts.slice(0, 5).map((r) => r['检具编号']).join('、')}。`
      : '• 保养周期整体可控，暂无到期预警检具。',
    lifeAlerts.length
      ? `• 有 ${lifeAlerts.length} 套检具剩余寿命低于 10%，建议提前安排复检或备件。`
      : '• 全部检具剩余寿命均在安全区间。',
  ]
  return { ok: true, mode: 'local', metrics, reply: lines.join('\n') + kbSection + memSection }
}

export function getAiBehaviorSettings(adapter) {
  return {
    ok: true,
    autoMemory: adapter.getSetting('ai.autoMemory', '1') !== '0',
    autoKb: adapter.getSetting('ai.autoKb', '1') !== '0',
  }
}

export function saveAiBehaviorSettings(adapter, body = {}) {
  if (body.autoMemory !== undefined) adapter.setSetting('ai.autoMemory', body.autoMemory ? '1' : '0')
  if (body.autoKb !== undefined) adapter.setSetting('ai.autoKb', body.autoKb ? '1' : '0')
  return getAiBehaviorSettings(adapter)
}

function classifyMemoryCategory(text) {
  const s = String(text || '')
  // 偏好句式（以后…优先/默认推荐、我习惯…）优先于参数词判定，避免「以后推荐 TiAlN 涂层刀具」被误分为常用参数
  if (/(以后|以后都|以后统一|下次|默认|我习惯|我平时|我一般|我喜欢|我偏好|请记住|记住)/.test(s) && /(优先|推荐|喜欢|习惯|改用|首选|用)/.test(s)) return '偏好'
  if (/\d+\s*(mm|μm|um|%|°|度|次|天|℃|N|kg)|公差|位置度|轮廓度|同轴度|平面度|GRR|MSA|三坐标|CMM|通止规|塞规|环规/i.test(s)) return '常用参数'
  if (/预警|提醒|校准|校验|复检|点检|保养|报修|审批|流程|必须|禁止|低于|超过|周期|规范|制度|超差|隔离/i.test(s)) return '业务规则'
  return '偏好'
}

export function importMemoriesBulk(adapter, body = {}) {
  const raw = String(body.text || body.content || '').trim()
  if (!raw) return { ok: false, message: '请输入或粘贴要导入的记忆文本' }
  const lines = raw
    .split(/\r?\n+/)
    .map((l) => l.replace(/^\s*(?:[-*•·]|(?:\d+|[一二三四五六七八九十]+)[.、)）])\s*/, '').trim())
    .filter((l) => l.length >= 4 && l.length <= 500)
  if (!lines.length) return { ok: false, message: '未识别到有效的记忆条目（每条需至少 4 个字）' }

  let added = 0
  let skipped = 0
  for (const line of lines.slice(0, 100)) {
    const category = body.category && body.category !== 'auto' ? String(body.category) : classifyMemoryCategory(line)
    const r = saveMemory(adapter, { category, content: line, source: 'import', enabled: true })
    if (r.ok && !r.deduplicated) added++
    else skipped++
  }
  return { ok: true, added, skipped, ...listMemories(adapter) }
}

function buildOfflineChatKb(question, answer, messages = []) {
  const cleanQ = String(question || '').trim()
  const cleanA = String(answer || '').trim()
  let title = ''
  let body = ''
  if (Array.isArray(messages) && messages.length >= 2) {
    const firstUser = messages.find((m) => m && m.role === 'user' && String(m.content || '').trim())
    const baseTitle = String(firstUser?.content || cleanQ || '日常对话经验沉淀').replace(/[？?！!。，,：:\s]+$/g, '').slice(0, 28)
    title = `对话沉淀：${baseTitle}`
    const blocks = []
    for (const m of messages) {
      if (!m || !String(m.content || '').trim()) continue
      const roleLabel = m.role === 'user' ? '【提问】' : '【AI 分析与结论】'
      blocks.push(`${roleLabel}\n${String(m.content).trim()}`)
    }
    body = blocks.join('\n\n')
  } else {
    const baseTitle = (cleanQ || cleanA.split(/\r?\n/)[0] || '日常对话经验沉淀').replace(/[？?！!。，,：:\s]+$/g, '').slice(0, 28)
    title = `对话沉淀：${baseTitle}`
    body = (cleanQ ? `【提问】\n${cleanQ}\n\n` : '') + `【分析结论与经验】\n${cleanA}`
  }
  return { title, content: body }
}

export async function createKbFromChat(adapter, body = {}) {
  const question = String(body.question || '').trim()
  const answer = String(body.answer || '').trim()
  const messages = Array.isArray(body.messages) ? body.messages : []
  const customTitle = String(body.title || '').trim()
  const category = String(body.category || '对话沉淀').trim() || '对话沉淀'
  const skipLlm = body.skipLlm === true

  if (!answer && messages.length < 2) {
    return { ok: false, message: '缺少可沉淀的对话内容' }
  }

  let { title, content } = buildOfflineChatKb(question, answer, messages)
  if (customTitle) title = customTitle

  // 若已配置大模型且非自动静默模式，使用大模型将日常对话提炼为结构化知识文档
  const enabled = adapter.getSetting('ai.enabled', '0') === '1'
  const baseUrl = adapter.getSetting('ai.baseUrl', 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
  const model = adapter.getSetting('ai.model', '').trim()
  const apiKey = adapter.getSetting('ai.apiKey', '').trim()
  const isLocalEndpoint = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl)

  if (!skipLlm && enabled && model && (apiKey || isLocalEndpoint)) {
    try {
      const headers = { 'Content-Type': 'application/json' }
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`
      const resp = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content: '你是制造业检具知识库整理助手。请把下面的日常对话提炼成一份简洁、可复用的知识库经验文档。第一行输出「标题：xxx」（不超过24字），空一行后分点输出：适用场景、核心结论、推荐参数/操作步骤。不要输出多余寒暄。',
            },
            { role: 'user', content: content.slice(0, 6000) },
          ],
        }),
      })
      const data = await resp.json().catch(() => ({}))
      const distilled = String(data?.choices?.[0]?.message?.content || '').trim()
      if (resp.ok && distilled.length >= 20) {
        const lines = distilled.split(/\r?\n/)
        const firstLine = lines[0].trim()
        const m = firstLine.match(/^标题[：:]\s*(.+)$/)
        if (m && !customTitle) {
          title = m[1].trim().slice(0, 40)
          content = lines.slice(1).join('\n').trim() || distilled
        } else {
          content = distilled
        }
      }
    } catch { /* fallback to structured offline digest */ }
  }

  // 去重：若同名「对话沉淀」文档已存在，避免重复堆积
  const dup = adapter.db.prepare('SELECT FID, chunk_count FROM T_GA_KbDoc WHERE title = ? AND category = ?').get(title, category)
  if (dup) {
    return { ok: true, id: dup.FID, title, chunkCount: dup.chunk_count, deduplicated: true, ...listKbDocs(adapter) }
  }

  const res = createKbDoc(adapter, {
    title,
    category,
    fileName: `${title}.chat`,
    content,
  })
  if (!res.ok) return res
  return { ...res, title }
}

/** 识别明确表达或日常对话中隐式透露的用户偏好/习惯（对标 WorkBuddy 偏好记忆）。 */
function detectPreferenceMemory(question) {
  const q = String(question || '').trim()
  if (q.length < 4 || q.length > 220) return null
  // 1. 显式记住指令
  if (/^(请|帮我)?(记住|记一下)/i.test(q) || /以后都|默认按|以后统一|下次记得/i.test(q)) {
    const cleaned = q.replace(/^(请|帮我)?(记住|记一下)[：:，,\s]*/i, '').trim()
    if (cleaned.length >= 4) return { content: cleaned, category: classifyMemoryCategory(cleaned), explicit: true }
  }
  // 2. 隐式偏好/习惯表达（即使带问句也提取前/后半句中的偏好声明）
  const clauses = q.split(/[，,。；;！!\n]+/).map((s) => s.trim()).filter((s) => s.length >= 4 && !/[？?]$/.test(s))
  const prefRe = /(我平时|我一般|我习惯|我常用|我主要|我负责|我们车间|我们产线|我喜欢|我偏好|优先用|优先推荐|不要推荐|别推荐|回复请|请用表格|简洁一点|常用参数|一般用)/i
  for (const cl of clauses) {
    if (prefRe.test(cl)) {
      return { content: cl, category: classifyMemoryCategory(cl), explicit: false }
    }
  }
  if (!/[？?]/.test(q) && prefRe.test(q)) {
    return { content: q, category: classifyMemoryCategory(q), explicit: false }
  }
  return null
}

/** 智能知识拣选：过滤闲聊、无结论回复及离线纯知识库复述，仅自动沉淀高价值增量经验。 */
function shouldAutoDistillKb(question, reply, { mode = 'local', kbHits = [] } = {}) {
  const q = String(question || '').trim()
  const a = String(reply || '').trim()
  if (q.length < 6 || a.length < 100) return false
  // 1. 过滤无结论 / 拒答 / 异常回落
  if (/暂无数据|暂未返回|无法判断|无法确定|无法回答|请提供更多|请补充信息|大模型调用异常|未配置大模型/i.test(a)) return false
  // 2. 离线模式下若只是复述已有知识库原文，无新知识增量，不重复入库（手动点击「+ 沉淀为知识库」仍可保存）
  if (mode === 'local' && kbHits.length > 0 && a.includes('【知识库参考')) return false
  // 3. 离线模式仅在用户附带了新资料/附件或给出新经验结论时自动沉淀，普通台账概览不自动入库
  if (mode === 'local' && !/【附件：|经验|总结|处理方案|排查步骤/i.test(q)) return false
  // 4. 必须同时具备：业务领域相关性 + 可落地的结构化/数值价值
  const domainRe = /检具|通止规|塞规|环规|三坐标|CMM|位置度|轮廓度|公差|校准|校验|复检|MSA|GRR|偏差|超差|点检|保养|报修|故障|排查|维修|寿命|定位销|基准块|规范|检验/i
  if (!domainRe.test(q) || !domainRe.test(a)) return false
  const hasNumbers = /\d+\s*(mm|μm|um|%|°|度|小时|天|次|℃)/i.test(a)
  const hasSteps = (a.match(/(?:^|\n)\s*(?:\d+[.、]|[一二三四五]、|[-•*]\s)/g) || []).length >= 2
  const hasConclusion = /建议|步骤|方案|原因|处理措施|结论|推荐/i.test(a)
  return hasNumbers || (hasSteps && hasConclusion)
}

export async function analyzeWithAi(adapter, body = {}) {
  const question = String(body.question || body.prompt || '').trim()
  const useSkill = body.useSkill !== false
  const skillId = body.skillId ? Number(body.skillId) : 0
  const prefs = getAiBehaviorSettings(adapter)
  const reqUseMemory = body.useMemory !== false
  const reqUseKb = body.useKb !== false
  const autoExtractMemory = reqUseMemory && (body.autoExtractMemory !== undefined ? Boolean(body.autoExtractMemory) : prefs.autoMemory)
  const autoDistillKb = reqUseKb && (body.autoKb !== undefined ? Boolean(body.autoKb) : prefs.autoKb)

  // 纯记忆设定指令（如「记住以后默认按 30 天周期校验」）：直接写入记忆并给出简洁确认，不误触发业务 Skill
  const isPureMemoryCmd = reqUseMemory && (/^(请|帮我)?(记住|记一下|以后都|我习惯|默认按)/i.test(question) && !/[？?]/.test(question))
  if (isPureMemoryCmd) {
    const det = detectPreferenceMemory(question)
    const prefText = det?.content || question
    const prefCat = det?.category || '偏好'
    const saved = saveMemory(adapter, { category: prefCat, content: prefText, source: 'chat', enabled: true })
    return {
      ok: true,
      mode: 'memory',
      reply: `✅ 已为您记住该偏好（${prefCat}）：「${prefText}」。\n后续在 AI 工作台对话与检具分析中会自动遵循此记忆。`,
      matchedSkill: null,
      citations: { memories: [], kbChunks: [] },
      extractedMemory: saved.ok && !saved.deduplicated ? { category: prefCat, content: prefText } : null,
      autoKbDoc: null,
    }
  }

  const matchedSkill = useSkill ? matchSkill(adapter, question, skillId) : null

  const useMemory = body.useMemory !== false && (!matchedSkill || matchedSkill.useMemory)
  const useKb = body.useKb !== false && (!matchedSkill || matchedSkill.useKb)
  const history = Array.isArray(body.history) ? body.history.slice(-8) : []

  const memories = useMemory ? listMemories(adapter, { onlyEnabled: true }).items.slice(0, 25) : []
  const kbHits = useKb && question ? searchKbChunks(adapter, question, 4) : []
  
  if (memories.length > 0) {
    // 本次回答挂载了记忆即计一次引用（覆盖本地降级与大模型两条路径）
    try {
      const upd = adapter.db.prepare('UPDATE T_GA_AiMemory SET hit_count = hit_count + 1 WHERE FID = ?')
      for (const m of memories) upd.run(m.id)
    } catch { /* ignore */ }
  }

  if (matchedSkill) {
    try { adapter.db.prepare('UPDATE T_GA_AiSkill SET hit_count = hit_count + 1 WHERE FID = ?').run(matchedSkill.id) } catch { /* ignore */ }
  }

  let extractedMemory = null
  if (autoExtractMemory && question) {
    const det = detectPreferenceMemory(question)
    if (det && det.content) {
      const saved = saveMemory(adapter, { category: det.category, content: det.content, source: 'auto', enabled: true })
      if (saved.ok && !saved.deduplicated) extractedMemory = { category: det.category, content: det.content }
    }
  }

  const enabled = adapter.getSetting('ai.enabled', '0') === '1'
  const baseUrl = adapter.getSetting('ai.baseUrl', 'http://127.0.0.1:11434/v1').replace(/\/+$/, '')
  const model = adapter.getSetting('ai.model', '').trim()
  const apiKey = adapter.getSetting('ai.apiKey', '').trim()
  const isLocalEndpoint = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl)

  const skillSummary = matchedSkill ? { id: matchedSkill.id, name: matchedSkill.name, description: matchedSkill.description } : null

  if (!enabled || !model || (!apiKey && !isLocalEndpoint)) {
    const local = analyzeLocal(adapter, question, kbHits, matchedSkill, memories)
    let autoKbDoc = null
    if (autoDistillKb && useKb && shouldAutoDistillKb(question, local.reply, { mode: 'local', kbHits })) {
      const kbRes = await createKbFromChat(adapter, { question, answer: local.reply, skipLlm: true })
      if (kbRes.ok && !kbRes.deduplicated) autoKbDoc = { id: kbRes.id, title: kbRes.title, chunkCount: kbRes.chunkCount }
    }
    return {
      ...local,
      matchedSkill: skillSummary,
      citations: {
        memories: memories.map((m) => ({ id: m.id, category: m.category, content: m.content })),
        kbChunks: kbHits,
      },
      extractedMemory,
      autoKbDoc,
    }
  }

  const { total, inStock, producing, maintAlerts, lifeAlerts, metrics, rows } = summarizeGauges(adapter)
  const sampleRows = rows.slice(0, 15).map((r) =>
    `${r['检具编号']}(${r['检具名称']}, 状态:${r['状态']}, 库位:${r['存放库位'] || '-'}, 已用:${r['累计使用次数'] || 0}/${r['设计寿命'] || 0})`
  ).join('；')

  const sysParts = [
    '你是 M10 AI检具管理（个人版）的智能助手，回答需专业、简洁、直接结合车间检具业务与当前本地台账。',
  ]
  if (matchedSkill) {
    sysParts.push(`【当前激活技能 Skill：${matchedSkill.name}】\n${matchedSkill.promptTemplate}`)
  }
  sysParts.push(
    `【当前检具台账概览】总数 ${total}，在库 ${inStock}，生产 ${producing}，保养到期预警 ${maintAlerts.length} 项，寿命<10% ${lifeAlerts.length} 项。` +
      (sampleRows ? `\n代表性台账明细：${sampleRows}` : ''),
  )

  if (memories.length > 0) {
    sysParts.push('【用户长期记忆（请遵循用户的偏好与约定）】\n' + memories.map((m, i) => `${i + 1}. [${m.category}] ${m.content}`).join('\n'))
  }
  if (kbHits.length > 0) {
    sysParts.push(
      '【本地知识库检索参考（回答如引用了以下资料，请顺带标明文档名）】\n' +
      kbHits.map((k, i) => `[${i + 1}] 文档《${k.title}》(${k.category})：\n${k.content}`).join('\n\n')
    )
  }

  const messages = [{ role: 'system', content: sysParts.join('\n\n') }]
  for (const h of history) {
    if (h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim()) {
      messages.push({ role: h.role, content: h.content.trim() })
    }
  }
  messages.push({ role: 'user', content: question })

  try {
    const headers = { 'Content-Type': 'application/json' }
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`
    const resp = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, messages, temperature: 0.4 }),
    })
    const data = await resp.json().catch(() => ({}))
    const reply = data?.choices?.[0]?.message?.content
    if (!resp.ok || !reply) {
      throw new Error(data?.error?.message || `HTTP ${resp.status}`)
    }
    const finalReply = String(reply).trim()
    let autoKbDoc = null
    if (autoDistillKb && useKb && shouldAutoDistillKb(question, finalReply, { mode: 'llm', kbHits })) {
      const kbRes = await createKbFromChat(adapter, { question, answer: finalReply, skipLlm: true })
      if (kbRes.ok && !kbRes.deduplicated) autoKbDoc = { id: kbRes.id, title: kbRes.title, chunkCount: kbRes.chunkCount }
    }
    return {
      ok: true,
      mode: 'llm',
      model,
      metrics,
      reply: finalReply,
      matchedSkill: skillSummary,
      citations: {
        memories: memories.map((m) => ({ id: m.id, category: m.category, content: m.content })),
        kbChunks: kbHits,
      },
      extractedMemory,
      autoKbDoc,
    }
  } catch (e) {
    const local = analyzeLocal(adapter, question, kbHits, matchedSkill, memories)
    return {
      ...local,
      reply: `（大模型调用异常：${String((e && e.message) || e)}，已自动回落本地规则分析）\n\n${local.reply}`,
      matchedSkill: skillSummary,
      citations: {
        memories: memories.map((m) => ({ id: m.id, category: m.category, content: m.content })),
        kbChunks: kbHits,
      },
      extractedMemory,
    }
  }
}


export async function testAiConnection(body) {
  const b = body && typeof body === 'object' ? body : {}
  const modelName = String(b.model || '').trim()
  const rawUrl = String(b.baseUrl || 'http://127.0.0.1:11434/v1').trim().replace(/\/+$/, '')
  const key = String(b.apiKey || '').trim()
  if (!modelName) return { ok: false, msg: '请先填写模型名称' }
  const endpoint = /\/chat\/completions$/i.test(rawUrl)
    ? rawUrl
    : /\/v\d+$/i.test(rawUrl)
      ? `${rawUrl}/chat/completions`
      : `${rawUrl}/v1/chat/completions`
  const t0 = Date.now()
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 12000)
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (key) headers['Authorization'] = `Bearer ${key}`
    const rsp = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: ctrl.signal,
      body: JSON.stringify({
        model: modelName,
        messages: [{ role: 'user', content: 'hi' }],
        max_tokens: 8,
        stream: false,
      }),
    })
    const ms = Date.now() - t0
    if (rsp.ok) {
      return { ok: true, ms, msg: `连接成功（${ms}ms）` }
    }
    let detail = ''
    try {
      const j = await rsp.json()
      detail = (j && j.error && j.error.message) || (j && j.message) || ''
    } catch {}
    return { ok: false, status: rsp.status, msg: `连接失败 (${rsp.status})${detail ? '：' + String(detail).slice(0, 80) : ''}` }
  } catch (e) {
    const errMsg = e && e.name === 'AbortError'
      ? '连接超时（12秒），请检查接口地址或网络'
      : `请求失败：${String((e && e.message) || e).slice(0, 80)}`
    return { ok: false, msg: errMsg }
  } finally {
    clearTimeout(timer)
  }
}
