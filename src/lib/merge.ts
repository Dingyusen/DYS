// 联系人查重合并（P3 抽出为公共模块：AI 拆解入库与文件导入两条路共用同一套规则）
// 规则（GPT V7-02 审查后定稿）：
//   强证据 = 电话/微信全库精确匹配 → 自动合并，原值优先，差异全部进备注留痕；
//   同名但无任何特征吻合 → 不自动合并（由调用方分别保存并提示）；
//   号码指向 A、姓名指向 B 的冲突 → 按号码合并，备注留痕"请人工确认"。
import type { Contact } from '@/types';
import { newId, todayISO } from './mockAi';

export interface MergeOutcome {
  library: Contact[];
  /** 与 incoming 一一对齐的最终 id（合并到已有条目的也含在内），日程关联用 */
  finalIds: string[];
  mergedCount: number;
  addedCount: number;
}

export function mergeContacts(
  library: Contact[],
  incoming: Array<Omit<Contact, 'id' | 'createdAt'>>
): MergeOutcome {
  const lib = [...library];
  let mergedCount = 0;
  let addedCount = 0;
  const finalIds = incoming.map((c) => {
    // 先扫全库特征（电话/微信），再谈姓名——绝不让弱匹配抢在强证据之前
    const hit = lib.find((e) => (c.phone && e.phone === c.phone) || (c.wechat && e.wechat === c.wechat));
    if (hit) {
      mergedCount++;
      const idx = lib.findIndex((e) => e.id === hit.id);
      // 合并差异（电话/微信/单位/职务不一致）全部进备注供人工核查，任何信息不丢
      const alt = [
        c.phone && hit.phone && hit.phone !== c.phone ? `电话 ${c.phone}` : '',
        c.wechat && hit.wechat && hit.wechat !== c.wechat ? `微信 ${c.wechat}` : '',
        c.company && hit.company && hit.company !== c.company ? `单位 ${c.company}` : '',
        c.title && hit.title && hit.title !== c.title ? `职务 ${c.title}` : '',
      ]
        .filter(Boolean)
        .join('、');
      // 同名冲突：号码指向 A、姓名指向 B 时，按号码合并并在备注留痕
      const nameConflict = c.name ? lib.find((e) => e.name === c.name && e.id !== hit.id) : undefined;
      const note = [
        hit.note,
        c.note && c.note !== hit.note ? c.note : '',
        alt ? `合并差异待核（${alt}）` : '',
        nameConflict
          ? `姓名与库中「${nameConflict.name}」同名（其号码 ${nameConflict.phone || nameConflict.wechat || '未录'}），已按号码合并，请人工确认`
          : '',
      ]
        .filter(Boolean)
        .join('；');
      lib[idx] = {
        ...hit,
        name: hit.name || c.name,
        phone: hit.phone || c.phone,
        wechat: hit.wechat || c.wechat,
        company: hit.company || c.company,
        title: hit.title || c.title,
        note,
      };
      return hit.id;
    }
    const id = newId();
    lib.push({ ...c, id, createdAt: todayISO() });
    addedCount++;
    return id;
  });
  return { library: lib, finalIds, mergedCount, addedCount };
}

export interface GroupMergeOutcome {
  library: Contact[];
  /** 被并掉的旧 id → 保留 id（日程关联重映射用） */
  idMap: Map<string, string>;
}

/** 库内手动查重合并（v1.1）：keepId 保留原值优先，mergeIds 的差异进备注，任何信息不丢。
 *  与 mergeContacts 同一套留痕规则；idMap 供调用方重映射日程关联。 */
export function mergeGroup(library: Contact[], keepId: string, mergeIds: string[]): GroupMergeOutcome {
  const keep = library.find((c) => c.id === keepId);
  if (!keep) return { library, idMap: new Map() };
  const idMap = new Map<string, string>();
  let result = { ...keep };
  for (const id of mergeIds) {
    const m = library.find((c) => c.id === id);
    if (!m || id === keepId) continue;
    idMap.set(id, keepId);
    const label = m.name || m.phone || m.wechat || '未命名';
    const alt = [
      m.phone && result.phone && result.phone !== m.phone ? `电话 ${m.phone}` : '',
      m.wechat && result.wechat && result.wechat !== m.wechat ? `微信 ${m.wechat}` : '',
      m.company && result.company && result.company !== m.company ? `单位 ${m.company}` : '',
      m.title && result.title && result.title !== m.title ? `职务 ${m.title}` : '',
    ]
      .filter(Boolean)
      .join('、');
    result = {
      ...result,
      name: result.name || m.name,
      phone: result.phone || m.phone,
      wechat: result.wechat || m.wechat,
      company: result.company || m.company,
      title: result.title || m.title,
      note: [
        result.note,
        m.note && m.note !== result.note ? m.note : '',
        alt ? `合并差异待核（${alt}）` : '',
        `手动查重合并自「${label}」`,
      ]
        .filter(Boolean)
        .join('；'),
    };
  }
  return {
    library: library.map((c) => (c.id === keepId ? result : c)).filter((c) => c.id === keepId || !idMap.has(c.id)),
    idMap,
  };
}
