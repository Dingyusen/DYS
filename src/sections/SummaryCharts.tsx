// 总结汇报可视化组件（v1.0）：recharts 图表 + 纯 CSS 进度条。
// 空数据一律返回占位提示，不渲染空图表（避免 recharts 对空数据告警）。
import { useMemo } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import type { Project, ScheduleItem } from '@/types';

export const STATUS_COLORS: Record<string, string> = {
  已完成: '#2F9E63',
  进行中: '#5541EA',
  未开始: '#C7C2EA',
};

const tooltipStyle = {
  borderRadius: 8,
  border: '1px solid #E5E1F5',
  fontSize: 12,
  background: '#FEFDFB',
};

const axisTick = { fontSize: 11, fill: '#6B7280' };

export function StatusDonut({ projects, title }: { projects: Project[]; title: string }) {
  const data = useMemo(() => {
    const counts: Record<string, number> = { 未开始: 0, 进行中: 0, 已完成: 0 };
    let total = 0;
    for (const p of projects)
      for (const st of p.subtasks) {
        counts[st.status] = (counts[st.status] ?? 0) + 1;
        total++;
      }
    return { rows: Object.entries(counts).map(([name, value]) => ({ name, value })), total };
  }, [projects]);

  if (data.total === 0)
    return <EmptyChart title={title} hint="拆解或添加项目后，这里显示子任务状态分布" />;
  return (
    <ChartCard title={title}>
      <ResponsiveContainer width="100%" height={200}>
        <PieChart>
          <Pie
            data={data.rows}
            dataKey="value"
            nameKey="name"
            innerRadius={52}
            outerRadius={78}
            paddingAngle={2}
            strokeWidth={0}
          >
            {data.rows.map((r) => (
              <Cell key={r.name} fill={STATUS_COLORS[r.name] ?? '#9CA3AF'} />
            ))}
          </Pie>
          <Tooltip contentStyle={tooltipStyle} />
          <Legend iconSize={9} wrapperStyle={{ fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
      <p className="text-center font-mono text-[11px] text-muted-foreground">共 {data.total} 个子任务</p>
    </ChartCard>
  );
}

export function ProjectProgress({ projects, title }: { projects: Project[]; title: string }) {
  const rows = useMemo(
    () =>
      projects.map((p) => {
        const done = p.subtasks.filter((st) => st.status === '已完成').length;
        const pct = p.subtasks.length ? Math.round((done / p.subtasks.length) * 100) : 0;
        return { id: p.id, name: p.name, pct, done, total: p.subtasks.length };
      }),
    [projects]
  );
  if (rows.length === 0)
    return <EmptyChart title={title} hint="暂无在管项目" />;
  return (
    <ChartCard title={title}>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <span className="truncate text-xs font-medium">{r.name}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {r.pct}%（{r.done}/{r.total}）
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-foreground/10" role="img" aria-label={`${r.name} 进度 ${r.pct}%`}>
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${r.pct}%`, background: r.pct === 100 ? '#2F9E63' : '#5541EA' }}
              />
            </div>
          </li>
        ))}
      </ul>
    </ChartCard>
  );
}

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/** 本周日程按天分布：monday 为本周一 00:00（本地时区） */
export function WeekScheduleBars({ schedules, monday, title }: { schedules: ScheduleItem[]; monday: Date; title: string }) {
  const data = useMemo(() => {
    const days = WEEKDAYS.map((label) => ({ label, 场次: 0 }));
    const nextMonday = new Date(monday);
    nextMonday.setDate(nextMonday.getDate() + 7);
    for (const s of schedules) {
      const d = new Date(s.datetime);
      if (d < monday || d >= nextMonday) continue;
      days[(d.getDay() + 6) % 7].场次++;
    }
    return days;
  }, [schedules, monday]);

  const total = data.reduce((a, b) => a + b.场次, 0);
  if (total === 0) return <EmptyChart title={title} hint="本周暂无日程" />;
  return (
    <ChartCard title={title}>
      <ResponsiveContainer width="100%" height={180}>
        <BarChart data={data} margin={{ top: 4, right: 8, left: -22, bottom: 0 }}>
          <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(85,65,234,0.06)' }} />
          <Bar dataKey="场次" fill="#5541EA" radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** 单项目：按阶段泳道的子任务状态堆叠（保持阶段在项目中的出现顺序） */
export function StageStackedBars({ project, title }: { project: Project; title: string }) {
  const data = useMemo(() => {
    const order: string[] = [];
    const byStage = new Map<string, Record<string, number>>();
    for (const st of project.subtasks) {
      const key = st.stage || '未分阶段';
      if (!byStage.has(key)) {
        byStage.set(key, { 未开始: 0, 进行中: 0, 已完成: 0 });
        order.push(key);
      }
      byStage.get(key)![st.status] = (byStage.get(key)![st.status] ?? 0) + 1;
    }
    return order.map((stage) => ({ stage, ...byStage.get(stage)! }));
  }, [project]);

  if (project.subtasks.length === 0)
    return <EmptyChart title={title} hint="该项目还没有子任务" />;
  return (
    <ChartCard title={title}>
      <ResponsiveContainer width="100%" height={Math.max(140, data.length * 44)}>
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, left: 8, bottom: 0 }}>
          <XAxis type="number" allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="stage" width={84} tick={{ ...axisTick, fill: '#374151' }} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(85,65,234,0.06)' }} />
          <Legend iconSize={9} wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="未开始" stackId="s" fill={STATUS_COLORS['未开始']} maxBarSize={20} />
          <Bar dataKey="进行中" stackId="s" fill={STATUS_COLORS['进行中']} maxBarSize={20} />
          <Bar dataKey="已完成" stackId="s" fill={STATUS_COLORS['已完成']} radius={[0, 4, 4, 0]} maxBarSize={20} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** 关键数字卡片：views 传入已算好的指标 */
export function StatChips({ stats }: { stats: Array<{ label: string; value: number; warn?: boolean }> }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {stats.map((s) => (
        <div key={s.label} className="rounded-lg border border-border bg-background px-3 py-2">
          <p className={`font-mono text-xl font-semibold tabular-nums ${s.warn && s.value > 0 ? 'text-[#C2410C]' : 'text-foreground'}`}>
            {s.value}
          </p>
          <p className="text-[11px] text-muted-foreground">{s.label}</p>
        </div>
      ))}
    </div>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <figure className="rounded-lg border border-border bg-background p-3">
      <figcaption className="mb-2 text-xs font-medium text-muted-foreground">{title}</figcaption>
      {children}
    </figure>
  );
}

function EmptyChart({ title, hint }: { title: string; hint: string }) {
  return (
    <figure className="rounded-lg border border-border bg-background p-3">
      <figcaption className="mb-2 text-xs font-medium text-muted-foreground">{title}</figcaption>
      <div className="flex h-[120px] items-center justify-center text-xs text-muted-foreground/70">{hint}</div>
    </figure>
  );
}
