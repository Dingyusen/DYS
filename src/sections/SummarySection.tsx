import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FileText, ClipboardCopy, ClipboardCheck } from 'lucide-react';
import type { AppState, Project } from '@/types';
import { StatusDonut, ProjectProgress, WeekScheduleBars, StageStackedBars, StatChips } from './SummaryCharts';

type Tab = 'daily' | 'weekly' | 'project';

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });

function projectLines(p: Project, indent = ''): string[] {
  const done = p.subtasks.filter((st) => st.status === '已完成').length;
  const pct = p.subtasks.length ? Math.round((done / p.subtasks.length) * 100) : 0;
  const lines = [`${indent}- ${p.name}（${p.dept}）：进度 ${pct}%（${done}/${p.subtasks.length}）`];
  const ongoing = p.subtasks.filter((st) => st.status === '进行中');
  const todo = p.subtasks.filter((st) => st.status === '未开始');
  if (ongoing.length) lines.push(`${indent}  进行中：${ongoing.map((st) => st.title).join('、')}`);
  if (todo.length)
    lines.push(
      `${indent}  待推进：${todo
        .map((st) => `${st.title}（${st.ownerDept}，${st.due}${st.source ? `，${st.source}` : ''}）`)
        .join('、')}`
    );
  // 已完成且填了办结反馈的节点：反馈随节点上交（v1.3 督办闭环）
  const reported = p.subtasks.filter((st) => st.status === '已完成' && st.feedback);
  if (reported.length)
    lines.push(`${indent}  办结反馈：${reported.map((st) => `${st.title}——${st.feedback}`).join('；')}`);
  return lines;
}

/** 总结汇报：今日 / 本周 / 单项目 三视图，模板化生成（正式版可由大模型润色） */
export default function SummarySection({ state }: { state: AppState }) {
  const [tab, setTab] = useState<Tab>('daily');
  const [projectId, setProjectId] = useState('');
  const [copied, setCopied] = useState(false);
  // 独立时间触发源（GPT B-02）：跨午夜/跨周后汇报日期与范围自动重算。
  // 30 秒轮询 + 页面从后台恢复时立即刷新；只驱动渲染，不做密集计算
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const timer = setInterval(tick, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const summary = useMemo(() => {
    if (tab === 'project') {
      const p = state.projects.find((x) => x.id === projectId) ?? state.projects[0];
      if (!p) return '【项目进展】暂无在管项目';
      const lines: string[] = [`【项目进展】${p.name}（${p.dept}）`, ''];
      lines.push(...projectLines(p));
      const done = p.subtasks.filter((st) => st.status === '已完成');
      if (done.length) lines.push('', `已完成节点：${done.map((st) => st.title).join('、')}`);
      const stuck = p.subtasks.filter((st) => st.status === '未开始');
      // GPT B-03：全部未启动时也必须提示风险，措辞区分"整个项目未启动"与"部分未启动"
      if (stuck.length) {
        const wording =
          stuck.length === p.subtasks.length
            ? `需要关注：整个项目尚未启动（全部 ${stuck.length} 个子任务待推进）`
            : `需要关注：${stuck.length} 个子任务尚未启动（${stuck.map((st) => `${st.title}/${st.ownerDept}`).join('、')}）`;
        lines.push('', wording);
      }
      return lines.join('\n');
    }

    const now = new Date(clock);
    const lines: string[] = [];

    if (tab === 'daily') {
      lines.push(`【每日总结】${now.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}`, '');
      const dayStart = new Date(now);
      dayStart.setHours(0, 0, 0, 0);
      // GPT B-01：必须有次日零点上界，否则"今日"吞掉所有未来日程（如 11/24 汇报混入 12/2）
      const nextDayStart = new Date(dayStart);
      nextDayStart.setDate(nextDayStart.getDate() + 1); // 本地日历加一天（setDate 自动处理夏令时，勿用 +24h）
      const upcoming = state.schedules
        .filter((s) => {
          const d = new Date(s.datetime);
          return d >= dayStart && d < nextDayStart;
        })
        .sort((a, b) => a.datetime.localeCompare(b.datetime));
      lines.push('一、日程与接待');
      lines.push(
        upcoming.length
          ? upcoming.map((s) => `- ${s.title}：${fmt(s.datetime)}，${s.location}（${s.spec}）`).join('\n')
          : '- 今日无待办日程'
      );
    } else {
      // 本周：周一 00:00 至下周周一 00:00
      const monday = new Date(now);
      monday.setHours(0, 0, 0, 0);
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      const nextMonday = new Date(monday);
      nextMonday.setDate(nextMonday.getDate() + 7);
      const inWeek = state.schedules
        .filter((s) => {
          const d = new Date(s.datetime);
          return d >= monday && d < nextMonday;
        })
        .sort((a, b) => a.datetime.localeCompare(b.datetime));
      lines.push(
        `【本周总结】${monday.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })} ~ ${new Date(nextMonday.getTime() - 1).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' })}`,
        ''
      );
      lines.push('一、本周日程');
      lines.push(
        inWeek.length
          ? inWeek.map((s) => `- ${s.title}：${fmt(s.datetime)}，${s.location}（${s.spec}）`).join('\n')
          : '- 本周无日程'
      );
    }

    lines.push('', '二、项目进展');
    lines.push(state.projects.length ? state.projects.map((p) => projectLines(p).join('\n')).join('\n') : '- 暂无在管项目');

    lines.push('', '三、数据处理');
    lines.push(
      state.dataTasks.length
        ? state.dataTasks
            .map((t) => `- ${t.title}（难度${t.difficulty}）：${t.status === '已完成' ? '已完成，结果已出具' : `待处理（${t.status}）`}`)
            .join('\n')
        : '- 暂无数据任务'
    );

    if (tab === 'weekly') {
      const unresolved = state.pendingNotes.filter((n) => !n.resolved);
      lines.push('', '四、遗留待补充');
      lines.push(unresolved.length ? unresolved.map((n) => `- ${n.text}`).join('\n') : '- 无');
    }

    const attention: string[] = [];
    for (const p of state.projects) {
      const stuck = p.subtasks.filter((st) => st.status === '未开始');
      // GPT B-03：全部未启动同样提示，措辞区分
      if (stuck.length) {
        attention.push(
          stuck.length === p.subtasks.length
            ? `${p.name} 尚未启动（全部 ${stuck.length} 个子任务未开始）`
            : `${p.name} 尚有 ${stuck.length} 个子任务未启动`
        );
      }
    }
    for (const t of state.dataTasks) {
      if (t.status === '待授权') attention.push(`数据任务「${t.title}」等待你授权`);
    }
    lines.push('', tab === 'daily' ? '四、需要总经理关注' : '五、需要总经理关注');
    lines.push(attention.length ? attention.map((a) => `- ${a}`).join('\n') : '- 暂无');

    return lines.join('\n');
  }, [state, tab, projectId, clock]);

  // —— 图表数据（v1.0 可视化）——
  const selProject = tab === 'project' ? (state.projects.find((x) => x.id === projectId) ?? state.projects[0]) : undefined;

  // 今日/本周日程区间的统一计算（与文字版口径一致：今日=[0点,次日0点)；本周=[周一,下周一)）
  const range = useMemo(() => {
    if (tab === 'project') return null;
    const now = new Date(clock);
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    if (tab === 'daily') {
      const next = new Date(dayStart);
      next.setDate(next.getDate() + 1);
      return { from: dayStart, to: next };
    }
    const monday = new Date(dayStart);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const nextMonday = new Date(monday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    return { from: monday, to: nextMonday, monday };
  }, [tab, clock]);

  const rangeScheduleCount = range
    ? state.schedules.filter((s) => {
        const d = new Date(s.datetime);
        return d >= range.from && d < range.to;
      }).length
    : 0;

  const unstartedCount = state.projects.reduce((a, p) => a + p.subtasks.filter((st) => st.status === '未开始').length, 0);
  const authPendingCount = state.dataTasks.filter((t) => t.status === '待授权').length;

  const stats = selProject
    ? [
        { label: '子任务总数', value: selProject.subtasks.length },
        { label: '已完成', value: selProject.subtasks.filter((st) => st.status === '已完成').length },
        { label: '进行中', value: selProject.subtasks.filter((st) => st.status === '进行中').length },
        { label: '未启动', value: selProject.subtasks.filter((st) => st.status === '未开始').length, warn: true },
      ]
    : [
        { label: tab === 'daily' ? '今日日程' : '本周日程', value: rangeScheduleCount },
        { label: '在管项目', value: state.projects.length },
        { label: '未启动子任务', value: unstartedCount, warn: true },
        { label: '待授权数据任务', value: authPendingCount, warn: true },
      ];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('复制总结：', summary);
    }
  };

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'daily', label: '今日' },
    { key: 'weekly', label: '本周' },
    { key: 'project', label: '单项目' },
  ];

  return (
    <section id="summary" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-baseline gap-3">
        <FileText className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
        <h2 className="text-lg font-semibold tracking-tight">总结汇报</h2>
        <span className="font-mono text-xs text-muted-foreground">06 / 今日 · 本周 · 项目</span>
      </div>

      <div className="max-w-3xl">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div className="flex gap-1" role="tablist" aria-label="总结视图">
            {tabs.map((t) => (
              <button
                key={t.key}
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                  tab === t.key ? 'border-foreground bg-foreground text-background' : 'border-border text-muted-foreground hover:bg-foreground/5'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === 'project' && (
            <select
              aria-label="选择项目"
              className="rounded-md border border-input bg-transparent px-2 py-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              value={state.projects.find((p) => p.id === projectId) ? projectId : (state.projects[0]?.id ?? '')}
              onChange={(e) => setProjectId(e.target.value)}
            >
              {state.projects.length === 0 && <option value="">暂无项目</option>}
              {state.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <Button size="sm" variant="outline" onClick={copy} className="ml-auto">
            {copied ? <ClipboardCheck className="mr-1.5 h-3.5 w-3.5 text-[#2F9E63]" /> : <ClipboardCopy className="mr-1.5 h-3.5 w-3.5" />}
            {copied ? '已复制' : '复制总结'}
          </Button>
        </div>
        <div className="mb-3 space-y-3">
          <StatChips stats={stats} />
          {selProject ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <StageStackedBars project={selProject} title="各阶段推进情况" />
              <StatusDonut projects={[selProject]} title="子任务状态分布" />
            </div>
          ) : (
            <>
              {tab === 'weekly' && range?.monday && (
                <WeekScheduleBars schedules={state.schedules} monday={range.monday} title="本周日程按天分布" />
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <StatusDonut projects={state.projects} title="全部子任务状态分布" />
                <ProjectProgress projects={state.projects} title="各项目完成度" />
              </div>
            </>
          )}
        </div>
        <pre className="whitespace-pre-wrap rounded-md border border-border bg-background p-4 font-mono text-xs leading-relaxed">
          {summary}
        </pre>
      </div>
    </section>
  );
}
