import { useRef, useState } from 'react';
import { FolderKanban, Plus, Trash2, ChevronUp, ChevronDown, Pencil, Download, Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { newId, todayISO, DEPTS } from '@/lib/mockAi';
import { downloadText, projectsRows, toCSV } from '@/lib/exchange';
import type { AppState, TaskStatus, Dept, Project, Subtask } from '@/types';

const STATUS_CYCLE: TaskStatus[] = ['未开始', '进行中', '已完成'];

const STATUS_STYLE: Record<TaskStatus, string> = {
  未开始: 'bg-muted text-muted-foreground',
  进行中: 'bg-primary text-primary-foreground',
  已完成: 'bg-[#2F9E63] text-white',
};

// 跨部门流程可视化（P2）：每个负责部门固定一个识别色，流向与卡点一眼可见
const DEPT_COLORS: Record<Dept, string> = {
  总经办: '#5541EA',
  财务部: '#2F9E63',
  研发部: '#3B82F6',
  市场部: '#EA7317',
  测试部: '#0D9488',
  运营部: '#DB2777',
  人力部: '#7C3AED',
  业务一线: '#B45309',
  其他: '#6B7280',
};

interface Props {
  state: AppState;
  onChange: (next: AppState) => void;
}

/**
 * 项目流程：子任务以垂直流程图呈现，点击节点循环切换状态，
 * 进度条按已完成子任务比例自动计算。这就是"流程可视化 + 可编辑进度"。
 */
export default function ProjectSection({ state, onChange }: Props) {
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDept, setNewDept] = useState<Dept>('研发部');
  const [newPerson, setNewPerson] = useState(''); // 自定义牵头主体：个人姓名或部门，留空=纯部门
  const [subForms, setSubForms] = useState<Record<string, string>>({});
  // 阶段重命名：双击阶段标题进入编辑态
  const [renaming, setRenaming] = useState<{ projectId: string; stage: string } | null>(null);
  const [renameText, setRenameText] = useState('');
  // 入库后编辑态：同一时刻只编辑一个项目（编辑时禁用拖拽，避免与输入框抢手势）
  const [editId, setEditId] = useState<string | null>(null);

  /** v1.5 负责主体联想：仅几个常见部门 + 库里用过的自定义部门/个人姓名，自由输入不设固定选项（避免数据紊乱） */
  const COMMON_DEPTS = ['总经办', '财务部', '人力部', '研发部', '市场部'];
  const subjectHints: string[] = [
    ...COMMON_DEPTS,
    ...new Set(
      state.projects
        .flatMap((p) => [
          p.dept,
          ...p.subtasks.flatMap((st) => [st.ownerDept, st.ownerPerson, ...st.coDepts]),
          p.person,
        ])
        .filter((s): s is string => Boolean(s))
    ),
  ];

  /** 项目级字段补丁（入库后行内编辑） */
  const patchProject = (id: string, fields: Partial<Project>) =>
    onChange({ ...state, projects: state.projects.map((p) => (p.id === id ? { ...p, ...fields } : p)) });

  /** 子任务级字段补丁 */
  const patchSubtask = (pid: string, sid: string, fields: Partial<Subtask>) =>
    onChange({
      ...state,
      projects: state.projects.map((p) =>
        p.id !== pid
          ? p
          : { ...p, subtasks: p.subtasks.map((st) => (st.id === sid ? { ...st, ...fields } : st)) }
      ),
    });
  // 拖拽排序：同一时刻只有一条拖拽，用一个 ref 记录被拖节点在项目内的下标
  const dragIdx = useRef<{ projectId: string; index: number } | null>(null);

  /** 子任务移动（V7-04/05 重写）：
   *  - 同阶段重排（toLocal 语义 = 移除源节点后落在该阶段的第几个槽位）：
   *    越界（已在首/尾）直接 no-op——单节点列的两方向都点不动，不会把阶段挪到全局末尾；
   *  - 跨阶段（toStage 不同）：插到目标阶段最后一个节点之后，保持该阶段块在全局数组中的位置；
   *    toLocal 仅用于同阶段，跨阶段时忽略。 */
  const moveSubtask = (projectId: string, from: number, toStage: string, toLocal: number) => {
    onChange({
      ...state,
      projects: state.projects.map((p) => {
        if (p.id !== projectId) return p;
        const subs = [...p.subtasks];
        const [moved] = subs.splice(from, 1);
        if (moved.stage === toStage) {
          const count = subs.filter((st) => st.stage === toStage).length;
          if (toLocal < 0 || toLocal > count) return p; // 已在首/尾：no-op
          let seen = 0;
          let insertAt = subs.length;
          for (let k = 0; k < subs.length; k++) {
            if (subs[k].stage === toStage) {
              if (seen === toLocal) {
                insertAt = k;
                break;
              }
              seen++;
            }
          }
          subs.splice(insertAt, 0, moved);
          return { ...p, subtasks: subs };
        }
        // 跨阶段：挂到目标阶段末尾（阶段块位置不变）
        const moved2 = { ...moved, stage: toStage };
        let last = -1;
        subs.forEach((st, k) => {
          if (st.stage === toStage) last = k;
        });
        subs.splice(last + 1, 0, moved2);
        return { ...p, subtasks: subs };
      }),
    });
  };

  /** 重命名阶段：该阶段下所有子任务同步改名 */
  const renameStage = (projectId: string, oldName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    onChange({
      ...state,
      projects: state.projects.map((p) =>
        p.id !== projectId
          ? p
          : {
              ...p,
              subtasks: p.subtasks.map((st) => (st.stage === oldName ? { ...st, stage: trimmed } : st)),
            }
      ),
    });
  };

  const cycle = (projectId: string, subtaskId: string) => {
    const p = state.projects.find((x) => x.id === projectId);
    const st = p?.subtasks.find((x) => x.id === subtaskId);
    if (!p || !st) return;
    const next = STATUS_CYCLE[(STATUS_CYCLE.indexOf(st.status) + 1) % STATUS_CYCLE.length];
    // v1.3 办结反馈：标"已完成"前必须填写办理情况（周报向领导交差用）；留空则中止本次切换
    let feedback = st.feedback;
    if (next === '已完成') {
      const input = window.prompt(`办结反馈（必填，将进周报汇总）：\n「${st.title}」办理情况如何？`, st.feedback ?? '');
      if (input === null || !input.trim()) {
        window.alert('未填写办结反馈，未标记完成。');
        return;
      }
      feedback = input.trim();
    }
    const projects = state.projects.map((proj) =>
      proj.id !== projectId
        ? proj
        : {
            ...proj,
            subtasks: proj.subtasks.map((x) => (x.id !== subtaskId ? x : { ...x, status: next, feedback })),
          }
    );
    onChange({ ...state, projects });
  };

  // v1.3 一键催办：未完成任务生成催办话术并复制，行政督办日常动作
  const [urgedId, setUrgedId] = useState<string | null>(null);
  const urge = async (st: Subtask) => {
    const owner = st.ownerPerson ? `${st.ownerPerson}（${st.ownerDept}）` : st.ownerDept;
    const text =
      `【催办】${st.title}${st.source ? `（${st.source}）` : ''}：\n` +
      `责任方：${owner}${st.coDepts.length ? `，协同：${st.coDepts.join('、')}` : ''}\n` +
      `原定 ${st.due} 完成，目前「${st.status}」。请于今日下班前反馈进展。`;
    try {
      await navigator.clipboard.writeText(text);
      setUrgedId(st.id);
      setTimeout(() => setUrgedId(null), 1500);
    } catch {
      window.prompt('催办话术（复制后发给责任方）：', text);
    }
  };

  const addProject = () => {
    if (!newName.trim()) return;
    const person = newPerson.trim();
    const project: Project = {
      id: newId(),
      name: newName.trim(),
      // 个人牵头：姓名存 person；若填的恰好是部门名则归入部门；部门留空回退"其他"
      dept: (DEPTS as string[]).includes(person) ? (person as Dept) : ((newDept.trim() || '其他') as Dept),
      person: person && !(DEPTS as string[]).includes(person) ? person : undefined,
      subtasks: [],
      createdAt: todayISO(),
    };
    onChange({ ...state, projects: [...state.projects, project] });
    setNewName('');
    setNewPerson('');
    setAdding(false);
  };

  const removeProject = (id: string, name: string) => {
    if (!window.confirm(`删除项目「${name}」及其全部子任务？`)) return;
    onChange({ ...state, projects: state.projects.filter((p) => p.id !== id) });
  };

  const addSubtask = (projectId: string) => {
    const title = (subForms[projectId] ?? '').trim();
    if (!title) return;
    onChange({
      ...state,
      projects: state.projects.map((p) =>
        p.id !== projectId
          ? p
          : {
              ...p,
              subtasks: [
                ...p.subtasks,
                { id: newId(), title, ownerDept: p.dept, coDepts: [], stage: '', due: '待定', status: '未开始' as TaskStatus },
              ],
            }
      ),
    });
    setSubForms((prev) => ({ ...prev, [projectId]: '' }));
  };

  const removeSubtask = (projectId: string, subtaskId: string) => {
    onChange({
      ...state,
      projects: state.projects.map((p) =>
        p.id !== projectId ? p : { ...p, subtasks: p.subtasks.filter((st) => st.id !== subtaskId) }
      ),
    });
  };

  return (
    <section id="projects" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <FolderKanban className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight">项目流程</h2>
          <span className="font-mono text-xs text-muted-foreground">04 / 点击节点更新进度</span>
        </div>
        <div className="flex gap-2">
          {/* P3：导出项目子任务 CSV（一行一个子任务，带阶段/负责人/状态） */}
          <Button
            size="sm"
            variant="outline"
            aria-label="导出项目为 CSV"
            onClick={() => downloadText(`项目-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(projectsRows(state)))}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> 导出
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAdding(!adding)} aria-expanded={adding}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> 新增项目
          </Button>
        </div>
      </div>

      {/* 部门色例：只列出实际在用的部门 */}
      {(() => {
        const used = [...new Set(state.projects.flatMap((p) => p.subtasks.flatMap((st) => [st.ownerDept, ...st.coDepts])))];
        if (used.length === 0) return null;
        return (
          <p className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
            部门流向：
            {used.map((d) => (
              <span key={d} className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: DEPT_COLORS[d] ?? DEPT_COLORS['其他'] }} aria-hidden />
                {d}
              </span>
            ))}
            <span className="opacity-60">拖动节点跨阶段调整；双击阶段标题改名</span>
          </p>
        );
      })()}

      {adding && (
        <div className="mb-4 flex max-w-3xl gap-2 rounded-md border border-border p-3">
          <Input
            value={newName}
            aria-label="新增项目 名称"
            placeholder="项目名称"
            className="flex-1 text-sm"
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addProject()}
          />
          <Input
            aria-label="新增项目 牵头部门"
            value={newDept}
            placeholder="牵头部门（可输入自定义）"
            list="subject-hints"
            className="no-datalist-arrow w-40 text-sm"
            onChange={(e) => setNewDept(e.target.value as Dept)}
          />
          <Input
            value={newPerson}
            aria-label="新增项目 牵头人（个人或部门）"
            placeholder="牵头人（个人姓名，可空）"
            className="no-datalist-arrow w-36 text-sm"
            list="subject-hints"
            onChange={(e) => setNewPerson(e.target.value)}
          />
          <Button size="sm" onClick={addProject}>保存</Button>
        </div>
      )}

      {/* 自定义负责主体建议列表（datalist 共用） */}
      <datalist id="subject-hints">
        {subjectHints.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {state.projects.length === 0 ? (
        <p className="font-mono text-sm text-muted-foreground">暂无项目 —— 拆解或手动添加。</p>
      ) : (
        <div className="grid gap-x-12 md:grid-cols-2">
          {state.projects.map((p) => {
            const done = p.subtasks.filter((st) => st.status === '已完成').length;
            const pct = p.subtasks.length ? Math.round((done / p.subtasks.length) * 100) : 0;
            return (
              <div key={p.id} className="border-t border-border py-4">
                <div className="mb-3 flex items-baseline justify-between gap-2">
                  <p className="font-medium">
                    <Badge variant="outline" className="mr-2">{p.dept}</Badge>
                    {/* 个人牵头：中性深色姓名徽标，与部门彩色徽标区分 */}
                    {p.person && (
                      <span className="mr-1.5 rounded-sm bg-[#1F2937] px-1.5 py-0.5 text-[10px] leading-none text-white">
                        {p.person}
                      </span>
                    )}
                    {editId === p.id ? (
                      <>
                        <Input
                          value={p.name}
                          aria-label={`项目 ${p.name} 名称`}
                          className="inline-flex h-6 w-44 px-1 text-sm font-medium"
                          onChange={(e) => patchProject(p.id, { name: e.target.value })}
                        />
                        {/* V7-08：项目级牵头部门/个人也可改；v1.4 起部门可输入自定义名称 */}
                        <input
                          aria-label={`项目 ${p.name} 牵头部门`}
                          value={p.dept}
                          list="subject-hints"
                          className="no-datalist-arrow ml-1 inline-flex h-6 w-24 rounded-sm border border-input bg-background px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          onChange={(e) => patchProject(p.id, { dept: e.target.value as Dept })}
                          onBlur={(e) => {
                            // 失焦时空值回退"其他"，避免空部门入库触发校验冻结
                            if (!e.target.value.trim()) patchProject(p.id, { dept: '其他' as Dept });
                          }}
                        />
                        <input
                          value={p.person ?? ''}
                          aria-label={`项目 ${p.name} 个人牵头人`}
                          placeholder="个人（可空）"
                          list="subject-hints"
                          className="no-datalist-arrow ml-1 inline-flex h-6 w-20 rounded-sm border border-input bg-background px-1 text-xs placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                          onChange={(e) => patchProject(p.id, { person: e.target.value.trim() || undefined })}
                        />
                      </>
                    ) : (
                      p.name
                    )}
                  </p>
                  <span className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{done}/{p.subtasks.length} · {pct}%</span>
                    {/* 入库后编辑开关：名称/牵头人/子任务字段均可改 */}
                    <button
                      type="button"
                      onClick={() => setEditId(editId === p.id ? null : p.id)}
                      aria-label={`编辑项目 ${p.name}`}
                      aria-pressed={editId === p.id}
                      className={`transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        editId === p.id ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeProject(p.id, p.name)}
                      aria-label={`删除项目 ${p.name}`}
                      className="text-muted-foreground transition-colors hover:text-[#D64545] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </div>
                <Progress value={pct} className="mb-4 h-1" aria-label={`${p.name}进度 ${pct}%`} />

                {/* 阶段泳道：列 = 阶段（按首次出现顺序），"未分阶段"殿后。
                    AI 拆解时自动分阶段；未分阶段的节点可拖入任意列，或在下拉里选阶段归位 */}
                {(() => {
                  const stageOrder: string[] = [];
                  for (const st of p.subtasks) {
                    if (st.stage && !stageOrder.includes(st.stage)) stageOrder.push(st.stage);
                  }
                  const cols: Array<{ key: string; label: string }> = stageOrder.map((s) => ({ key: s, label: s }));
                  if (p.subtasks.some((st) => !st.stage)) cols.push({ key: '', label: '未分阶段' });
                  return (
                    <div className="flex gap-3 overflow-x-auto pb-1">
                      {cols.map((col) => {
                        const items = p.subtasks
                          .map((st, i) => ({ st, i }))
                          .filter(({ st }) => st.stage === col.key);
                        const doneCnt = items.filter(({ st }) => st.status === '已完成').length;
                        return (
                          <div
                            key={col.key || '__unstaged'}
                            className="min-w-[170px] flex-1 rounded-md border border-border bg-muted/30 p-2"
                          >
                            <div className="mb-2 flex items-center justify-between gap-1 border-b border-border pb-1.5">
                              {renaming?.projectId === p.id && renaming.stage === col.key ? (
                                <input
                                  autoFocus
                                  value={renameText}
                                  aria-label={`阶段名称`}
                                  className="w-24 rounded-sm border border-input bg-background px-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                  onChange={(e) => setRenameText(e.target.value)}
                                  onBlur={() => {
                                    renameStage(p.id, col.key, renameText);
                                    setRenaming(null);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      renameStage(p.id, col.key, renameText);
                                      setRenaming(null);
                                    }
                                    if (e.key === 'Escape') setRenaming(null);
                                  }}
                                />
                              ) : (
                                <button
                                  type="button"
                                  onDoubleClick={() => {
                                    setRenaming({ projectId: p.id, stage: col.key });
                                    setRenameText(col.label === '未分阶段' ? '' : col.label);
                                  }}
                                  title="双击改名"
                                  className={`truncate text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                                    col.key === '' ? 'italic text-muted-foreground' : ''
                                  }`}
                                >
                                  {col.label}
                                </button>
                              )}
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {doneCnt}/{items.length}
                              </span>
                            </div>
                            <ol className="relative">
                              {items.map(({ st, i }, li) => {
                                // V7-04：li 是阶段内局部下标——首尾禁用/箭头都按阶段内判断，
                                // 不能用全局下标（单节点列曾因此整列换位）
                                const last = li === items.length - 1;
                                return (
                                  <li
                                    key={st.id}
                                    draggable={editId !== p.id}
                                    onDragStart={(e) => {
                                      dragIdx.current = { projectId: p.id, index: i };
                                      e.dataTransfer.effectAllowed = 'move';
                                    }}
                                    onDragOver={(e) => e.preventDefault()}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      const drag = dragIdx.current;
                                      if (drag && drag.projectId === p.id) {
                                        const from = drag.index;
                                        // V7-05：拖放语义 = 插到目标节点之前；拖到自身为 no-op
                                        if (p.subtasks[from]?.id !== st.id) {
                                          if (p.subtasks[from]?.stage === col.key) {
                                            // 同阶段：目标在"移除源节点之后"的局部下标，天然处理前拖/后拖
                                            const targetLocal = p.subtasks
                                              .filter((s, k) => s.stage === col.key && k !== from)
                                              .findIndex((s) => s.id === st.id);
                                            moveSubtask(p.id, from, col.key, targetLocal);
                                          } else {
                                            // 跨阶段：挂到目标阶段末尾（阶段块位置不变）
                                            moveSubtask(p.id, from, col.key, 0);
                                          }
                                        }
                                      }
                                      dragIdx.current = null;
                                    }}
                                    onDragEnd={() => {
                                      dragIdx.current = null;
                                    }}
                                    className="group relative flex gap-3 pb-4 last:pb-0"
                                    aria-label={`子任务 ${st.title}（可拖拽调整阶段与顺序）`}
                                  >
                                    {!last && (
                                      <span className="absolute left-[9px] top-5 h-[calc(100%-14px)] w-px bg-border" aria-hidden />
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => cycle(p.id, st.id)}
                                      aria-label={`${st.title}，当前状态${st.status}，点击切换`}
                                      className="group relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-background ring-1 ring-border transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                    >
                                      <span
                                        className={`h-2.5 w-2.5 rounded-full transition-colors ${STATUS_STYLE[st.status]}`}
                                        aria-hidden
                                      />
                                    </button>
                                    <div className="min-w-0 flex-1 -translate-y-0.5">
                                      {/* 编辑态：标题行内可改；否则纯展示（已完成划线） */}
                                      {editId === p.id ? (
                                        <Input
                                          value={st.title}
                                          aria-label={`子任务 ${st.title} 标题`}
                                          className="mb-1 h-6 px-1 text-sm"
                                          onChange={(e) => patchSubtask(p.id, st.id, { title: e.target.value })}
                                        />
                                      ) : (
                                        <p className={`text-sm ${st.status === '已完成' ? 'text-muted-foreground line-through' : 'font-medium'}`}>
                                          {st.title}
                                        </p>
                                      )}
                                      {/* 办结反馈（v1.3）：完成时填写的办理情况，随节点展示 */}
                                      {st.status === '已完成' && st.feedback && (
                                        <p className="mt-0.5 text-[11px] leading-snug text-[#2F9E63]">办理：{st.feedback}</p>
                                      )}
                                      <p className="flex flex-wrap items-center gap-x-2 font-mono text-xs text-muted-foreground">
                                        {/* 牵头部门着色：跨部门流向与卡点识别 */}
                                        {editId === p.id ? (
                                          <input
                                            aria-label={`子任务 ${st.title} 牵头部门`}
                                            value={st.ownerDept}
                                            list="subject-hints"
                                            className="no-datalist-arrow w-20 rounded-sm border border-input bg-background px-0.5 text-[10px] leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                            onChange={(e) => patchSubtask(p.id, st.id, { ownerDept: e.target.value as Dept })}
                                            onBlur={(e) => {
                                              // 失焦时空值回退"其他"（校验要求非空），输入过程允许清空重打
                                              if (!e.target.value.trim()) patchSubtask(p.id, st.id, { ownerDept: '其他' as Dept });
                                            }}
                                          />
                                        ) : (
                                          <span
                                            className="rounded-sm px-1 py-px text-[10px] leading-none text-white"
                                            style={{ backgroundColor: DEPT_COLORS[st.ownerDept] ?? DEPT_COLORS['其他'] }}
                                          >
                                            {st.ownerDept}
                                          </span>
                                        )}
                                        {/* 个人牵头人：深色姓名徽标（个人/个人+部门/部门+部门均可表达） */}
                                        {editId === p.id ? (
                                          <input
                                            value={st.ownerPerson ?? ''}
                                            aria-label={`子任务 ${st.title} 个人负责人`}
                                            placeholder="个人（可空）"
                                            list="subject-hints"
                                            className="no-datalist-arrow w-20 rounded-sm border border-input bg-background px-0.5 text-[10px] leading-none placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                            onChange={(e) =>
                                              patchSubtask(p.id, st.id, { ownerPerson: e.target.value.trim() || undefined })
                                            }
                                          />
                                        ) : (
                                          st.ownerPerson && (
                                            <span className="rounded-sm bg-[#1F2937] px-1 py-px text-[10px] leading-none text-white">
                                              {st.ownerPerson}
                                            </span>
                                          )
                                        )}
                                        {/* 联合负责部门徽标：多部门协作任务一目了然 */}
                                        {st.coDepts.map((cd) => (
                                          <span
                                            key={cd}
                                            className="rounded-sm border px-1 py-px text-[10px] leading-none"
                                            style={{
                                              borderColor: DEPT_COLORS[cd] ?? DEPT_COLORS['其他'],
                                              color: DEPT_COLORS[cd] ?? DEPT_COLORS['其他'],
                                            }}
                                          >
                                            +{cd}
                                          </span>
                                        ))}
                                        {editId === p.id ? (
                                          <input
                                            value={st.due}
                                            aria-label={`子任务 ${st.title} 截止时间`}
                                            className="w-14 rounded-sm border border-input bg-background px-0.5 text-[10px] leading-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                            onChange={(e) => patchSubtask(p.id, st.id, { due: e.target.value })}
                                          />
                                        ) : (
                                          <span>{st.due}</span>
                                        )}
                                        {/* 督办来源（v1.3）：会议/批示留痕，非编辑态徽标展示 */}
                                        {editId === p.id ? (
                                          <input
                                            value={st.source ?? ''}
                                            aria-label={`子任务 ${st.title} 来源`}
                                            placeholder="来源（可空）"
                                            className="w-20 rounded-sm border border-input bg-background px-0.5 text-[10px] leading-none placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                            onChange={(e) => patchSubtask(p.id, st.id, { source: e.target.value.trim() || undefined })}
                                          />
                                        ) : (
                                          st.source && (
                                            <span className="rounded-sm bg-[#FCCF00]/40 px-1 py-px text-[10px] leading-none text-foreground/80">
                                              {st.source}
                                            </span>
                                          )
                                        )}
                                        <span className={st.status === '进行中' ? 'text-primary' : ''}>{st.status}</span>
                                        {/* 调阶段：下拉直达任意列，移动端比拖拽更顺手 */}
                                        <select
                                          aria-label={`子任务 ${st.title} 所属阶段`}
                                          value={st.stage}
                                          className="rounded-sm border border-input bg-background px-0.5 text-[10px] leading-none text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                          onChange={(e) => moveSubtask(p.id, i, e.target.value, 999)}
                                        >
                                          <option value="">未分阶段</option>
                                          {stageOrder.map((s) => (
                                            <option key={s} value={s}>{s}</option>
                                          ))}
                                        </select>
                                      </p>
                                    </div>
                                    {/* 一键催办（v1.3）：未完成任务复制催办话术 */}
                                    {st.status !== '已完成' && (
                                      <button
                                        type="button"
                                        onClick={() => void urge(st)}
                                        aria-label={`催办 ${st.title}`}
                                        className="self-start text-muted-foreground transition-colors hover:text-[#C2410C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                        title="复制催办话术"
                                      >
                                        <Megaphone className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    {urgedId === st.id && (
                                      <span className="self-start font-mono text-[10px] text-[#2F9E63]">已复制</span>
                                    )}
                                    {/* 排序：箭头按钮全平台可用（移动端无 HTML5 拖拽）；桌面端也可直接拖节点 */}
                                    <span className="flex flex-col opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                                      <button
                                        type="button"
                                        aria-label={`子任务 ${st.title} 上移`}
                                        disabled={li === 0}
                                        onClick={() => moveSubtask(p.id, i, col.key, li - 1)}
                                        className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                                      >
                                        <ChevronUp className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        aria-label={`子任务 ${st.title} 下移`}
                                        disabled={last}
                                        onClick={() => moveSubtask(p.id, i, col.key, li + 1)}
                                        className="text-muted-foreground hover:text-foreground disabled:opacity-30"
                                      >
                                        <ChevronDown className="h-3 w-3" />
                                      </button>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeSubtask(p.id, st.id)}
                                      aria-label={`删除子任务 ${st.title}`}
                                      className="text-muted-foreground/60 transition-colors hover:text-[#D64545] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ol>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {/* 添加子任务 */}
                <div className="mt-3 flex gap-2 pl-8">
                  <Input
                    value={subForms[p.id] ?? ''}
                    aria-label={`给项目 ${p.name} 添加子任务`}
                    placeholder="添加子任务，回车保存"
                    className="h-8 flex-1 text-sm"
                    onChange={(e) => setSubForms((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && addSubtask(p.id)}
                  />
                  <Button size="sm" variant="ghost" className="h-8" onClick={() => addSubtask(p.id)} aria-label={`添加子任务到 ${p.name}`}>
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
