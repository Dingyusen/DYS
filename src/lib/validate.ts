// AppState 深层运行时校验（GPT 审查 S-01 修复；V7-03 补全全部渲染字段）
// 导入备份与 localStorage 恢复共用这个校验器：坏结构在进入渲染路径之前就拒绝，
// 返回 null 表示通过，否则返回出错的字段路径（如 "projects[0].subtasks"）。
// 覆盖 GPT 实测的崩溃矩阵：元素为 null/对象、subtasks/steps 非数组、
// relatedContactIds 为字符串（includes 误关联）、datetime 不可解析、枚举越界、
// 直接渲染的字段为对象值（location/spec/due/description/result 等）。

const SUBTASK_STATUS = new Set(['未开始', '进行中', '已完成']);
const DIFFICULTY = new Set(['低', '中', '高']);
const DATA_STATUS = new Set(['待授权', '处理中', '已完成']);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

function checkEnum(v: unknown, allowed: Set<string>, path: string): string | null {
  return isStr(v) && allowed.has(v) ? null : `${path} 的取值非法（应为 ${[...allowed].join('/')}）`;
}

export function validateAppState(raw: unknown): string | null {
  if (!isObj(raw)) return '根节点必须是对象';

  const arr = (key: 'contacts' | 'schedules' | 'projects' | 'dataTasks' | 'pendingNotes'): unknown[] | null =>
    Array.isArray(raw[key]) ? (raw[key] as unknown[]) : null;

  const contacts = arr('contacts');
  const schedules = arr('schedules');
  const projects = arr('projects');
  const dataTasks = arr('dataTasks');
  const pendingNotes = arr('pendingNotes');
  if (!contacts || !schedules || !projects) return 'contacts/schedules/projects 必须是数组';
  if (dataTasks === null || pendingNotes === null) return 'dataTasks/pendingNotes 缺失或不是数组';

  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    if (!isObj(c)) return `contacts[${i}] 必须是对象`;
    for (const f of ['id', 'name', 'phone', 'wechat', 'company', 'title', 'note', 'createdAt'] as const) {
      if (!isStr(c[f])) return `contacts[${i}].${f} 必须是字符串`;
    }
  }

  for (let i = 0; i < schedules.length; i++) {
    const s = schedules[i];
    if (!isObj(s)) return `schedules[${i}] 必须是对象`;
    if (!isStr(s.id) || !isStr(s.title)) return `schedules[${i}].id/title 必须是字符串`;
    // 直接渲染的字段必须是字符串（V7-03：对象值会在 JSX 触发"对象不可作为 React 子节点"崩溃）
    for (const f of ['location', 'spec', 'source', 'createdAt'] as const) {
      if (!isStr(s[f])) return `schedules[${i}].${f} 必须是字符串`;
    }
    // 个人负责人为可选字段：出现时必须是字符串
    if (s.person !== undefined && !isStr(s.person)) return `schedules[${i}].person 必须是字符串`;
    if (!isStr(s.datetime) || Number.isNaN(new Date(s.datetime).getTime()))
      return `schedules[${i}].datetime 不是可解析的时间`;
    const rc = s.relatedContactIds;
    if (!Array.isArray(rc) || rc.some((x) => !isStr(x)))
      return `schedules[${i}].relatedContactIds 必须是字符串数组（字符串会被当成子串误关联联系人）`;
    // v1.5：日程部门同步放开自由文本（与项目/子任务一致），只需非空字符串
    if (s.dept !== undefined && (!isStr(s.dept) || !s.dept.trim()))
      return `schedules[${i}].dept 必须是非空字符串`;
  }

  for (let i = 0; i < projects.length; i++) {
    const p = projects[i];
    if (!isObj(p)) return `projects[${i}] 必须是对象`;
    if (!isStr(p.id) || !isStr(p.name)) return `projects[${i}].id/name 必须是字符串`;
    if (p.dept !== undefined) {
      // v1.4：项目/子任务牵头部门放开为自由文本（自定义部门），只需非空字符串
      if (!isStr(p.dept) || !p.dept.trim()) return `projects[${i}].dept 必须是非空字符串`;
    }
    if (!Array.isArray(p.subtasks)) return `projects[${i}].subtasks 必须是数组`;
    for (let j = 0; j < (p.subtasks as unknown[]).length; j++) {
      const st = (p.subtasks as unknown[])[j];
      if (!isObj(st)) return `projects[${i}].subtasks[${j}] 必须是对象`;
      if (!isStr(st.id) || !isStr(st.title)) return `projects[${i}].subtasks[${j}].id/title 必须是字符串`;
      // 直接渲染字段（V7-03）
      if (!isStr(st.due)) return `projects[${i}].subtasks[${j}].due 必须是字符串`;
      // 阶段泳道字段：stage 必须是字符串（空串=未分阶段）
      if (!isStr(st.stage)) return `projects[${i}].subtasks[${j}].stage 必须是字符串`;
      // 个人牵头人可选：出现时必须是字符串
      if (st.ownerPerson !== undefined && !isStr(st.ownerPerson))
        return `projects[${i}].subtasks[${j}].ownerPerson 必须是字符串`;
      // 督办来源/办结反馈可选：出现时必须是字符串（v1.3）
      if (st.source !== undefined && !isStr(st.source))
        return `projects[${i}].subtasks[${j}].source 必须是字符串`;
      if (st.feedback !== undefined && !isStr(st.feedback))
        return `projects[${i}].subtasks[${j}].feedback 必须是字符串`;
      // coDepts 必填（旧数据经 migrateAppState 补默认值后进入校验）；v1.5 放开为自由文本数组
      if (!Array.isArray(st.coDepts) || (st.coDepts as unknown[]).some((d) => !isStr(d) || !d.trim()))
        return `projects[${i}].subtasks[${j}].coDepts 必须是非空字符串数组`;
      // v1.4：牵头部门放开自由文本（自定义部门可输入保存），只需非空字符串；色标渲染处均有"其他"色兜底
      if (!isStr(st.ownerDept) || !st.ownerDept.trim()) return `projects[${i}].subtasks[${j}].ownerDept 必须是非空字符串`;
      const err = st.status !== undefined ? checkEnum(st.status, SUBTASK_STATUS, `projects[${i}].subtasks[${j}].status`) : null;
      if (err) return err;
    }
  }

  for (let i = 0; i < dataTasks.length; i++) {
    const t = dataTasks[i];
    if (!isObj(t)) return `dataTasks[${i}] 必须是对象`;
    if (!isStr(t.id) || !isStr(t.title)) return `dataTasks[${i}].id/title 必须是字符串`;
    // 直接渲染字段（V7-03）：description/difficultyReason/result/sourceFile/due
    for (const f of ['description', 'sourceFile', 'due', 'difficultyReason', 'result', 'createdAt'] as const) {
      if (!isStr(t[f])) return `dataTasks[${i}].${f} 必须是字符串`;
    }
    // 个人负责人为可选字段：出现时必须是字符串
    if (t.person !== undefined && !isStr(t.person)) return `dataTasks[${i}].person 必须是字符串`;
    if (!Array.isArray(t.steps) || (t.steps as unknown[]).some((x) => !isStr(x)))
      return `dataTasks[${i}].steps 必须是字符串数组`;
    const err = t.status !== undefined ? checkEnum(t.status, DATA_STATUS, `dataTasks[${i}].status`) : null;
    if (err) return err;
    const derr = t.difficulty !== undefined ? checkEnum(t.difficulty, DIFFICULTY, `dataTasks[${i}].difficulty`) : null;
    if (derr) return derr;
  }

  for (let i = 0; i < pendingNotes.length; i++) {
    const n = pendingNotes[i];
    if (!isObj(n) || !isStr(n.id) || !isStr(n.text)) return `pendingNotes[${i}] 必须是含 id/text 的对象`;
  }

  return null;
}

/** 版本迁移（V7-01）：为旧版本缺失的新字段补默认值，只动"缺失"，不改类型错误。
 *  返回克隆后的数据（不修改入参）；迁移过的数据仍需通过 validateAppState 才算可用。
 *  覆盖：v0.6 前的 subtasks 无 stage/coDepts；早期 dataTasks/schedules 缺后续版本新增的字符串字段。 */
export function migrateAppState(raw: unknown): { data: unknown; migrated: boolean } {
  if (!isObj(raw)) return { data: raw, migrated: false };
  const clone: Record<string, unknown> = { ...raw };
  let migrated = false;

  const fillStr = (obj: Record<string, unknown>, key: string) => {
    if (obj[key] === undefined) {
      obj[key] = '';
      migrated = true;
    }
  };

  if (Array.isArray(clone.projects)) {
    clone.projects = clone.projects.map((p) => {
      if (!isObj(p)) return p;
      const np = { ...p };
      if (Array.isArray(np.subtasks)) {
        np.subtasks = (np.subtasks as unknown[]).map((st) => {
          if (!isObj(st)) return st;
          const nst = { ...st };
          if (nst.stage === undefined) {
            nst.stage = '';
            migrated = true;
          }
          if (nst.coDepts === undefined) {
            nst.coDepts = [];
            migrated = true;
          }
          return nst;
        });
      }
      return np;
    });
  }

  if (Array.isArray(clone.schedules)) {
    clone.schedules = clone.schedules.map((s) => {
      if (!isObj(s)) return s;
      const ns = { ...s };
      fillStr(ns, 'location');
      fillStr(ns, 'spec');
      if (ns.relatedContactIds === undefined) {
        ns.relatedContactIds = [];
        migrated = true;
      }
      return ns;
    });
  }

  if (Array.isArray(clone.dataTasks)) {
    clone.dataTasks = clone.dataTasks.map((t) => {
      if (!isObj(t)) return t;
      const nt = { ...t };
      for (const f of ['description', 'sourceFile', 'due', 'difficultyReason', 'result']) fillStr(nt, f);
      if (nt.steps === undefined) {
        nt.steps = [];
        migrated = true;
      }
      return nt;
    });
  }

  return { data: clone, migrated };
}
