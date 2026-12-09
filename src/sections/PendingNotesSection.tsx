import { Button } from '@/components/ui/button';
import { StickyNote, Check, Trash2 } from 'lucide-react';
import type { AppState } from '@/types';

interface Props {
  state: AppState;
  onChange: (next: AppState) => void;
}

/**
 * 待人工补充（GPT 审查 F-02 修复新增）：
 * 模拟引擎识别不了的原文在这里持久保存，可标记已处理或删除，刷新不丢。
 */
export default function PendingNotesSection({ state, onChange }: Props) {
  const toggle = (id: string) =>
    onChange({
      ...state,
      pendingNotes: state.pendingNotes.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n)),
    });

  const remove = (id: string) =>
    onChange({ ...state, pendingNotes: state.pendingNotes.filter((n) => n.id !== id) });

  return (
    <section id="notes" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-baseline gap-3">
        <StickyNote className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
        <h2 className="text-lg font-semibold tracking-tight">待人工补充</h2>
        <span className="font-mono text-xs text-muted-foreground">07 / 原文留存，不丢弃</span>
      </div>

      {state.pendingNotes.length === 0 ? (
        <p className="font-mono text-sm text-muted-foreground">
          暂无待补充事项 —— 拆解时无法结构化的原文会保存在这里。
        </p>
      ) : (
        <ul className="max-w-3xl">
          {state.pendingNotes.map((n) => (
            <li
              key={n.id}
              className={`flex items-start gap-3 border-t border-border py-3 ${n.resolved ? 'opacity-50' : ''}`}
            >
              <p className={`min-w-0 flex-1 text-sm leading-relaxed ${n.resolved ? 'line-through' : ''}`}>
                {n.text}
                <span className="ml-2 font-mono text-xs text-muted-foreground">
                  {new Date(n.createdAt).toLocaleString('zh-CN', {
                    month: '2-digit',
                    day: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {n.resolved ? ' · 已处理' : ''}
                </span>
              </p>
              <Button size="sm" variant="outline" onClick={() => toggle(n.id)} aria-label={n.resolved ? '标记为未处理' : '标记为已处理'}>
                <Check className="h-3.5 w-3.5" />
              </Button>
              <Button size="sm" variant="ghost" onClick={() => remove(n.id)} aria-label="删除该事项">
                <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
