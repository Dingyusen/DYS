import { useEffect, useState } from 'react';

/**
 * 带 localStorage 持久化的状态 Hook。
 * 注意：演示版为纯前端，数据只存在当前浏览器中，清浏览器数据会丢失。
 * 正式版应迁移至后端数据库。
 */
export function usePersistentState<T>(key: string, initial: T, validate?: (raw: unknown) => boolean) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return initial;
      const parsed = JSON.parse(raw) as T;
      // validate（可选）：结构校验不过时丢弃坏存储用默认值——坏数据不进入渲染路径，防白屏
      if (validate && !validate(parsed)) return initial;
      // initial 在前：旧版本存储缺少新字段（如 pendingNotes）时用默认值补齐，实现轻量迁移
      return { ...initial, ...parsed };
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 存储满或隐私模式下静默失败，不阻塞交互
    }
  }, [key, value]);

  return [value, setValue] as const;
}
