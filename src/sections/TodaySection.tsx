import { useEffect, useMemo, useState } from 'react';
import { ListTodo, CalendarDays, FolderKanban, Table2 } from 'lucide-react';
import type { AppState } from '@/types';

const pad = (n: number) => String(n).padStart(2, '0');
const todayStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeFmt = (iso: string) =>
  new Date(iso).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });

/** 今日待办（v1.1）：聚合今日日程 + 今日到期/已逾期的项目子任务 + 数据任务。
 *  口径与总结汇报一致：今日=[本地0点,次日0点)；due 按 YYYY-MM-DD 字符串比较。 */
export default function TodaySection({ state }: { state: AppState }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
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

  const data = useMemo(() => {
    const nowD = new Date(now);
    const t0 = new Date(nowD);
    t0.setHours(0, 0, 0, 0);
    const t1 = new Date(t0);
    t1.setDate(t1.getDate() + 1);
    const today = todayStr(nowD);

    const schedules = state.schedules
      .filter((s) => {
        const d = new Date(s.datetime);
        return d >= t0 && d < t1;
      })
      .sort((a, b) => a.datetime.localeCompare(b.datetime));

    const tasks: Array<{ key: string; project: string; title: string; owner: string; due: string; overdue: boolean }> = [];
    for (const p of state.projects)
      for (const st of p.subtasks) {
        if (st.status === '已完成' || !st.due) continue;
        if (st.due <= today)
          tasks.push({
            key: `${p.id}/${st.id}`,
            project: p.name,
            title: st.title,
            owner: st.ownerPerson || st.ownerDept,
            due: st.due,
            overdue: st.due < today,
          });
      }
    tasks.sort((a, b) => a.due.localeCompare(b.due));

    const dataTasks = state.dataTasks
      .filter((t) => t.status !== '已完成' && t.due && t.due <= today)
      .map((t) => ({ key: t.id, title: t.title, status: t.status, overdue: (t.due as string) < today }));

    return { schedules, tasks, dataTasks };
  }, [state, now]);

  const total = data.schedules.length + data.tasks.length + data.dataTasks.length;
  // 三项全空时不占位（页面保持干净）
  if (total === 0) return null;

  const overdueBadge = (text: string) => (
    <span className="rounded-sm bg-[#D64545]/10 px-1 py-0.5 font-mono text-[10px] text-[#D64545]">{text}</span>
  );
  const todayBadge = <span className="rounded-sm bg-[#FCCF00]/40 px-1 py-0.5 font-mono text-[10px]">今日</span>;

  return (
    <section id="today" className="mb-4 scroll-mt-24 rounded-md border border-primary/30 bg-primary/5 p-3">
      <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <ListTodo className="h-4 w-4 text-primary" aria-hidden />
        今日待办
        <span className="font-mono text-xs font-normal text-muted-foreground">共 {total} 项</span>
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <CalendarDays className="h-3 w-3" aria-hidden /> 今日日程（{data.schedules.length}）
          </p>
          <ul className="space-y-1">
            {data.schedules.length === 0 && <li className="text-xs text-muted-foreground/70">无</li>}
            {data.schedules.map((s) => {
              const past = new Date(s.datetime).getTime() < now;
              return (
                <li key={s.id} className={`text-xs ${past ? 'text-muted-foreground/60 line-through' : ''}`}>
                  <span className="font-mono">{timeFmt(s.datetime)}</span> {s.title}
                  <span className="text-muted-foreground"> · {s.location}</span>
                </li>
              );
            })}
          </ul>
        </div>
        <div>
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <FolderKanban className="h-3 w-3" aria-hidden /> 项目任务（{data.tasks.length}）
          </p>
          <ul className="space-y-1">
            {data.tasks.length === 0 && <li className="text-xs text-muted-foreground/70">无到期任务</li>}
            {data.tasks.map((t) => (
              <li key={t.key} className="text-xs">
                {t.title}
                <span className="text-muted-foreground">
                  {' '}
                  · {t.project}（{t.owner}）
                </span>{' '}
                {t.overdue ? overdueBadge(`逾期 ${t.due}`) : todayBadge}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <Table2 className="h-3 w-3" aria-hidden /> 数据任务（{data.dataTasks.length}）
          </p>
          <ul className="space-y-1">
            {data.dataTasks.length === 0 && <li className="text-xs text-muted-foreground/70">无到期任务</li>}
            {data.dataTasks.map((t) => (
              <li key={t.key} className="text-xs">
                {t.title}
                <span className="text-muted-foreground"> · {t.status}</span> {t.overdue ? overdueBadge('逾期') : todayBadge}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
