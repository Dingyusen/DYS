import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Table2, ShieldCheck, CheckCircle2, Trash2, Pencil, Download } from 'lucide-react';
import { DEPTS } from '@/lib/mockAi';
import { dataTasksRows, downloadText, toCSV } from '@/lib/exchange';
import type { AppState, DataTask, Dept } from '@/types';

interface Props {
  state: AppState;
  onChange: (next: AppState) => void;
}

/**
 * 数据任务：展示难度评级与理由 → 用户"授权处理"（权限门）→
 * 模拟逐步执行 → 输出结果摘要。演示版不真正读取文件，结果文字为模拟。
 */
export default function DataTasksSection({ state, onChange }: Props) {
  const [runningStep, setRunningStep] = useState<Record<string, number>>({});
  const timers = useRef<Record<string, ReturnType<typeof setInterval>[]>>({});
  // 入库后行内编辑：同一时刻只编辑一项
  const [editId, setEditId] = useState<string | null>(null);

  /** 数据任务字段补丁（入库后行内编辑） */
  const patchTask = (id: string, fields: Partial<DataTask>) =>
    onChange({ ...state, dataTasks: state.dataTasks.map((t) => (t.id === id ? { ...t, ...fields } : t)) });

  // 自审修复（高）：stateRef 始终指向最新 state，防止定时器回调用过期闭包覆盖他人变更
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => () => {
    Object.values(timers.current).flat().forEach(clearInterval);
  }, []);

  // GPT 审查 F-03 修复："处理中"只存在于内存定时器里，刷新后不可能继续推进。
  // 挂载时把上次遗留的"处理中"恢复为"待授权"，让用户明确重试，而不是永远卡住
  useEffect(() => {
    const stuck = stateRef.current.dataTasks.filter((t) => t.status === '处理中');
    if (stuck.length > 0) {
      onChange({
        ...stateRef.current,
        dataTasks: stateRef.current.dataTasks.map((t) =>
          t.status === '处理中' ? { ...t, status: '待授权' as const } : t
        ),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅挂载时执行一次
  }, []);

  const authorize = (taskId: string) => {
    const task = stateRef.current.dataTasks.find((t) => t.id === taskId);
    // 防御：只有"待授权"状态可以启动，防止重复点击/重复定时器
    if (!task || task.status !== '待授权') return;
    onChange({
      ...stateRef.current,
      dataTasks: stateRef.current.dataTasks.map((t) => (t.id === taskId ? { ...t, status: '处理中' } : t)),
    });
    // 模拟逐步执行：每步 800ms
    let step = 0;
    const timer = setInterval(() => {
      step += 1;
      setRunningStep((prev) => ({ ...prev, [taskId]: step }));
      if (step >= task.steps.length) {
        clearInterval(timer);
        onChange({
          ...stateRef.current,
          dataTasks: stateRef.current.dataTasks.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: '已完成',
                  result:
                    '（模拟结果）已完成清洗与统计：共识别 6 个渠道，获客成本最低为「老带新」（¥38/人），转化率最高为「短视频」（4.2%）。建议关注「信息流」渠道成本环比上升 18%。原始文件未改动。',
                }
              : t
          ),
        });
      }
    }, 800);
    timers.current[taskId] = [timer];
  };

  return (
    <section id="data" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <Table2 className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight">数据处理任务</h2>
          <span className="font-mono text-xs text-muted-foreground">05 / 授权后执行</span>
        </div>
        <Button
          size="sm"
          variant="outline"
          aria-label="导出数据任务为 CSV"
          onClick={() => downloadText(`数据任务-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(dataTasksRows(state)))}
        >
          <Download className="mr-1.5 h-3.5 w-3.5" /> 导出
        </Button>
      </div>

      {state.dataTasks.length === 0 ? (
        <p className="font-mono text-sm text-muted-foreground">暂无数据任务。</p>
      ) : (
        <div className="grid gap-x-12 md:grid-cols-2">
          {state.dataTasks.map((t) => (
            <article key={t.id} className="border-t border-border py-4">
              <div className="flex flex-wrap items-center gap-2">
                {editId === t.id ? (
                  <Input
                    value={t.title}
                    aria-label={`数据任务 ${t.title} 标题`}
                    className="h-7 w-48 text-sm font-medium"
                    onChange={(e) => patchTask(t.id, { title: e.target.value })}
                  />
                ) : (
                  <p className="font-medium">{t.title}</p>
                )}
                <Badge className="bg-primary text-primary-foreground hover:bg-primary">难度 {t.difficulty}</Badge>
                {editId === t.id ? (
                  <>
                    <select
                      aria-label={`数据任务 ${t.title} 部门`}
                      value={t.dept}
                      className="h-6 rounded-sm border border-input bg-background px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      onChange={(e) => patchTask(t.id, { dept: e.target.value as Dept })}
                    >
                      {DEPTS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <Input
                      value={t.person ?? ''}
                      aria-label={`数据任务 ${t.title} 个人负责人`}
                      placeholder="个人（可空）"
                      className="h-6 w-24 px-1 text-xs"
                      onChange={(e) => patchTask(t.id, { person: e.target.value.trim() || undefined })}
                    />
                    <Input
                      value={t.due}
                      aria-label={`数据任务 ${t.title} 截止时间`}
                      className="h-6 w-20 px-1 font-mono text-xs"
                      onChange={(e) => patchTask(t.id, { due: e.target.value })}
                    />
                  </>
                ) : (
                  <>
                    {t.person && (
                      <span className="rounded-sm bg-[#1F2937] px-1.5 py-0.5 text-[10px] leading-none text-white">
                        {t.person}
                      </span>
                    )}
                    <Badge variant="outline">{t.dept}</Badge>
                    <span className="font-mono text-xs text-muted-foreground">{t.due}</span>
                  </>
                )}
              </div>
              {editId === t.id ? (
                <>
                  <textarea
                    value={t.description}
                    aria-label={`数据任务 ${t.title} 内容说明`}
                    rows={2}
                    className="mt-1 w-full rounded-md border border-input bg-background px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    onChange={(e) => patchTask(t.id, { description: e.target.value })}
                  />
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    来源文件
                    <Input
                      value={t.sourceFile}
                      aria-label={`数据任务 ${t.title} 来源文件`}
                      className="h-6 flex-1 px-1 font-mono text-xs"
                      onChange={(e) => patchTask(t.id, { sourceFile: e.target.value })}
                    />
                  </div>
                </>
              ) : (
                <>
                  <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    来源文件：<span className="font-mono">{t.sourceFile}</span>
                  </p>
                </>
              )}

              <details className="mt-2 text-xs text-muted-foreground">
                <summary className="cursor-pointer select-none hover:text-foreground">评级理由与处理方案</summary>
                <p className="mt-1 pl-3">{t.difficultyReason}</p>
                <ol className="mt-1 list-decimal space-y-0.5 pl-6">
                  {t.steps.map((s, i) => (
                    <li
                      key={i}
                      className={
                        t.status === '处理中' && i < (runningStep[t.id] ?? 0)
                          ? 'text-[#2F9E63]'
                          : t.status === '已完成'
                            ? 'text-[#2F9E63]'
                            : ''
                      }
                    >
                      {s}
                      {t.status === '已完成' && ' ✓'}
                    </li>
                  ))}
                </ol>
              </details>

              <div className="mt-3 flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {t.status === '待授权' && (
                    <Button size="sm" onClick={() => authorize(t.id)}>
                      <ShieldCheck className="mr-1.5 h-4 w-4" /> 授权处理
                    </Button>
                  )}
                  {t.status === '处理中' && (
                    <p className="font-mono text-xs text-primary">
                      正在执行：第 {Math.min((runningStep[t.id] ?? 0) + 1, t.steps.length)}/{t.steps.length} 步 …
                    </p>
                  )}
                  {t.status === '已完成' && (
                    <p className="flex items-start gap-1.5 text-xs leading-relaxed text-muted-foreground">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2F9E63]" />
                      {t.result}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setEditId(editId === t.id ? null : t.id)}
                  aria-label={`编辑数据任务 ${t.title}`}
                  aria-pressed={editId === t.id}
                  className={`transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    editId === t.id ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`删除数据任务「${t.title}」？`)) {
                      onChange({ ...state, dataTasks: state.dataTasks.filter((x) => x.id !== t.id) });
                    }
                  }}
                  aria-label={`删除数据任务 ${t.title}`}
                  className="text-muted-foreground/60 transition-colors hover:text-[#D64545] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
