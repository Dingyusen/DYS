// 模拟 AI 拆解引擎（演示版）
// ⚠️ 本模块是"假 AI"：用规则匹配演示完整交互闭环，正式版将替换为
//    大模型 API 调用（function calling / structured output），接口签名保持不变。
// 设计原则（与需求文档一致）：
//   1. 电话、微信号一律原文照录（regex 抽取），绝不生成或补全数字；
//   2. 拆解结果必须先经"确认卡片"人工审批后才允许落库；
//   3. 识别不了的内容进入 unmatchedNotes，不猜测、不丢弃。

import type { ParsedDraft, Dept } from '@/types';

export const DEMO_INPUT = `下周三下午2点，华创资本的投资总监李明李总到咱们公司洽谈投资合作，他的电话是13800138000，微信同号，接待规格按重要客户准备，会议室订A301，提前让市场部把公司介绍PPT更新到最新版本；另外智能客服二期项目本周要完成需求评审，研发部张伟周三前给出技术方案，测试部周五前完成用例编写；还有把上个月的运营数据Excel整理一下，按渠道统计获客成本和转化率，周五前给我结果。`;

const PHONE_RE = /1[3-9]\d{9}/g;
// GPT 审查 F-01 修复：微信也从原文抽取，支持"微信同号"与"微信xxx"两种表述
const WECHAT_RE = /微信(?:号)?(?:是|为|[:：])?\s*([A-Za-z0-9_\-]{5,24})/;

// 示例模板的所有锚点：缺一不可。缺任一个都说明输入是变体，禁止套模板（防止制造事实）
const DEMO_ANCHORS = ['洽谈投资', '接待规格', '运营数据', 'A301', '微信同号', '智能客服二期'];

function nextWednesday(): string {
  // 演示用：计算"下周三"的真实日期，让日程卡片日期不假
  const now = new Date();
  const day = now.getDay(); // 0=周日
  const offset = day <= 3 ? 3 - day + 7 : 3 - day + 14;
  const d = new Date(now);
  d.setDate(now.getDate() + offset);
  d.setHours(14, 0, 0, 0);
  return d.toISOString();
}

function nextFriday(): string {
  const now = new Date();
  const day = now.getDay();
  const offset = day <= 5 ? 5 - day : 5 - day + 7;
  const d = new Date(now);
  d.setDate(now.getDate() + offset);
  d.setHours(18, 0, 0, 0);
  return d.toISOString();
}

/**
 * 模拟解析。识别两类输入：
 *  A. 内置演示文本（关键词命中 → 输出完整结构化草稿）
 *  B. 任意其他文本（仅做保守抽取：电话号码入库、全文进入未识别备注）
 */
export function parseInput(raw: string): ParsedDraft {
  const input = raw.trim();
  const has = (kw: string) => input.includes(kw);

  // 通用：无论何种输入，电话一律 regex 原文抽取
  const phones = input.match(PHONE_RE) ?? [];

  // GPT 审查 F-01 + V7-07 修复：锚点全命中还不够——示例原文加了新事项（如"另请行政部准备茶水"）
  // 时锚点照样全中，模板却会静默吞掉附加内容。改为规范化后与示例全文严格相等才套模板；
  // 任何变体都走保守兜底：电话照录、剩余原文全部进待补充，绝不制造原文没有的信息。
  const normText = (s: string) => s.replace(/\s+/g, '');
  if (DEMO_ANCHORS.every(has) && normText(input) === normText(DEMO_INPUT)) {
    const phone = phones[0] ?? '';
    return {
      contacts: [
        {
          name: '李明',
          phone, // 原文照录
          wechat: input.includes('微信同号') && phone ? phone : '',
          company: '华创资本',
          title: '投资总监',
          note: '来访洽谈投资合作',
        },
      ],
      schedules: [
        {
          title: '接待李明（华创资本）洽谈投资合作',
          datetime: nextWednesday(),
          location: '会议室 A301',
          dept: '总经办',
          spec: '重要客户接待规格；提前准备公司介绍材料',
          contactRefs: [0], // 李明出席本日程（V7-09：逐条关联，非全量）
          source: input,
        },
      ],
      projects: [
        {
          name: '智能客服二期',
          dept: '研发部',
          subtasks: [
            { title: '需求评审', ownerDept: '研发部', coDepts: ['运营部'], stage: '需求', due: '本周内', status: '进行中' },
            { title: '技术方案', ownerDept: '研发部', ownerPerson: '张伟', coDepts: [], stage: '开发', due: '周三前', status: '未开始' },
            { title: '用例编写', ownerDept: '测试部', coDepts: ['研发部'], stage: '测试', due: '周五前', status: '未开始' },
          ],
        },
      ],
      dataTasks: [
        {
          title: '运营数据按渠道统计',
          description: '整理上个月运营数据，按渠道统计获客成本和转化率',
          sourceFile: '运营数据.xlsx',
          dept: '运营部',
          due: '周五前',
          difficulty: '中',
          difficultyReason:
            '涉及多张表关联与字段口径统一，需清洗缺失值并计算两项衍生指标',
          steps: ['清洗缺失值与重复行', '按渠道汇总获客成本', '计算各渠道转化率', '生成对比图表与结论'],
        },
      ],
      unmatchedNotes: [],
    };
  }

  // 通用兜底（GPT 审查 F-01 修复版）：不猜测、不制造事实。
  // 只保守抽取电话与微信；其余原文一字不改全部进入待人工补充，绝不丢弃
  const wechatFromText =
    input.includes('微信同号') && phones[0] ? phones[0] : (input.match(WECHAT_RE)?.[1] ?? '');
  return {
    contacts: phones.map((p) => ({
      name: '',
      phone: p,
      wechat: wechatFromText,
      company: '',
      title: '',
      note: '联系方式为原文抽取，请补充姓名等信息',
    })),
    schedules: [],
    projects: [],
    dataTasks: [],
    unmatchedNotes: input ? [input] : [],
  };
}

/** 模拟"AI 思考"延迟，让拆解过程可感知 */
export function fakeThinking(): Promise<void> {
  return new Promise((r) => setTimeout(r, 900));
}

export const DEPTS: Dept[] = ['总经办', '财务部', '研发部', '市场部', '测试部', '运营部', '人力部', '业务一线', '其他'];

export function newId(): string {
  return crypto.randomUUID();
}

export function todayISO(): string {
  return new Date().toISOString();
}

export { nextFriday };
