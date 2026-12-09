// Excel/CSV 导入导出（P3）：与 WPS/Excel 打通。
// 导出：CSV 带 UTF-8 BOM（Excel/WPS 双击直接打开，中文不乱码）；全量 .xlsx 多工作表。
// 导入：CSV/.xlsx 首个工作表，按表头别名匹配列（兼容中英文表头），预览确认后走 mergeContacts 查重。
import * as XLSX from 'xlsx';
import type { AppState, Contact } from '@/types';

// ---------- CSV ----------

/** 生成 CSV（RFC4180：引号包裹含逗号/引号/换行的单元格，双引号转义） */
export function toCSV(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const s = String(cell ?? '');
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(',')
    )
    .join('\r\n');
}

/** 解析 CSV：支持引号包裹、双引号转义、CRLF/LF；去掉空行；去除 BOM */
export function parseCSV(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inQ) {
      if (ch === '"') {
        if (t[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++;
      row.push(cur);
      cur = '';
      rows.push(row);
      row = [];
    } else cur += ch;
  }
  if (cur !== '' || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

/** 触发浏览器下载（CSV 自动加 BOM） */
export function downloadText(filename: string, text: string) {
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- 表文件读取 ----------

/** 读 CSV 或 .xlsx（首个工作表）为二维字符串表 */
export async function readTableFile(file: File): Promise<string[][]> {
  if (/\.xlsx?$/i.test(file.name)) {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '' });
  }
  return parseCSV(await file.text());
}

// ---------- 各模块行定义 ----------

export const CONTACT_HEADERS = ['姓名', '电话', '微信', '公司', '职务', '备注'];
export const SCHEDULE_HEADERS = ['标题', '时间', '地点', '部门', '个人负责人', '备注'];
export const PROJECT_HEADERS = ['项目', '牵头部门', '个人牵头人', '阶段', '子任务', '牵头部门', '个人负责人', '联合部门', '截止', '状态'];
export const DATATASK_HEADERS = ['标题', '说明', '来源文件', '部门', '个人负责人', '截止', '难度', '状态'];

export function contactsRows(state: AppState): string[][] {
  return [
    CONTACT_HEADERS,
    ...state.contacts.map((c) => [c.name, c.phone, c.wechat, c.company, c.title, c.note]),
  ];
}

export function schedulesRows(state: AppState): string[][] {
  return [
    SCHEDULE_HEADERS,
    ...state.schedules.map((s) => [
      s.title,
      new Date(s.datetime).toLocaleString('zh-CN'),
      s.location,
      s.dept,
      s.person ?? '',
      s.spec,
    ]),
  ];
}

export function projectsRows(state: AppState): string[][] {
  return [
    PROJECT_HEADERS,
    ...state.projects.flatMap((p) =>
      p.subtasks.map((st) => [
        p.name,
        p.dept,
        p.person ?? '',
        st.stage,
        st.title,
        st.ownerDept,
        st.ownerPerson ?? '',
        st.coDepts.join('+'),
        st.due,
        st.status,
      ])
    ),
  ];
}

export function dataTasksRows(state: AppState): string[][] {
  return [
    DATATASK_HEADERS,
    ...state.dataTasks.map((t) => [t.title, t.description, t.sourceFile, t.dept, t.person ?? '', t.due, t.difficulty, t.status]),
  ];
}

/** 全量导出 .xlsx 工作簿（联系人/日程/项目子任务/数据任务 四个工作表） */
export function exportWorkbook(state: AppState) {
  const wb = XLSX.utils.book_new();
  const sheets: Array<[string, string[][]]> = [
    ['联系人', contactsRows(state)],
    ['日程', schedulesRows(state)],
    ['项目子任务', projectsRows(state)],
    ['数据任务', dataTasksRows(state)],
  ];
  for (const [name, rows] of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  }
  XLSX.writeFile(wb, `ai-assistant-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

// ---------- 联系人表导入 ----------

/** 剪贴板粘贴文本 → 二维表：含制表符按 TSV（Excel/WPS 复制的单元格），否则按 CSV 解析 */
export function rowsFromPaste(text: string): string[][] {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  if (clean.includes('\t')) return clean.split('\n').map((line) => line.split('\t').map((c) => c.trim()));
  return parseCSV(clean);
}

const HEADER_ALIASES: Record<string, keyof Omit<Contact, 'id' | 'createdAt'>> = {
  姓名: 'name', 名字: 'name', name: 'name',
  电话: 'phone', 手机: 'phone', 手机号: 'phone', 手机号码: 'phone', phone: 'phone', mobile: 'phone', tel: 'phone',
  微信: 'wechat', 微信号: 'wechat', wechat: 'wechat', weixin: 'wechat',
  公司: 'company', 单位: 'company', company: 'company',
  职务: 'title', 职位: 'title', 岗位: 'title', title: 'title',
  备注: 'note', 说明: 'note', note: 'note',
};

export interface ContactImportPreview {
  contacts: Array<Omit<Contact, 'id' | 'createdAt'>>;
  /** 源文件总行数（去空行后） */
  totalRows: number;
  /** 因姓名/电话/微信全空而跳过的行数 */
  skippedRows: number;
  matchedHeaders: string[];
}

/** 把二维表映射为联系人草稿：首行作表头按别名匹配列；无表头命中时按"前六列=固定顺序"兜底 */
export function mapContactRows(rows: string[][]): ContactImportPreview {
  const fallback: Array<keyof Omit<Contact, 'id' | 'createdAt'>> = ['name', 'phone', 'wechat', 'company', 'title', 'note'];
  let colMap: Array<keyof Omit<Contact, 'id' | 'createdAt'> | null> = [];
  let matchedHeaders: string[] = [];
  let startIdx = 0;

  if (rows.length > 0) {
    const headerRow = rows[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase()] ?? null);
    const hits = headerRow.filter(Boolean).length;
    if (hits >= 2) {
      colMap = headerRow;
      matchedHeaders = rows[0].filter((_, i) => headerRow[i]).map((h) => h.trim());
      startIdx = 1;
    } else {
      colMap = fallback.map((f, i) => (i < 6 ? f : null));
      matchedHeaders = ['（无表头，按固定顺序：姓名/电话/微信/公司/职务/备注）'];
    }
  }

  const contacts: Array<Omit<Contact, 'id' | 'createdAt'>> = [];
  let skippedRows = 0;
  for (let r = startIdx; r < rows.length; r++) {
    const rec: Record<string, string> = { name: '', phone: '', wechat: '', company: '', title: '', note: '' };
    colMap.forEach((field, ci) => {
      if (field) rec[field] = String(rows[r][ci] ?? '').trim();
    });
    if (!rec.name && !rec.phone && !rec.wechat) {
      skippedRows++;
      continue;
    }
    contacts.push(rec as Omit<Contact, 'id' | 'createdAt'>);
  }
  return { contacts, totalRows: Math.max(0, rows.length - startIdx), skippedRows, matchedHeaders };
}
