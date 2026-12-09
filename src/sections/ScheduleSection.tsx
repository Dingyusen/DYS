import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { CalendarDays, Plus, Trash2, Eraser, Pencil, Download } from 'lucide-react';
import { newId, todayISO } from '@/lib/mockAi';
import { downloadText, schedulesRows, toCSV } from '@/lib/exchange';
import type { AppState, Dept, ScheduleItem } from '@/types';

const EMPTY_FORM = { title: '', datetime: '', location: '', dept: '总经办' as Dept, person: '', spec: '' };

/** ISO → datetime-local 控件的本地格式回显 */
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export default function ScheduleSection({ state, onChange }: { state: AppState; onChange: (next: AppState) => void }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [cleaning, setCleaning] = useState(false);
  const [cleanDays, setCleanDays] = useState(7);
  const [cleanOrphanContacts, setCleanOrphanContacts] = useState(false);
  const [cleanOldDataTasks, setCleanOldDataTasks] = useState(false);
  const [cleanOldProjects, setCleanOldProjects] = useState(false);
  // 入库后行内编辑：同一时刻只编辑一条日程
  const [editId, setEditId] = useState<string | null>(null);
  const items = [...state.schedules].sort((a, b) => a.datetime.localeCompare(b.datetime));

  /** v1.5 部门联想：仅保留几个常见部门 + 库里实际用过的（AI 拆解/手输的自定义部门自动成为建议），自由输入不设固定选项 */
  const deptHints = useMemo(() => {
    const common = ['总经办', '财务部', '人力部', '研发部', '市场部'];
    const used = [
      ...state.schedules.map((s) => s.dept),
      ...state.projects.flatMap((p) => [p.dept, ...p.subtasks.flatMap((st) => [st.ownerDept, ...st.coDepts])]),
    ];
    return [...new Set([...common, ...used])];
  }, [state]);

  /** 日程字段补丁（入库后行内编辑，时间改后即时转 ISO） */
  const patchSchedule = (id: string, fields: Partial<ScheduleItem>) =>
    onChange({ ...state, schedules: state.schedules.map((s) => (s.id === id ? { ...s, ...fields } : s)) });

  /** 一键清理 N 天前的日程。默认只删日程；联系人/数据任务/项目三个可选清理项
   *  互相独立勾选，确认框会列出将删除的数量。联系人只删"失去关联"的（不被剩余日程引用）。 */
  const runCleanup = () => {
    const days = Math.max(0, Math.floor(cleanDays));
    const cutoff = Date.now() - days * 86_400_000;
    const oldSchedules = state.schedules.filter((s) => new Date(s.datetime).getTime() < cutoff);
    if (oldSchedules.length === 0) {
      window.alert(`${days} 天之前没有可清理的日程`);
      return;
    }
    const remainingSchedules = state.schedules.filter((s) => !oldSchedules.includes(s));
    const remainingContactIds = new Set(remainingSchedules.flatMap((s) => s.relatedContactIds ?? []));
    const removedContactIds = new Set(oldSchedules.flatMap((s) => s.relatedContactIds ?? []));
    const orphanContactIds = new Set([...removedContactIds].filter((id) => !remainingContactIds.has(id)));

    const orphanContacts = state.contacts.filter((c) => orphanContactIds.has(c.id));
    const oldDataTasks = state.dataTasks.filter((t) => new Date(t.createdAt).getTime() < cutoff);
    const oldProjects = state.projects.filter((p) => new Date(p.createdAt).getTime() < cutoff);

    const parts = [`日程 ${oldSchedules.length} 条`];
    if (cleanOrphanContacts) parts.push(`失去日程关联的联系人 ${orphanContacts.length} 位`);
    if (cleanOldDataTasks) parts.push(`${days} 天前创建的数据任务 ${oldDataTasks.length} 项`);
    if (cleanOldProjects) parts.push(`${days} 天前创建的项目 ${oldProjects.length} 个`);

    if (!window.confirm(`将删除：${parts.join('、')}。\n此操作不可撤销，建议先导出备份。继续？`)) return;

    onChange({
      ...state,
      schedules: remainingSchedules,
      contacts: cleanOrphanContacts ? state.contacts.filter((c) => !orphanContactIds.has(c.id)) : state.contacts,
      dataTasks: cleanOldDataTasks ? state.dataTasks.filter((t) => !oldDataTasks.includes(t)) : state.dataTasks,
      projects: cleanOldProjects ? state.projects.filter((p) => !oldProjects.includes(p)) : state.projects,
    });
    setCleaning(false);
  };

  const save = () => {
    if (!form.title.trim() || !form.datetime) return;
    const item: ScheduleItem = {
      id: newId(),
      createdAt: todayISO(),
      relatedContactIds: [],
      source: '手动添加',
      ...form,
      dept: (form.dept || '其他') as Dept, // 部门留空保存时回退"其他"（校验要求非空）
      person: form.person.trim() || undefined,
      datetime: new Date(form.datetime).toISOString(),
    };
    onChange({ ...state, schedules: [...state.schedules, item] });
    setForm(EMPTY_FORM);
    setAdding(false);
  };

  const remove = (id: string) => {
    if (!window.confirm('删除该日程？')) return;
    onChange({ ...state, schedules: state.schedules.filter((s) => s.id !== id) });
  };

  return (
    <section id="schedule" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <CalendarDays className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight">日程 · 接待安排</h2>
          <span className="font-mono text-xs text-muted-foreground">03 / 按时间排序</span>
        </div>
        <div className="flex gap-2">
          {/* P3：导出 CSV（带 BOM，Excel/WPS 直接打开不乱码） */}
          <Button
            size="sm"
            variant="outline"
            aria-label="导出日程为 CSV"
            onClick={() => downloadText(`日程-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(schedulesRows(state)))}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" /> 导出
          </Button>
          <Button size="sm" variant="outline" onClick={() => setCleaning(!cleaning)} aria-expanded={cleaning}>
            <Eraser className="mr-1.5 h-3.5 w-3.5" /> 清理旧日程
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAdding(!adding)} aria-expanded={adding}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> 新增日程
          </Button>
        </div>
      </div>
      {/* v1.5 部门联想列表：仅建议、不限制，自定义名称可直接输入 */}
      <datalist id="schedule-dept-hints">
        {deptHints.map((d) => (
          <option key={d} value={d} />
        ))}
      </datalist>

      {cleaning && (
        <div className="mb-4 max-w-3xl space-y-2 rounded-md border border-border p-3">
          <label className="flex items-center gap-2 text-sm">
            删除
            <input
              type="number"
              min={0}
              aria-label="清理多少天前的日程"
              className="w-16 rounded-md border border-input bg-transparent px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              value={cleanDays}
              onChange={(e) => setCleanDays(Number(e.target.value))}
            />
            天前的日程（0 = 所有已过期）
          </label>
          <p className="font-mono text-[11px] text-muted-foreground">可选：同时清理（默认都不勾选，仅删日程）</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cleanOrphanContacts}
                onChange={(e) => setCleanOrphanContacts(e.target.checked)}
              />
              失去日程关联的联系人
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cleanOldDataTasks}
                onChange={(e) => setCleanOldDataTasks(e.target.checked)}
              />
              早于该日期的数据任务
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={cleanOldProjects}
                onChange={(e) => setCleanOldProjects(e.target.checked)}
              />
              早于该日期的项目
            </label>
          </div>
          <div className="flex gap-2 pt-1">
            <Button size="sm" onClick={runCleanup}>执行清理</Button>
            <Button size="sm" variant="ghost" onClick={() => setCleaning(false)}>取消</Button>
          </div>
        </div>
      )}

      {adding && (
        <div className="mb-4 grid max-w-3xl gap-2 rounded-md border border-border p-3 sm:grid-cols-2">
          <Input
            value={form.title}
            aria-label="新增日程 标题"
            placeholder="事项，如：接待某某公司来访"
            className="text-sm sm:col-span-2"
            onChange={(e) => setForm({ ...form, title: e.target.value })}
          />
          <label className="block">
            <span className="mb-0.5 block font-mono text-[11px] text-muted-foreground">时间</span>
            <input
              type="datetime-local"
              aria-label="新增日程 时间"
              value={form.datetime}
              className="w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              onChange={(e) => setForm({ ...form, datetime: e.target.value })}
            />
          </label>
          <Input
            value={form.location}
            aria-label="新增日程 地点"
            placeholder="地点"
            className="text-sm"
            onChange={(e) => setForm({ ...form, location: e.target.value })}
          />
          <label className="block">
            <span className="mb-0.5 block font-mono text-[11px] text-muted-foreground">部门</span>
            <Input
              aria-label="新增日程 部门"
              value={form.dept}
              placeholder="部门（可直接输入自定义）"
              list="schedule-dept-hints"
              className="no-datalist-arrow text-sm"
              onChange={(e) => setForm({ ...form, dept: e.target.value as Dept })}
            />
          </label>
          <div className="flex gap-2">
            <Input
              value={form.spec}
              aria-label="新增日程 备注"
              placeholder="备注（规格/准备事项）"
              className="flex-1 text-sm"
              onChange={(e) => setForm({ ...form, spec: e.target.value })}
            />
            <Input
              value={form.person}
              aria-label="新增日程 个人负责人"
              placeholder="个人负责人（可空）"
              className="w-36 text-sm"
              onChange={(e) => setForm({ ...form, person: e.target.value })}
            />
            <Button size="sm" onClick={save}>保存</Button>
          </div>
        </div>
      )}

      {items.length === 0 ? (
        <p className="font-mono text-sm text-muted-foreground">暂无日程 —— 拆解或手动添加。</p>
      ) : (
        <ul>
          {items.map((s) => {
            const related = state.contacts.filter((c) => s.relatedContactIds.includes(c.id));
            const editing = editId === s.id;
            return (
              <li key={s.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-border py-3">
                {editing ? (
                  <input
                    type="datetime-local"
                    aria-label={`日程 ${s.title} 时间`}
                    value={toLocalInput(s.datetime)}
                    className="w-44 shrink-0 rounded-md border border-input bg-transparent px-2 py-1 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    onChange={(e) => {
                      const d = new Date(e.target.value);
                      if (!Number.isNaN(d.getTime())) patchSchedule(s.id, { datetime: d.toISOString() });
                    }}
                  />
                ) : (
                  <time className="w-40 shrink-0 font-mono text-sm">
                    {new Date(s.datetime).toLocaleString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      weekday: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                )}
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <Input
                      value={s.title}
                      aria-label={`日程 ${s.title} 标题`}
                      className="mb-1 h-7 text-sm"
                      onChange={(e) => patchSchedule(s.id, { title: e.target.value })}
                    />
                  ) : (
                    <p className="text-sm font-medium">{s.title}</p>
                  )}
                  {editing ? (
                    <div className="flex flex-wrap gap-1.5">
                      <Input
                        value={s.location}
                        aria-label={`日程 ${s.title} 地点`}
                        placeholder="地点"
                        className="h-6 w-28 px-1 text-xs"
                        onChange={(e) => patchSchedule(s.id, { location: e.target.value })}
                      />
                      <Input
                        value={s.spec}
                        aria-label={`日程 ${s.title} 备注`}
                        placeholder="备注"
                        className="h-6 flex-1 px-1 text-xs"
                        onChange={(e) => patchSchedule(s.id, { spec: e.target.value })}
                      />
                      <Input
                        value={s.person ?? ''}
                        aria-label={`日程 ${s.title} 个人负责人`}
                        placeholder="个人（可空）"
                        className="h-6 w-24 px-1 text-xs"
                        onChange={(e) =>
                          patchSchedule(s.id, { person: e.target.value.trim() || undefined })
                        }
                      />
                      <Input
                        value={s.dept}
                        aria-label={`日程 ${s.title} 部门`}
                        placeholder="部门"
                        list="schedule-dept-hints"
                        className="no-datalist-arrow h-6 w-24 px-1 text-xs"
                        onChange={(e) => patchSchedule(s.id, { dept: e.target.value as Dept })}
                        onBlur={(e) => {
                          // 失焦时空值回退"其他"，避免空部门入库触发校验冻结
                          if (!e.target.value.trim()) patchSchedule(s.id, { dept: '其他' as Dept });
                        }}
                      />
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {s.location}｜{s.spec}
                      {related.length > 0 && (
                        <>｜联系人：{related.map((c) => `${c.name}（${c.phone}）`).join('、')}</>
                      )}
                    </p>
                  )}
                </div>
                {s.person && (
                  <span className="rounded-sm bg-[#1F2937] px-1.5 py-0.5 text-[10px] leading-none text-white">
                    {s.person}
                  </span>
                )}
                <Badge variant="outline">{s.dept}</Badge>
                <button
                  type="button"
                  onClick={() => setEditId(editing ? null : s.id)}
                  aria-label={`编辑日程 ${s.title}`}
                  aria-pressed={editing}
                  className={`transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    editing ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => remove(s.id)}
                  aria-label={`删除日程 ${s.title}`}
                  className="text-muted-foreground transition-colors hover:text-[#D64545] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
