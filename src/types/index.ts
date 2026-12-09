// 数据模型：所有模块共享的类型定义
// 说明：id 使用 crypto.randomUUID（演示版无后端，浏览器本地生成）

export type Dept =
  | '总经办'
  | '财务部'
  | '研发部'
  | '市场部'
  | '测试部'
  | '运营部'
  | '人力部'
  | '业务一线'
  | '其他';

export interface Contact {
  id: string;
  name: string;
  phone: string; // 原文照录，禁止 AI 补全
  wechat: string;
  company: string;
  title: string;
  note: string;
  createdAt: string; // ISO
}

export interface ScheduleItem {
  id: string;
  title: string;
  datetime: string; // ISO
  location: string;
  dept: Dept;
  person?: string; // 个人负责人（与 dept 并行：个人牵头/个人+部门均可表达）
  relatedContactIds: string[];
  spec: string; // 接待规格等说明
  source: string; // 来源原文，便于回溯
  createdAt: string;
}

export type TaskStatus = '未开始' | '进行中' | '已完成';

export interface Subtask {
  id: string;
  title: string;
  ownerDept: Dept;
  ownerPerson?: string; // 个人牵头人（空=纯部门任务；与 ownerDept/coDepts 组合出 个人/个人+部门/部门+部门）
  coDepts: Dept[]; // 联合负责部门（多部门协作任务），空数组 = 单部门
  stage: string; // 阶段名（如 需求/开发/联调/上线），空字符串归入"未分阶段"
  due: string; // 展示用日期文本，如 "周三前"
  status: TaskStatus;
  source?: string; // 督办来源（v1.3）：会议纪要/领导批示等，原文短语留痕
  feedback?: string; // 办结反馈（v1.3）：标完成时填写的办理情况，周报汇总用
}

export interface Project {
  id: string;
  name: string;
  dept: Dept; // 牵头部门（个人牵头时填"其他"，person 存姓名）
  person?: string; // 个人牵头人
  subtasks: Subtask[];
  createdAt: string;
}

export type Difficulty = '低' | '中' | '高';

export type DataTaskStatus = '待授权' | '处理中' | '已完成';

export interface DataTask {
  id: string;
  title: string;
  description: string;
  sourceFile: string;
  dept: Dept;
  person?: string; // 个人负责人
  due: string;
  difficulty: Difficulty;
  difficultyReason: string; // 评级理由必须可见
  status: DataTaskStatus;
  steps: string[]; // 处理方案步骤
  result: string; // 处理结果（完成后填充）
  createdAt: string;
}

// AI 拆解产出的草稿（未经人工确认，不落库）
export interface ParsedDraft {
  contacts: Array<Omit<Contact, 'id' | 'createdAt'>>;
  // contactRefs：该日程关联草稿内哪些联系人（下标数组），确认卡片可逐条勾选（V7-09）
  schedules: Array<Omit<ScheduleItem, 'id' | 'createdAt' | 'relatedContactIds'> & { contactRefs?: number[] }>;
  projects: Array<{ name: string; dept: Dept; person?: string; subtasks: Array<Omit<Subtask, 'id'>> }>;
  dataTasks: Array<Omit<DataTask, 'id' | 'createdAt' | 'status' | 'result'>>;
  unmatchedNotes: string[]; // 未识别内容，交给用户人工补充
}

// 待人工补充事项（GPT 审查 F-02 修复：未识别原文不再随确认丢弃，持久保存、可标记/删除）
export interface PendingNote {
  id: string;
  text: string;
  createdAt: string;
  resolved: boolean;
}

export interface AppState {
  contacts: Contact[];
  schedules: ScheduleItem[];
  projects: Project[];
  dataTasks: DataTask[];
  pendingNotes: PendingNote[];
}
