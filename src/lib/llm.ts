// 真实大模型拆解引擎（OpenAI 兼容接口，默认 Moonshot）
// 用户在自己的"AI 接口设置"里填入 API Key（仅存本机浏览器），拆解时直接调用。
// 安全网：模型返回的 phone/wechat 必须能在原文中逐字找到，否则丢弃该字段——
// 即使模型幻觉，也绝无可能把编造的电话写进联系人库。

import type { ParsedDraft, Dept, Difficulty, TaskStatus } from '@/types';

export interface LlmConfig {
  endpoint: string;
  apiKey: string;
  model: string;
}

const STORAGE_KEY = 'ai-assistant-llm-config';
export const DEFAULT_ENDPOINT = 'https://api.moonshot.cn/v1';
// 速度优先：kimi-k3 响应快，足够胜任信息拆解；深度推理才需要 kimi-k3.1-pro
export const DEFAULT_MODEL = 'kimi-k3';

export function loadLlmConfig(): LlmConfig | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LlmConfig) : null;
  } catch {
    return null;
  }
}

export function saveLlmConfig(cfg: LlmConfig | null): void {
  if (cfg) localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(STORAGE_KEY);
}

const SYSTEM_PROMPT = `你是"总经理助理工作台"的任务拆解引擎。把用户输入的一段工作安排拆解为结构化 JSON。

只输出 JSON 本身（不要 markdown 代码块，不要任何其他文字），结构：
{"contacts":[{"name","phone","wechat","company","title","note"}],
 "schedules":[{"title","datetime","location","dept","person":"","spec"}],
 "projects":[{"name","dept","person":"","subtasks":[{"title","ownerDept","ownerPerson":"","coDepts":[],"stage":"","due"}]}],
 "dataTasks":[{"title","description","sourceFile","dept","person":"","due","difficulty","difficultyReason","steps":[] }],
 "unmatched":[]}

规则：
1. phone 和 wechat 只能原文照录输入中出现的号码/账号，绝不允许编造、补全或"纠错"；输入没有就留空字符串。
2. 不确定的字段宁缺毋滥，留空。
3. datetime 必须是 ISO8601；相对时间（如"下周三下午2点"）按用户消息里给的当前日期推算；推算不出就放弃该日程，把相关原文放进 unmatched。
4. dept/ownerDept 只能取：总经办、财务部、研发部、市场部、测试部、运营部、人力部、业务一线、其他。
5. 任务由具体个人负责时，person/ownerPerson 填原文姓名，部门判断不了就填"其他"，但任务本身绝不许丢弃；个人+部门共同牵头时两者都填；纯部门任务 person 留空字符串。
6. difficulty 只能取 低/中/高，difficultyReason 一句话说明评级依据；steps 给出 2-5 步处理方案。
7. 识别不了或无法可靠结构化的原文片段，逐条放入 unmatched，不要改写、不要丢弃。
8. 某类内容没有就输出空数组。
9. projects 的 subtasks 必须给出 stage（阶段名，如 需求/开发/联调/上线，按原文出现顺序划分），判断不了就留空字符串；需要多部门联合推进的子任务，把联合部门填进 coDepts（只能取规则4的部门），牵头部门放 ownerDept。
10. 行政督办句式必须完整承接："议定""责成""请X部于X前……"这类决议事项→生成子任务并给出 due；"X会/例会决定""X总批示/指示/要求"中的来源信息不要丢，写进该条 subtasks 的 note 或保留在 title 中（source 字段由系统后处理提取，你不用输出）。`;

async function callChat(
  messages: Array<{ role: string; content: string }>,
  cfg: LlmConfig,
  onDelta?: (receivedChars: number, phase: 'thinking' | 'content') => void
): Promise<string> {
  // kimi-k3 系列思考模式不可关闭（官方文档），但可用顶层 reasoning_effort 降档：
  // 默认 max，拆解这类信息提取任务用 low 即可把首字等待从 ~40s 降到秒级
  const isK3 = cfg.model.startsWith('kimi-k3') || cfg.model === 'k3';
  const res = await fetch(`${cfg.endpoint.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      // 不传 temperature：部分新模型（如 kimi-k3.1-pro）强制固定采样参数，
      // 客户端硬编码反而触发 400 "invalid temperature: only 1 is allowed for this model"
      messages,
      stream: Boolean(onDelta),
      ...(isK3 ? { reasoning_effort: 'low' } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`API 返回 ${res.status}：${(await res.text()).slice(0, 200)}`);
  }

  // 非流式：一次性读全文（时间修复等小请求走这里）
  if (!onDelta) {
    const data = await res.json();
    const content: string = data.choices?.[0]?.message?.content ?? '';
    if (!content) throw new Error('API 返回内容为空');
    return content;
  }

  // 流式：边收边回报已接收字数，消除"干等黑箱"的体感迟滞
  const reader = res.body?.getReader();
  if (!reader) throw new Error('浏览器不支持流式读取');
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let thinkingChars = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const payload = t.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const json = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
        };
        const reasoning = json.choices?.[0]?.delta?.reasoning_content ?? '';
        if (reasoning) {
          // 思考型模型（k3）的推理阶段：如实反馈"正在深度思考 N 字"，不再像卡死
          thinkingChars += reasoning.length;
          onDelta(thinkingChars, 'thinking');
        }
        const delta = json.choices?.[0]?.delta?.content ?? '';
        if (delta) {
          content += delta;
          onDelta(content.length, 'content');
        }
      } catch {
        // SSE 块被截断：留给下一次循环的 buffer 拼接
      }
    }
  }
  if (!content) throw new Error('API 返回内容为空');
  return content;
}

/** 测试连接：验证 Key 与端点是否可用；返回完整可用模型列表，供设置面板校验/切换模型 */
export async function testConnection(cfg: LlmConfig): Promise<{ msg: string; models: string[] }> {
  const res = await fetch(`${cfg.endpoint.replace(/\/+$/, '')}/models`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
  });
  if (!res.ok) throw new Error(`API 返回 ${res.status}：${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { data?: Array<{ id: string }> };
  const models = (data.data ?? []).map((m) => m.id);
  const ids = models.slice(0, 6);
  return { msg: ids.length ? `连接成功，可用模型：${ids.join('、')}` : '连接成功', models };
}

// 部分模型不遵守"输出 ISO 时间"的指令（返回"明天上午"这类相对时间）。
// 修复机制：把这些时间表达收集起来，单独再问一次模型做转换。
const TIME_REPAIR_PROMPT = `你是时间格式转换器。把用户给出的每个时间表达转换成 ISO8601（YYYY-MM-DDTHH:mm:ss+08:00）。
用户消息会同时给出当前日期。只输出一个 JSON 数组，元素依次对应输入的每个时间表达，无法转换的用 null。
不要输出任何其他文字。`;

async function repairDatetimes(expressions: string[], raw: string, cfg: LlmConfig): Promise<Array<string | null>> {
  const content = await callChat(
    [
      { role: 'system', content: TIME_REPAIR_PROMPT },
      {
        role: 'user',
        content: `当前日期：${new Date().toLocaleDateString('zh-CN')}\n原始文本：\n${raw}\n\n待转换的时间表达（JSON 数组）：\n${JSON.stringify(expressions)}`,
      },
    ],
    cfg
  );
  const cleaned = content.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start === -1 || end === -1) return expressions.map(() => null);
  try {
    const arr = JSON.parse(cleaned.slice(start, end + 1)) as unknown[];
    return arr.map((v) => (typeof v === 'string' ? v : null));
  } catch {
    return expressions.map(() => null);
  }
}

function extractJson(content: string): Record<string, unknown> {
  const cleaned = content.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) throw new Error('模型返回的不是 JSON');
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

/** v1.5：部门放开自由文本——AI 拆解出的自定义部门原样保留（trim 后为空才回退"其他"），不再强制枚举 */
function normDept(d: unknown): Dept {
  const s = String(d ?? '').trim();
  return (s || '其他') as Dept;
}

function normDifficulty(d: unknown): Difficulty {
  return d === '低' || d === '高' ? d : '中';
}

/** 个人负责人安全网：姓名必须能在原文中逐字找到，否则视为模型编造并丢弃（防幻觉，与联系人一致） */
function normPerson(raw: string, v: unknown): string | undefined {
  const s = String(v ?? '').trim();
  return s && raw.includes(s) ? s : undefined;
}

/** 督办来源提取（v1.3）：会议名（X会/例会/办公会…）或 人名+批示/指示，必须原文 verbatim 出现 */
function normSource(raw: string): string | undefined {
  const meeting = raw.match(/[\u4e00-\u9fa5A-Za-z0-9]{1,16}?(?:会议|例会|办公会|专题会|协调会|推进会|座谈会|晨会|周会|月会|季度会|董事会|党委会|现场会)/);
  if (meeting) return meeting[0];
  const directive = raw.match(/[一-龥]{2,4}(?:指示|批示|要求|部署)/);
  return directive ? directive[0] : undefined;
}

/** 用真实大模型拆解一段文字；失败抛异常，由调用方回退到内置演示引擎。
 *  onProgress：流式接收过程中回报已接收字数（提速体感） */
export async function parseWithLlm(
  raw: string,
  cfg: LlmConfig,
  onProgress?: (receivedChars: number, phase: 'thinking' | 'content') => void
): Promise<ParsedDraft> {
  const obj = extractJson(
    await callChat(
      [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `当前日期：${new Date().toLocaleDateString('zh-CN')}\n\n待拆解文本：\n${raw}`,
        },
      ],
      cfg,
      onProgress
    )
  );
  const draft: ParsedDraft = { contacts: [], schedules: [], projects: [], dataTasks: [], unmatchedNotes: [] };

  for (const c of (obj.contacts as Array<Record<string, unknown>> | undefined) ?? []) {
    const name = String(c.name ?? '').trim();
    const phone = String(c.phone ?? '').trim();
    const wechat = String(c.wechat ?? '').trim();
    // 安全网：phone/wechat 必须原文存在；姓名也必须能在原文找到，否则属于"模型编造"
    const phoneOk = phone && raw.includes(phone) ? phone : '';
    const wechatOk = wechat && raw.includes(wechat) ? wechat : '';
    if (name && !raw.includes(name)) {
      if (phoneOk || wechatOk) {
        draft.contacts.push({
          name: '',
          phone: phoneOk,
          wechat: wechatOk,
          company: String(c.company ?? ''),
          title: String(c.title ?? ''),
          note: '姓名未能从原文核实，请人工补录',
        });
      } else {
        draft.unmatchedNotes.push(`【联系人信息无法核实，未入库】姓名"${name}" 电话"${phone}" 微信"${wechat}"`);
      }
      continue;
    }
    draft.contacts.push({
      name,
      phone: phoneOk,
      wechat: wechatOk,
      company: String(c.company ?? ''),
      title: String(c.title ?? ''),
      note: String(c.note ?? ''),
    });
  }

  // 先收集日程；时间非法的不立刻丢弃，统一交给 repairDatetimes 修复一次
  const rawSchedules = (obj.schedules as Array<Record<string, unknown>> | undefined) ?? [];
  const badIdx: number[] = [];
  const parsed: Array<Date | null> = rawSchedules.map((s, i) => {
    const dt = new Date(String(s.datetime ?? ''));
    if (Number.isNaN(dt.getTime())) {
      badIdx.push(i);
      return null;
    }
    return dt;
  });
  if (badIdx.length > 0) {
    try {
      const repaired = await repairDatetimes(
        badIdx.map((i) => String(rawSchedules[i].datetime ?? '')),
        raw,
        cfg
      );
      badIdx.forEach((schedIdx, k) => {
        const r = repaired[k];
        if (r) {
          const dt = new Date(r);
          if (!Number.isNaN(dt.getTime())) parsed[schedIdx] = dt;
        }
      });
    } catch {
      // 修复失败保持 null，下面统一转待补充
    }
  }
  rawSchedules.forEach((s, i) => {
    const dt = parsed[i];
    if (!dt) {
      draft.unmatchedNotes.push(`【日程时间无法解析，请人工补充时间】${String(s.title ?? '')}（模型给出的时间："${String(s.datetime ?? '')}"）`);
      return;
    }
    draft.schedules.push({
      title: String(s.title ?? ''),
      datetime: dt.toISOString(),
      location: String(s.location ?? ''),
      dept: normDept(s.dept),
      person: normPerson(raw, s.person),
      spec: String(s.spec ?? ''),
      source: raw,
    });
  });

  // V7-09：日程-联系人关联必须文本有据——联系人姓名出现在日程标题/规格里才预勾选关联，
  // 杜绝"所有日程关联全部联系人"；确认卡片上仍可逐条改勾
  draft.schedules.forEach((s) => {
    const text = `${s.title}${s.spec}`;
    s.contactRefs = draft.contacts
      .map((c, ci) => ({ name: c.name, ci }))
      .filter(({ name }) => name && text.includes(name))
      .map(({ ci }) => ci);
  });

  for (const p of (obj.projects as Array<Record<string, unknown>> | undefined) ?? []) {
    draft.projects.push({
      name: String(p.name ?? ''),
      dept: normDept(p.dept),
      person: normPerson(raw, p.person),
      subtasks: (((p.subtasks as Array<Record<string, unknown>> | undefined) ?? []).map((st) => ({
        title: String(st.title ?? ''),
        ownerDept: normDept(st.ownerDept),
        ownerPerson: normPerson(raw, st.ownerPerson),
        // 联合负责部门（v1.5）：自定义部门同样保留，仅丢弃空串
        coDepts: Array.isArray(st.coDepts)
          ? (st.coDepts.map((d) => String(d).trim()).filter(Boolean) as Dept[])
          : [],
        // 阶段名：空字符串归入"未分阶段"桶，由画布上归位
        stage: String(st.stage ?? '').trim(),
        due: String(st.due ?? ''),
        status: '未开始' as TaskStatus,
        // 督办来源（v1.3）：系统从原文提取会议名/批示人，不依赖模型输出
        source: normSource(raw),
      }))),
    });
  }

  for (const t of (obj.dataTasks as Array<Record<string, unknown>> | undefined) ?? []) {
    draft.dataTasks.push({
      title: String(t.title ?? ''),
      description: String(t.description ?? ''),
      sourceFile: String(t.sourceFile ?? ''),
      dept: normDept(t.dept),
      due: String(t.due ?? ''),
      difficulty: normDifficulty(t.difficulty),
      person: normPerson(raw, t.person),
      difficultyReason: String(t.difficultyReason ?? '') || '模型未给出评级理由',
      steps: Array.isArray(t.steps) ? (t.steps as unknown[]).map(String).slice(0, 8) : [],
    });
  }

  for (const u of (obj.unmatched as unknown[] | undefined) ?? []) {
    draft.unmatchedNotes.push(String(u));
  }

  // 模型什么都没给（空 JSON / 全部空数组）时，绝不静默吞掉原文
  if (
    draft.contacts.length === 0 &&
    draft.schedules.length === 0 &&
    draft.projects.length === 0 &&
    draft.dataTasks.length === 0 &&
    draft.unmatchedNotes.length === 0
  ) {
    draft.unmatchedNotes.push(`【模型未识别出任何内容】${raw}`);
  }

  return draft;
}
