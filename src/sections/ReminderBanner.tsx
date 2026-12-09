import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, X } from 'lucide-react';
import type { AppState } from '@/types';

const ALERTED_KEY = 'ai-assistant-alerted';
const POLL_MS = 30_000;

/** 提醒提前量（v1.1 可调）：持久化在独立 key，不进数据备份；默认 30 分钟 */
export const REMINDER_WINDOW_KEY = 'ai-assistant-reminder-window';
export const DEFAULT_WINDOW_MIN = 30;

export function loadReminderWindow(): number {
  try {
    const v = Number(localStorage.getItem(REMINDER_WINDOW_KEY));
    return Number.isFinite(v) && v >= 5 && v <= 7 * 24 * 60 ? v : DEFAULT_WINDOW_MIN;
  } catch {
    return DEFAULT_WINDOW_MIN;
  }
}

export const WINDOW_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 120, label: '2 小时' },
  { value: 1440, label: '1 天' },
];

function loadAlerted(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(ALERTED_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** 到期提醒：未来 windowMin 内的日程在页面顶部横幅提示；授权后同时发浏览器通知。
 *  提前量由 Home 顶栏设置（v1.1），此处纯展示。
 *  局限性（纯前端）：网页关闭期间不会提醒，重新打开后只提示"尚未开始的临近日程"。 */
export default function ReminderBanner({ state, windowMin }: { state: AppState; windowMin: number }) {
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(
    typeof Notification === 'undefined' ? 'denied' : Notification.permission
  );
  const alertedRef = useRef<Set<string>>(loadAlerted());

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, POLL_MS);
    return () => clearInterval(timer);
  }, []);

  // useMemo 稳定引用：只有 schedules 或时钟变化才重建（GPT S-02 裁定：功能正确，此为整洁性优化）
  const upcoming = useMemo(
    () =>
      state.schedules
        .filter((s) => {
          const t = new Date(s.datetime).getTime();
          return t > now && t - now <= windowMin * 60_000;
        })
        .sort((a, b) => a.datetime.localeCompare(b.datetime)),
    [state.schedules, now, windowMin]
  );

  // 新出现的临近日程：发浏览器通知（每个日程的每次 occurrence 只提醒一次，持久化防刷新重复）
  useEffect(() => {
    if (notifPerm !== 'granted') return;
    const fresh: string[] = [];
    for (const s of upcoming) {
      const key = `${s.id}@${s.datetime}`;
      if (!alertedRef.current.has(key)) {
        alertedRef.current.add(key);
        fresh.push(key);
        try {
          new Notification(`日程提醒：${s.title}`, {
            body: `${new Date(s.datetime).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · ${s.location}`,
          });
        } catch {
          // 部分环境不支持构造 Notification，横幅兜底
        }
      }
    }
    if (fresh.length > 0) {
      // 集合只保留最近 500 条，防止无限增长
      const arr = [...alertedRef.current].slice(-500);
      alertedRef.current = new Set(arr);
      // A-01（GPT 保留项）：写入失败不得影响通知发送主流程
      try {
        localStorage.setItem(ALERTED_KEY, JSON.stringify(arr));
      } catch {
        // 存储满/隐私模式：去重记录丢失，最坏情况是刷新后重复提醒一次，可接受
      }
    }
  }, [upcoming, notifPerm]);

  const visible = upcoming.filter((s) => !dismissed.has(`${s.id}@${s.datetime}`));
  if (visible.length === 0) return null;

  return (
    <div className="mb-4 max-w-3xl rounded-md border border-[#FCCF00] bg-[#FCCF00]/15 p-3" role="alert">
      <div className="mb-1 flex items-center gap-2">
        <Bell className="h-3.5 w-3.5" aria-hidden />
        <p className="text-xs font-semibold">近期日程提醒（{windowMin >= 1440 ? '1 天内' : `${windowMin} 分钟内`}）</p>
        {notifPerm === 'default' && (
          <button
            type="button"
            className="ml-auto font-mono text-[11px] text-primary hover:underline"
            onClick={async () => {
              try {
                setNotifPerm(await Notification.requestPermission());
              } catch {
                setNotifPerm('denied');
              }
            }}
          >
            开启浏览器通知
          </button>
        )}
        {notifPerm === 'denied' && (
          <span className="ml-auto inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
            <BellOff className="h-3 w-3" /> 通知被浏览器禁用，仅页面内提醒
          </span>
        )}
      </div>
      <ul className="space-y-1">
        {visible.map((s) => {
          const mins = Math.max(1, Math.round((new Date(s.datetime).getTime() - now) / 60_000));
          const key = `${s.id}@${s.datetime}`;
          return (
            <li key={key} className="flex items-center gap-2 text-sm">
              <span className="font-medium">{s.title}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {new Date(s.datetime).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {s.location} · 约 {mins} 分钟后
              </span>
              <button
                type="button"
                aria-label={`忽略提醒 ${s.title}`}
                className="ml-auto text-muted-foreground hover:text-foreground"
                onClick={() => setDismissed((prev) => new Set(prev).add(key))}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
