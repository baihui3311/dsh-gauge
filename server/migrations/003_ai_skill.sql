-- 003_ai_skill.sql —— 个人版检具：Skill 技能驱动表与内置默认技能

CREATE TABLE IF NOT EXISTS T_GA_AiSkill (
  FID INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  trigger_keywords TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  prompt_template TEXT NOT NULL,
  use_kb INTEGER NOT NULL DEFAULT 1,
  use_memory INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  hit_count INTEGER NOT NULL DEFAULT 0,
  FCreateDate TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  FModifyTime TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

INSERT INTO T_GA_AiSkill (name, trigger_keywords, description, prompt_template, use_kb, use_memory, enabled, is_builtin)
SELECT '检具选型与测量规范顾问', '选型,推荐,用什么检具,通止规,塞规,环规,三坐标,测量,公差,规范', '根据产品公差与测量要求，结合知识库检验规范与用户习惯记忆推荐检具类型及测量方法。',
'请严格按「检具选型与测量规范顾问」SOP 输出：
1. 明确推荐检具类型、精度等级与关键测量要点；
2. 给出参考测量步骤、定位基准与公差判定标准；
3. 核对当前本地台账中是否有可用/在库检具；
4. 标注引用的知识库文档与用户偏好记忆。', 1, 1, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM T_GA_AiSkill WHERE name = '检具选型与测量规范顾问');

INSERT INTO T_GA_AiSkill (name, trigger_keywords, description, prompt_template, use_kb, use_memory, enabled, is_builtin)
SELECT '检具周期校验与保养顾问', '校验,校准,检定,点检,保养,周期,MSA,GRR,防锈', '结合校验规程与点检保养经验，输出检具日常点检、周期校验与保养操作清单。',
'请严格按「检具周期校验与保养顾问」SOP 输出：
1. 优先依据本地知识库检索到的校验/保养规范回答，不得编造未提及的标准；
2. 用分点清单清晰呈现日常点检、周期校准及防锈保养步骤；
3. 在末尾标明引用的知识库文档名称。', 1, 1, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM T_GA_AiSkill WHERE name = '检具周期校验与保养顾问');

INSERT INTO T_GA_AiSkill (name, trigger_keywords, description, prompt_template, use_kb, use_memory, enabled, is_builtin)
SELECT '测量偏差与异常诊断', '偏差,超差,不准,磨损,变形,卡滞,松动,异常,报修,故障', '结合维修手册与现场经验，结构化排查检具测量偏差、定位松动或磨损根因并给出整改措施。',
'请严格按「测量偏差与异常诊断」SOP 输出：
1. 列出最可能的 3 个根因（按概率排序：定位销/夹紧机构磨损、基准面变形或脏污、测量表/传感器漂移）；
2. 给出可落地的现场排查与复测步骤；
3. 如涉及具体检具编号，提示是否需要发起故障报修、停用隔离或报废登记。', 1, 1, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM T_GA_AiSkill WHERE name = '测量偏差与异常诊断');

INSERT INTO T_GA_AiSkill (name, trigger_keywords, description, prompt_template, use_kb, use_memory, enabled, is_builtin)
SELECT '检具台账与到期预警', '预警,到期,寿命,巡检,健康度,台账,库存,备件', '基于本地检具台账实时统计，识别保养到期与低寿命风险检具并生成行动清单。',
'请严格按「检具台账与到期预警」SOP 输出：
1. 汇总当前台账总数、在库/生产占用与预警数量；
2. 逐条列出保养到期或剩余寿命低于阈值的重点检具编号；
3. 结合用户规则给出下一步优先处理建议（保养/校验登记或备件申购）。', 1, 1, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM T_GA_AiSkill WHERE name = '检具台账与到期预警');
