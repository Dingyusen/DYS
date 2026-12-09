import { useEffect, useRef, useState } from 'react';
import InboxSection from '@/sections/InboxSection';
import ContactsSection from '@/sections/ContactsSection';
import ScheduleSection from '@/sections/ScheduleSection';
import ProjectSection from '@/sections/ProjectSection';
import DataTasksSection from '@/sections/DataTasksSection';
import SummarySection from '@/sections/SummarySection';
import ReminderBanner, { loadReminderWindow, REMINDER_WINDOW_KEY, WINDOW_OPTIONS } from '@/sections/ReminderBanner';
import TodaySection from '@/sections/TodaySection';
import { Button } from '@/components/ui/button';
import { Inbox, Users, CalendarDays, FolderKanban, Table2, FileText, StickyNote, Trash2, Download, Upload, FileSpreadsheet, ListTodo } from 'lucide-react';
import PendingNotesSection from '@/sections/PendingNotesSection';
import { migrateAppState, validateAppState } from '@/lib/validate';
import { exportWorkbook } from '@/lib/exchange';
import type { AppState } from '@/types';

const STORAGE_KEY = 'ai-assistant-demo-v1';

/** V7-01 迁移加载：先补旧版本缺失字段（stage/coDepts 等），再深层校验。
 *  校验失败：保留原存储字符串不覆盖（返回 corrupt），由界面给出恢复入口；
 *  绝不自动用空库覆盖用户数据。 */
function resolveInitial(): { state: AppState; corruptRaw: string | null } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const { data } = migrateAppState(JSON.parse(raw));
      if (validateAppState(data) === null) return { state: data as AppState, corruptRaw: null };
      return { state: { contacts: [], schedules: [], projects: [], dataTasks: [], pendingNotes: [] }, corruptRaw: raw };
    }
  } catch {
    // JSON 都解析不了：同样保留原文，交给恢复入口
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { state: { contacts: [], schedules: [], projects: [], dataTasks: [], pendingNotes: [] }, corruptRaw: raw };
  }
  return { state: { contacts: [], schedules: [], projects: [], dataTasks: [], pendingNotes: [] }, corruptRaw: null };
}

const NAV = [
  { href: '#today', label: '今日待办', num: '00', icon: ListTodo },
  { href: '#inbox', label: '收件箱', num: '01', icon: Inbox },
  { href: '#contacts', label: '联系人库', num: '02', icon: Users },
  { href: '#schedule', label: '日程', num: '03', icon: CalendarDays },
  { href: '#projects', label: '项目流程', num: '04', icon: FolderKanban },
  { href: '#data', label: '数据任务', num: '05', icon: Table2 },
  { href: '#summary', label: '总结汇报', num: '06', icon: FileText },
  { href: '#notes', label: '待补充', num: '07', icon: StickyNote },
];

const EMPTY: AppState = { contacts: [], schedules: [], projects: [], dataTasks: [], pendingNotes: [] };

export default function Home() {
  const [init] = useState(resolveInitial);
  const [state, setState] = useState<AppState>(init.state);
  // 校验失败的原始数据：保留展示恢复入口，期间禁止一切覆盖写入
  const [corruptRaw, setCorruptRaw] = useState<string | null>(init.corruptRaw);
  const importRef = useRef<HTMLInputElement>(null);
  // 提醒提前量（v1.1）：独立 key 持久化，不进数据备份；非法值回落 30 分钟
  const [windowMin, setWindowMin] = useState(loadReminderWindow);
  const changeWindow = (v: number) => {
    setWindowMin(v);
    try {
      localStorage.setItem(REMINDER_WINDOW_KEY, String(v));
    } catch {
      // 存储不可用时仅在本次会话生效
    }
  };

  // 持久化：坏数据冻结期间不写库，保住原始内容
  useEffect(() => {
    if (corruptRaw !== null) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // 存储满/隐私模式：静默失败，不影响当前会话
    }
  }, [state, corruptRaw]);

  /** 坏数据恢复入口：导出原始 JSON 供排查 */
  const exportCorrupt = () => {
    if (!corruptRaw) return;
    const blob = new Blob([corruptRaw], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ai-assistant-原始数据-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  /** 坏数据恢复入口：确认后清空重开（用户已导出或确认放弃） */
  const resetCorrupt = () => {
    if (!window.confirm('将清空本地原始数据并重新开始（不可恢复）。建议先导出原始数据。继续？')) return;
    localStorage.removeItem(STORAGE_KEY);
    setCorruptRaw(null);
    setState(EMPTY);
  };

  /** 备份：全量数据导出为 JSON 文件，可随时导入恢复 */
  const exportBackup = () => {
    const blob = new Blob(
      [JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), data: state }, null, 2)],
      { type: 'application/json' }
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ai-assistant-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const importBackup = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as { data?: AppState } & Partial<AppState>;
        // V7-01：旧版本备份先迁移补默认字段（stage/coDepts 等），再校验
        const { data } = migrateAppState(parsed.data ?? parsed) as { data: AppState };
        // S-01 深层校验（GPT 确认）：只查数组存在拦不住元素级坏数据，校验失败拒绝整次覆盖并给出字段路径
        const invalid = validateAppState(data);
        if (invalid) {
          window.alert(`备份文件校验失败（${invalid}），已取消导入。请检查备份文件是否被手工编辑过。`);
          return;
        }
        if (
          window.confirm(
            `导入备份将覆盖当前全部数据。备份内容：联系人 ${data.contacts.length}｜日程 ${data.schedules.length}｜项目 ${data.projects.length}。继续？`
          )
        ) {
          setState({
            contacts: data.contacts,
            schedules: data.schedules,
            projects: data.projects,
            dataTasks: Array.isArray(data.dataTasks) ? data.dataTasks : [],
            pendingNotes: Array.isArray(data.pendingNotes) ? data.pendingNotes : [],
          });
        }
      } catch {
        window.alert('备份文件无法解析');
      }
    };
    reader.readAsText(file);
  };

  const counts = {
    contacts: state.contacts.length,
    schedules: state.schedules.length,
    projects: state.projects.length,
    dataTasks: state.dataTasks.length,
    pending: state.pendingNotes.filter((n) => !n.resolved).length,
  };

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {/* 左侧固定导航（桌面端） */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-52 flex-col border-r border-foreground/15 bg-background md:flex">
        <div className="border-b border-foreground/15 px-5 py-5">
          <p className="text-base font-semibold tracking-tight">AI 总助工作台</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">GM ASSISTANT · DEMO v0.1</p>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            by Kimi <span className="text-foreground/40">×</span> <span className="text-foreground/70">丁昱森</span>
          </p>
        </div>
        <nav className="flex-1 overflow-y-auto py-3" aria-label="模块导航">
          {NAV.map(({ href, label, num, icon: Icon }) => (
            <a
              key={href}
              href={href}
              className="group flex items-center gap-2.5 px-5 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-foreground hover:text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Icon className="h-4 w-4" aria-hidden />
              <span className="flex-1">{label}</span>
              <span className="font-mono text-[11px] opacity-60">{num}</span>
            </a>
          ))}
        </nav>
        <div className="border-t border-foreground/15 px-5 py-4">
          <p className="mb-2 inline-block rounded-sm bg-[#FCCF00]/70 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
            数据仅存在本浏览器
          </p>
          <p className="font-mono text-[11px] leading-relaxed text-muted-foreground">
            localStorage · 无后端
            <br />
            建议定期导出备份
          </p>
          <div className="mt-2 flex flex-wrap gap-1">
            {/* P3：Excel 工作簿导出（联系人/日程/项目子任务/数据任务 四个工作表，WPS/Excel 直接打开） */}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 font-mono text-[11px] text-muted-foreground"
              onClick={() => exportWorkbook(state)}
            >
              <FileSpreadsheet className="mr-1 h-3 w-3" /> 导出 Excel
            </Button>
            <Button variant="ghost" size="sm" className="h-7 px-2 font-mono text-[11px] text-muted-foreground" onClick={exportBackup}>
              <Download className="mr-1 h-3 w-3" /> 导出备份
            </Button>
            <Button variant="ghost" size="sm" className="h-7 px-2 font-mono text-[11px] text-muted-foreground" onClick={() => importRef.current?.click()}>
              <Upload className="mr-1 h-3 w-3" /> 导入备份
            </Button>
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="选择备份文件"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) importBackup(f);
                e.target.value = '';
              }}
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 font-mono text-[11px] text-muted-foreground"
              onClick={() => {
                if (window.confirm('清空全部数据？建议先导出备份。此操作不可撤销。')) setState(EMPTY);
              }}
            >
              <Trash2 className="mr-1 h-3 w-3" /> 清空数据
            </Button>
          </div>
        </div>
      </aside>

      {/* 移动端顶栏 */}
      <header className="sticky top-0 z-40 border-b border-foreground/15 bg-background md:hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <p className="text-sm font-semibold">
            AI 总助工作台
            <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground">by Kimi × 丁昱森</span>
          </p>
          <span className="rounded-sm bg-[#FCCF00]/70 px-1.5 py-0.5 font-mono text-[10px]">本地数据</span>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2" aria-label="模块导航">
          {NAV.map(({ href, label }) => (
            <a
              key={href}
              href={href}
              className="shrink-0 rounded-full border border-border px-3 py-1 text-xs text-muted-foreground hover:bg-foreground hover:text-background"
            >
              {label}
            </a>
          ))}
        </nav>
      </header>

      <main className="px-5 pb-24 pt-8 md:pl-60 md:pr-10 lg:pl-64">
        <div className="mx-auto max-w-5xl">
          <p className="font-mono text-xs text-muted-foreground">
            {new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}
            <span className="mx-2">·</span>
            已入库：联系人 {counts.contacts}｜日程 {counts.schedules}｜项目 {counts.projects}｜数据任务 {counts.dataTasks}｜待补充 {counts.pending}
            <label className="ml-3 inline-flex items-center gap-1">
              提醒提前量
              <select
                aria-label="提醒提前量"
                className="rounded border border-input bg-transparent px-1 py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={windowMin}
                onChange={(e) => changeWindow(Number(e.target.value))}
              >
                {WINDOW_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </p>

          <div className="mt-4 mb-2">
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">把工作原文丢进来，剩下的交给拆解。</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              粘贴一段混杂的工作安排，AI 拆出联系人、接待日程、项目子任务和数据需求，
              你逐项核查确认后入库跟踪；临近日程自动提醒，今日/本周/单项目总结一键生成。
            </p>
          </div>

          <TodaySection state={state} />
          <ReminderBanner state={state} windowMin={windowMin} />
          {corruptRaw !== null && (
            <div className="mb-4 rounded-md border border-[#D64545]/50 bg-[#D64545]/5 p-3 text-sm" role="alert">
              <p className="font-medium text-[#D64545]">
                本地数据校验未通过，已冻结写入以防覆盖（V7-01 防护）。界面当前为空，但原始数据完好保留在本机。
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                可先导出原始数据排查；确认放弃后再清空重开。期间新增内容不会被保存。
              </p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="outline" onClick={exportCorrupt}>
                  <Download className="mr-1.5 h-3.5 w-3.5" /> 导出原始数据
                </Button>
                <Button size="sm" variant="outline" onClick={resetCorrupt}>
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" /> 清空并重新开始
                </Button>
              </div>
            </div>
          )}

          <InboxSection state={state} onCommit={setState} />
          <div className="scroll-mt-24"><ContactsSection state={state} onChange={setState} /></div>
          <div className="scroll-mt-24"><ScheduleSection state={state} onChange={setState} /></div>
          <div className="scroll-mt-24"><ProjectSection state={state} onChange={setState} /></div>
          <div className="scroll-mt-24"><DataTasksSection state={state} onChange={setState} /></div>
          <div className="scroll-mt-24"><SummarySection state={state} /></div>
          <div className="scroll-mt-24"><PendingNotesSection state={state} onChange={setState} /></div>

          <footer className="mt-16 border-t border-foreground/15 pt-4 font-mono text-[11px] leading-relaxed text-muted-foreground">
            AI 总助工作台 · v0.4 — 纯前端，数据仅存本浏览器；拆解走真实大模型（你的 API Key）。
          </footer>
        </div>
      </main>
    </div>
  );
}
