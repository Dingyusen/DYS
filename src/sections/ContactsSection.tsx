import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Phone, MessageSquare, Users, Plus, Trash2, Download, Upload, ScanSearch, ClipboardPaste } from 'lucide-react';
import { newId, todayISO } from '@/lib/mockAi';
import { mergeContacts, mergeGroup } from '@/lib/merge';
import { contactsRows, downloadText, mapContactRows, readTableFile, rowsFromPaste, toCSV, type ContactImportPreview } from '@/lib/exchange';
import type { AppState, Contact } from '@/types';

const EMPTY_FORM = { name: '', phone: '', wechat: '', company: '', title: '' };

/** 查重分组：强证据（同电话/同微信）与弱线索（同名）分开列出 */
interface DupeGroup {
  reason: string;
  strong: boolean;
  ids: string[];
}

function scanDupes(contacts: Contact[]): DupeGroup[] {
  const groups: DupeGroup[] = [];
  const collect = (key: (c: Contact) => string, reason: string, strong: boolean) => {
    const byKey = new Map<string, string[]>();
    for (const c of contacts) {
      const k = key(c);
      if (!k) continue;
      byKey.set(k, [...(byKey.get(k) ?? []), c.id]);
    }
    for (const ids of byKey.values()) if (ids.length > 1) groups.push({ reason, strong, ids });
  };
  collect((c) => c.phone, '同电话', true);
  collect((c) => c.wechat, '同微信', true);
  collect((c) => c.name, '同名', false);
  return groups;
}

export default function ContactsSection({ state, onChange }: { state: AppState; onChange: (next: AppState) => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  // 导入预览（P3）：选文件后先预览再确认入库
  const [preview, setPreview] = useState<ContactImportPreview | null>(null);
  const [importErr, setImportErr] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  // 手动查重（v1.1）：扫描库内同电话/同微信/同名分组，人工确认后合并
  const [dupes, setDupes] = useState<DupeGroup[] | null>(null);
  // 剪贴板粘贴导入（v1.2）：Excel/WPS 复制的单元格直接入库；剪贴板不可用则弹出粘贴框
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  const exportCSV = () => {
    downloadText(`联系人-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(contactsRows(state)));
  };

  const handleImportFile = async (file: File) => {
    setImportErr('');
    try {
      const rows = await readTableFile(file);
      const mapped = mapContactRows(rows);
      if (mapped.contacts.length === 0) {
        setImportErr('没有识别到有效联系人行（姓名/电话/微信至少填一项）。请检查表头是否为 姓名/电话/微信/公司/职务/备注。');
        return;
      }
      setPreview(mapped);
    } catch {
      setImportErr('文件读取失败：请确认是 .csv 或 .xlsx 文件。');
    }
  };

  /** 预览期即可见的查重结论：多少条将合并、多少条同名分存 */
  const previewStats = () => {
    if (!preview) return { merge: 0, sameName: 0, fresh: 0 };
    let merge = 0;
    let sameName = 0;
    for (const c of preview.contacts) {
      const featureHit = state.contacts.some(
        (e) => (c.phone && e.phone === c.phone) || (c.wechat && e.wechat === c.wechat)
      );
      if (featureHit) merge++;
      else if (c.name && state.contacts.some((e) => e.name === c.name)) sameName++;
    }
    return { merge, sameName, fresh: preview.contacts.length - merge - sameName };
  };

  const confirmImport = () => {
    if (!preview) return;
    const { library, mergedCount, addedCount } = mergeContacts(state.contacts, preview.contacts);
    onChange({ ...state, contacts: library });
    window.alert(
      `导入完成：新增 ${addedCount} 条，按电话/微信合并 ${mergedCount} 条（差异已写入备注）。` +
        (preview.skippedRows > 0 ? `\n跳过空行 ${preview.skippedRows} 行。` : '')
    );
    setPreview(null);
  };

  /** 粘贴导入共用的预览入口：文本 → 二维表 → 查重预览 */
  const previewFromText = (text: string) => {
    setImportErr('');
    const mapped = mapContactRows(rowsFromPaste(text));
    if (mapped.contacts.length === 0) {
      setImportErr('没有从粘贴内容中识别到有效联系人行（姓名/电话/微信至少填一项）。');
      return false;
    }
    setPreview(mapped);
    return true;
  };

  /** 首选直接读剪贴板；被拒绝/为空时打开手动粘贴框 */
  const pasteImport = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        if (previewFromText(text)) setPasteOpen(false);
        return;
      }
    } catch {
      // 剪贴板权限被拒或不可用：走手动粘贴框
    }
    setPasteOpen((v) => !v);
  };

  /** 执行组合并：保留组内第一条（原值优先），差异进备注；日程关联同步重映射 */
  const confirmMergeGroup = (g: DupeGroup) => {
    const members = g.ids.map((id) => state.contacts.find((c) => c.id === id)).filter((c): c is Contact => Boolean(c));
    const names = members.map((m) => m.name || m.phone || m.wechat || '未命名').join('、');
    if (!window.confirm(`将 ${g.reason} 的 ${members.length} 条联系人合并为 1 条？\n${names}\n\n保留第一条的值，差异写入备注。`)) return;
    const [keepId, ...rest] = g.ids;
    const { library, idMap } = mergeGroup(state.contacts, keepId, rest);
    const schedules = state.schedules.map((s) => ({
      ...s,
      relatedContactIds: [...new Set(s.relatedContactIds.map((cid) => idMap.get(cid) ?? cid))],
    }));
    onChange({ ...state, contacts: library, schedules });
    const next = scanDupes(library);
    setDupes(next.length > 0 ? next : null);
  };

  const copyWechat = async (id: string, wx: string) => {
    try {
      await navigator.clipboard.writeText(wx);
      setCopied(id);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      // 剪贴板不可用时提示手动复制
      window.prompt('复制微信号：', wx);
    }
  };

  const save = () => {
    if (!form.name.trim() && !form.phone.trim()) return;
    const contact: Contact = { id: newId(), createdAt: todayISO(), note: '手动添加', ...form };
    onChange({ ...state, contacts: [...state.contacts, contact] });
    setForm(EMPTY_FORM);
    setAdding(false);
  };

  const remove = (id: string) => {
    if (!window.confirm('删除该联系人？')) return;
    onChange({
      ...state,
      contacts: state.contacts.filter((c) => c.id !== id),
      // 同步清理日程上的关联引用，避免悬空 id
      schedules: state.schedules.map((s) => ({
        ...s,
        relatedContactIds: s.relatedContactIds.filter((cid) => cid !== id),
      })),
    });
  };

  const f = (k: keyof typeof EMPTY_FORM) => (
    <Input
      value={form[k]}
      aria-label={`新增联系人 ${k === 'name' ? '姓名' : k === 'phone' ? '电话' : k === 'wechat' ? '微信' : k === 'company' ? '公司' : '职务'}`}
      placeholder={{ name: '姓名', phone: '电话', wechat: '微信', company: '公司', title: '职务' }[k]}
      className="text-sm"
      onChange={(e) => setForm({ ...form, [k]: e.target.value })}
      onKeyDown={(e) => e.key === 'Enter' && save()}
    />
  );

  return (
    <section id="contacts" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <Users className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold tracking-tight">联系人库</h2>
          <span className="font-mono text-xs text-muted-foreground">02 / 一键直达</span>
        </div>
        <div className="flex gap-2">
          {/* P3：CSV/Excel 导入（表头智能匹配，入库前预览+查重） */}
          <Button size="sm" variant="outline" onClick={() => importRef.current?.click()} aria-label="导入联系人表">
            <Upload className="mr-1.5 h-3.5 w-3.5" /> 导入
          </Button>
          <input
            ref={importRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            aria-label="选择联系人表文件"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportFile(file);
              e.target.value = '';
            }}
          />
          <Button size="sm" variant="outline" onClick={exportCSV} aria-label="导出联系人为 CSV">
            <Download className="mr-1.5 h-3.5 w-3.5" /> 导出
          </Button>
          {/* v1.2：从 Excel/WPS 复制单元格直接粘贴入库（剪贴板直读，失败降级手动粘贴框） */}
          <Button size="sm" variant="outline" onClick={() => void pasteImport()} aria-label="从剪贴板粘贴导入联系人" aria-expanded={pasteOpen}>
            <ClipboardPaste className="mr-1.5 h-3.5 w-3.5" /> 粘贴导入
          </Button>
          {/* v1.1：库内手动查重（同电话/同微信=强证据，同名=弱线索） */}
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDupes(dupes === null ? scanDupes(state.contacts) : null)}
            aria-expanded={dupes !== null}
            aria-label="扫描库内重复联系人"
          >
            <ScanSearch className="mr-1.5 h-3.5 w-3.5" /> 查重
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAdding(!adding)} aria-expanded={adding}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> 新增联系人
          </Button>
        </div>
      </div>

      {importErr && (
        <p className="mb-3 rounded-md border border-[#D64545]/40 bg-[#D64545]/5 p-2 font-mono text-xs text-[#D64545]" role="alert">
          {importErr}
        </p>
      )}

      {preview && (
        <div className="mb-4 max-w-3xl rounded-md border border-border p-3">
          <p className="text-sm font-medium">
            导入预览：识别 {preview.contacts.length} 位联系人
            {preview.skippedRows > 0 && `（跳过空行 ${preview.skippedRows} 行）`}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            表头匹配：{preview.matchedHeaders.join('、')}
          </p>
          {(() => {
            const st = previewStats();
            return (
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                查重结论：新增 {st.fresh} 条｜按号码合并 {st.merge} 条
                {st.sameName > 0 && `｜同名分别保存 ${st.sameName} 条`}
              </p>
            );
          })()}
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto border-t border-border pt-2">
            {preview.contacts.slice(0, 50).map((c, i) => (
              <li key={i} className="flex flex-wrap gap-x-3 font-mono text-xs text-muted-foreground">
                <b className="text-foreground">{c.name || '（待补姓名）'}</b>
                <span>{c.phone || '—'}</span>
                <span>{c.wechat || ''}</span>
                <span>{c.company} {c.title}</span>
              </li>
            ))}
            {preview.contacts.length > 50 && (
              <li className="font-mono text-xs text-muted-foreground">…… 其余 {preview.contacts.length - 50} 条略</li>
            )}
          </ul>
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={confirmImport}>确认导入</Button>
            <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>取消</Button>
          </div>
        </div>
      )}

      {dupes !== null && (
        <div className="mb-4 max-w-3xl rounded-md border border-border p-3" data-testid="dupe-panel">
          <p className="text-sm font-medium">
            查重结果：{dupes.length === 0 ? '未发现重复联系人' : `发现 ${dupes.length} 组疑似重复`}
          </p>
          {dupes.length > 0 && (
            <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
              同电话/同微信为强证据，可放心合并；同名仅弱线索，合并前请人工核对身份。
            </p>
          )}
          <ul className="mt-2 space-y-2">
            {dupes.map((g, i) => (
              <li key={i} className="flex items-start justify-between gap-2 border-t border-border pt-2">
                <div>
                  <p className="text-xs font-medium">
                    <span className={`mr-1.5 rounded-sm px-1 py-0.5 font-mono text-[10px] ${g.strong ? 'bg-[#D64545]/10 text-[#D64545]' : 'bg-[#FCCF00]/40'}`}>
                      {g.reason}
                    </span>
                    {g.ids.length} 条
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {g.ids
                      .map((id) => {
                        const c = state.contacts.find((x) => x.id === id);
                        return c ? `${c.name || '（待补姓名）'} ${c.phone || '—'} ${c.wechat || ''}`.trim() : '';
                      })
                      .join(' ｜ ')}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => confirmMergeGroup(g)}>
                  合并
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {pasteOpen && (
        <div className="mb-4 max-w-3xl rounded-md border border-border p-3" data-testid="paste-panel">
          <p className="text-sm font-medium">从 Excel / WPS 粘贴</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
            在表格软件里选中单元格复制，然后粘贴到这里（支持带表头；列：姓名/电话/微信/公司/职务/备注）。
          </p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            aria-label="粘贴联系人表格内容"
            placeholder={'姓名\t电话\t微信\t公司\n王强\t13800138000\twq123\t甲公司'}
            className="mt-2 w-full rounded-md border border-input bg-transparent p-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
          <div className="mt-2 flex gap-2">
            <Button size="sm" onClick={() => previewFromText(pasteText) && setPasteOpen(false)}>解析预览</Button>
            <Button size="sm" variant="ghost" onClick={() => { setPasteOpen(false); setPasteText(''); }}>取消</Button>
          </div>
        </div>
      )}

      {adding && (
        <div className="mb-4 grid max-w-3xl gap-2 rounded-md border border-border p-3 sm:grid-cols-5">
          {f('name')}
          {f('phone')}
          {f('wechat')}
          {f('company')}
          <div className="flex gap-2">
            {f('title')}
            <Button size="sm" onClick={save}>保存</Button>
          </div>
        </div>
      )}

      {state.contacts.length === 0 ? (
        <p className="font-mono text-sm text-muted-foreground">暂无联系人 —— 拆解一段包含联系方式的文字，或点右上角手动添加。</p>
      ) : (
        <ul className="grid gap-x-8 md:grid-cols-2">
          {state.contacts.map((c) => (
            <li key={c.id} className="border-t border-border py-3">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-base font-medium">
                  {c.name || '（待补姓名）'}
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    {c.company} {c.title}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => remove(c.id)}
                  aria-label={`删除联系人 ${c.name || c.phone}`}
                  className="text-muted-foreground transition-colors hover:text-[#D64545] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-0.5 font-mono text-sm">{c.phone || '—'}</p>
              {c.note && <p className="mt-0.5 text-xs text-muted-foreground">{c.note}</p>}
              <div className="mt-2 flex gap-2">
                {c.phone && (
                  <Button size="sm" variant="outline" asChild>
                    <a href={`tel:${c.phone}`}>
                      <Phone className="mr-1.5 h-3.5 w-3.5" /> 拨打
                    </a>
                  </Button>
                )}
                {c.wechat && (
                  <Button size="sm" variant="outline" onClick={() => copyWechat(c.id, c.wechat)}>
                    <MessageSquare className="mr-1.5 h-3.5 w-3.5" />
                    {copied === c.id ? '已复制' : '复制微信'}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
