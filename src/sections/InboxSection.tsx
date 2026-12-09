import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { Lightbulb, User, CalendarDays, FolderKanban, Table2, Inbox, Plug } from 'lucide-react';
import { parseInput, fakeThinking, DEMO_INPUT, newId, todayISO } from '@/lib/mockAi';
import { mergeContacts } from '@/lib/merge';
import {
  loadLlmConfig,
  saveLlmConfig,
  parseWithLlm,
  testConnection,
  DEFAULT_ENDPOINT,
  DEFAULT_MODEL,
  type LlmConfig,
} from '@/lib/llm';
import type { ParsedDraft, AppState } from '@/types';

interface Props {
  state: AppState;
  onCommit: (next: AppState) => void;
}

/**
 * 收件箱：原始输入 → 模拟 AI 拆解 → 确认卡片 → 人工审批后落库。
 * 确认卡片是可靠性的根基：拆解不直接入库，必须人工确认。
 */
export default function InboxSection({ state, onCommit }: Props) {
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<ParsedDraft | null>(null);
  const [thinking, setThinking] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [mergedCount, setMergedCount] = useState(0); // 本次入库合并掉的重复联系人数
  const [engineNote, setEngineNote] = useState('');
  const [engineNoteIsError, setEngineNoteIsError] = useState(false);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [llmCfg, setLlmCfg] = useState<LlmConfig | null>(() => loadLlmConfig());
  const [cfgDraft, setCfgDraft] = useState<LlmConfig>(
    () => loadLlmConfig() ?? { endpoint: DEFAULT_ENDPOINT, apiKey: '', model: DEFAULT_MODEL }
  );

  // 确认卡片采用"浅拷贝 + 行级开关"：取消勾选的行不入库
  const [skipped, setSkipped] = useState<Set<string>>(new Set());

  const runParse = async () => {
    if (!text.trim()) return;
    setThinking(true);
    setCommitted(false);
    setEngineNoteIsError(false);
    if (llmCfg?.apiKey) {
      // 已配置真实大模型：任意文本都能拆解、分析、猜测（可推断的）
      setEngineNote(`正在调用 ${llmCfg.model} 拆解…`);
      const t0 = Date.now();
      try {
        setDraft(
          await parseWithLlm(text, llmCfg, (chars, phase) =>
            // 流式：思考阶段显示"深度思考 N 字"，出答案后显示"已接收 N 字"，全程无黑箱
            setEngineNote(
              phase === 'thinking'
                ? `正在调用 ${llmCfg.model} 深度思考…已思考 ${chars} 字`
                : `正在调用 ${llmCfg.model} 拆解…已接收 ${chars} 字`
            )
          )
        );
        // 显示实际耗时：便于定量反馈"还是慢"（模型名+秒数一目了然）
        setEngineNote(`由大模型 ${llmCfg.model} 拆解（耗时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
      } catch (e) {
        setDraft(parseInput(text));
        setEngineNoteIsError(true);
        const reason = e instanceof Error ? e.message : String(e);
        // 打印实际生效的配置指纹（Key 只露尾号 4 位），让用户/开发者一眼看出是不是配置错位
        const eff = llmCfg;
        const keyTail = eff?.apiKey ? `…${eff.apiKey.slice(-4)}` : '(空)';
        const fingerprint = `实际调用：${eff?.endpoint} ｜ 模型 ${eff?.model} ｜ Key 尾号 ${keyTail}`;
        const hint = reason.includes('401')
          ? `【Key 无效】${fingerprint}。请核对：① 尾号是否与你在控制台复制的 Key 一致 ② Key 来源与端点是否匹配——点设置面板"快速预设"一键切换（开放平台 sk- 配 api.moonshot.cn；Kimi Code 订阅 sk-kimi- 配 api.kimi.com/coding）③ Key 是否已在控制台重置`
          : `请展开下方"AI 接口设置"点"测试连接"排查。${fingerprint}`;
        setEngineNote(`大模型调用失败，已回退内置演示引擎。失败原因：${reason} —— ${hint}`);
      }
    } else {
      // 未配置：内置演示引擎（仅识别示例文本，其余保守兜底）
      await fakeThinking();
      setDraft(parseInput(text));
      setEngineNoteIsError(true);
      setEngineNote('当前是内置演示引擎（仅识别示例文本）。要拆解任意文字，请展开下方"AI 接口设置"填入 API Key');
    }
    setSkipped(new Set());
    setThinking(false);
  };

  const toggle = (key: string) => {
    setSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // 模块级整组勾选/跳过：key 形如 c-0、s-1……
  const setModuleSkipped = (prefix: 'c' | 's' | 'p' | 'd', count: number, skipAll: boolean) => {
    setSkipped((prev) => {
      const next = new Set(prev);
      for (let i = 0; i < count; i++) {
        const key = `${prefix}-${i}`;
        if (skipAll) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };

  const moduleAllSkipped = (prefix: 'c' | 's' | 'p' | 'd', count: number) =>
    count > 0 && Array.from({ length: count }, (_, i) => skipped.has(`${prefix}-${i}`)).every(Boolean);

  // ISO → datetime-local 输入框值（本地时区）
  const toLocalInput = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  const patchDraft = (updater: (d: ParsedDraft) => ParsedDraft) => {
    // 自审修复（低）：不用 structuredClone（Safari <15.4 不存在），
    // JSON 深拷贝对本项目纯 JSON 可序列化的草稿类型完全等价
    setDraft((d) => (d ? updater(JSON.parse(JSON.stringify(d)) as ParsedDraft) : d));
  };

  const commit = () => {
    if (!draft) return;
    // V7-02 联系人查重规则已抽为公共模块 mergeContacts（P3），AI 拆解与文件导入共用。
    // 强证据 = 电话/微信全库精确匹配才自动合并；同名无特征吻合不合并，分别保留。
    const incoming = draft.contacts.filter((_, i) => !skipped.has(`c-${i}`));
    const { library: mergedLibrary, finalIds, mergedCount } = mergeContacts(state.contacts, incoming);
    // 还原成按草稿下标对齐（被跳过的为 null），日程关联用
    const finalIdsByDraftIdx: Array<string | null> = [];
    let k = 0;
    draft.contacts.forEach((_, i) => {
      if (skipped.has(`c-${i}`)) finalIdsByDraftIdx.push(null);
      else finalIdsByDraftIdx.push(finalIds[k++] ?? null);
    });

    const schedules = draft.schedules
      .map((s, i) => {
        if (skipped.has(`s-${i}`)) return null;
        // V7-09：日程按确认卡片勾选的联系人逐条关联（contactRefs = 草稿内联系人下标），不再全量关联
        const related = [
          ...new Set(
            (s.contactRefs ?? [])
              .map((r) => finalIdsByDraftIdx[r])
              .filter((x): x is string => Boolean(x))
          ),
        ];
        const { contactRefs: _drop, ...rest } = s;
        return { ...rest, id: newId(), createdAt: todayISO(), relatedContactIds: related };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    const projects = draft.projects
      .map((p, i) =>
        skipped.has(`p-${i}`)
          ? null
          : { ...p, id: newId(), createdAt: todayISO(), subtasks: p.subtasks.map((st) => ({ ...st, id: newId() })) }
      )
      .filter((p): p is NonNullable<typeof p> => p !== null);

    const dataTasks = draft.dataTasks
      .map((t, i) =>
        skipped.has(`d-${i}`)
          ? null
          : { ...t, id: newId(), createdAt: todayISO(), status: '待授权' as const, result: '' }
      )
      .filter((t): t is NonNullable<typeof t> => t !== null);

    onCommit({
      contacts: mergedLibrary,
      schedules: [...state.schedules, ...schedules],
      projects: [...state.projects, ...projects],
      dataTasks: [...state.dataTasks, ...dataTasks],
      // GPT 审查 F-02 修复：未识别原文随确认一并持久保存，不再丢弃
      pendingNotes: [
        ...state.pendingNotes,
        ...draft.unmatchedNotes.map((text) => ({
          id: newId(),
          text,
          createdAt: todayISO(),
          resolved: false,
        })),
      ],
    });
    setMergedCount(mergedCount);
    setCommitted(true);
    setDraft(null);
  };

  const fieldCls =
    'border-0 border-b border-dashed border-border bg-transparent px-1 py-0.5 text-sm focus-visible:ring-0 focus-visible:border-primary rounded-none';

  return (
    <section id="inbox" className="border-t border-foreground/15 pt-6">
      <div className="mb-4 flex items-baseline gap-3">
        <Inbox className="h-4 w-4 translate-y-0.5 text-primary" aria-hidden />
        <h2 className="text-lg font-semibold tracking-tight">收件箱 · AI 拆解</h2>
        <span className="font-mono text-xs text-muted-foreground">01 / 原始输入 → 确认卡片</span>
      </div>

      <div className="max-w-3xl space-y-3">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="把一段工作安排原文粘贴到这里：可以混着接待、联系人、项目、数据处理……"
          rows={5}
          className="resize-y text-sm leading-relaxed"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={runParse} disabled={thinking || !text.trim()}>
            {thinking ? (
              <>
                <Spinner className="mr-2" /> 拆解中…
              </>
            ) : (
              'AI 拆解'
            )}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setText(DEMO_INPUT);
              setDraft(null);
              setCommitted(false);
            }}
          >
            <Lightbulb className="mr-2 h-4 w-4" /> 填入示例段落
          </Button>
          {committed && (
            <span className="font-mono text-xs text-green-700">
              已入库，见下方各模块 ↓{mergedCount > 0 && `（联系人查重：合并重复 ${mergedCount} 条，未新建）`}
            </span>
          )}
        </div>
        <p
          className={`font-mono text-xs leading-relaxed ${
            engineNoteIsError ? 'rounded-sm bg-[#D64545]/10 px-2 py-1.5 text-[#D64545]' : 'text-muted-foreground'
          }`}
          role={engineNoteIsError ? 'alert' : undefined}
        >
          {engineNote ||
            '在下方"AI 接口设置"填入你自己的 API Key 后，任意工作安排都能由真实大模型拆解分析；未配置时使用内置演示引擎。'}
        </p>

        {/* AI 接口设置：Key 只存本机浏览器，不经过任何第三方 */}
        <details className="max-w-3xl rounded-md border border-border p-3">
          <summary className="flex cursor-pointer select-none items-center gap-2 text-xs font-medium text-muted-foreground hover:text-foreground">
            <Plug className="h-3.5 w-3.5" /> AI 接口设置（连接真实大模型）
            {llmCfg?.apiKey && <span className="text-muted-foreground">已配置 {llmCfg.model}（点"测试连接"验证）</span>}
          </summary>
          <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr]">
            {/* 快速预设：两套 Key 体系互不通用（开放平台 sk- 走 api.moonshot.cn，Kimi Code 订阅 sk-kimi- 走 /coding），
                一键切换端点+模型，避免混用导致的 401 */}
            <div className="flex flex-wrap items-center gap-2 md:col-span-2">
              <span className="font-mono text-[11px] text-muted-foreground">快速预设：</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() => setCfgDraft({ ...cfgDraft, endpoint: DEFAULT_ENDPOINT, model: DEFAULT_MODEL })}
              >
                Moonshot 开放平台
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-6 px-2 text-xs"
                onClick={() =>
                  setCfgDraft({ ...cfgDraft, endpoint: 'https://api.kimi.com/coding/v1', model: 'kimi-for-coding' })
                }
              >
                Kimi Code 订阅（sk-kimi- 开头的 Key）
              </Button>
            </div>
            <p className="font-mono text-[11px] leading-relaxed text-muted-foreground md:col-span-2">
              注意：Kimi Code 端点（api.kimi.com/coding）未开放浏览器跨域访问，直连会报"连接失败"，
              浏览器内请使用 Moonshot 开放平台 Key（platform.moonshot.cn 控制台申请，sk- 开头）。
            </p>
            <label className="block">
              <span className="mb-0.5 block font-mono text-[11px] text-muted-foreground">接口地址（OpenAI 兼容）</span>
              <input
                className="w-full rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={cfgDraft.endpoint}
                onChange={(e) => setCfgDraft({ ...cfgDraft, endpoint: e.target.value })}
                placeholder={DEFAULT_ENDPOINT}
              />
            </label>
            <label className="block">
              <span className="mb-0.5 block font-mono text-[11px] text-muted-foreground">模型名</span>
              <input
                className="w-full rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={cfgDraft.model}
                onChange={(e) => setCfgDraft({ ...cfgDraft, model: e.target.value })}
                placeholder={DEFAULT_MODEL}
                list="llm-model-options"
              />
              <datalist id="llm-model-options">
                {modelOptions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              <span className="mt-0.5 block font-mono text-[11px] text-muted-foreground">
                速度优先选 kimi-k3（拆解足够快）；需要深度推理再选 kimi-k3.1-pro
              </span>
            </label>
            <label className="block md:col-span-2">
              <span className="mb-0.5 block font-mono text-[11px] text-muted-foreground">
                API Key（仅保存在本机浏览器，调用时直接发往模型服务商）
              </span>
              <input
                type="password"
                className="w-full rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                value={cfgDraft.apiKey}
                onChange={(e) => setCfgDraft({ ...cfgDraft, apiKey: e.target.value })}
                placeholder="sk-...（开放平台）或 sk-kimi-...（Kimi Code 订阅）"
              />
            </label>
            <div className="flex flex-wrap items-center gap-2 md:col-span-2">
              <Button
                size="sm"
                onClick={() => {
                  // 粘贴的 Key 常带首尾空格/换行，保存前去除
                  const cleaned = { ...cfgDraft, apiKey: cfgDraft.apiKey.trim() };
                  saveLlmConfig(cleaned.apiKey ? cleaned : null);
                  setLlmCfg(loadLlmConfig());
                  setConnStatus(null);
                }}
              >
                保存
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={testing || !cfgDraft.apiKey.trim()}
                onClick={async () => {
                  setTesting(true);
                  setConnStatus(null);
                  try {
                    const { msg, models } = await testConnection(cfgDraft);
                    setModelOptions(models);
                    // 模型名校验：配置的模型已下架/无权限时（404），自动换成可用列表里的首选
                    let model = cfgDraft.model.trim();
                    let switched = '';
                    if (models.length > 0 && !models.includes(model)) {
                      // 速度优先：拆解是信息提取任务，kimi-k3 比 k3.1-pro 快一个量级
                      model =
                        models.find((m) => m === 'kimi-k3') ??
                        models.find((m) => m === 'kimi-k3.1-pro') ??
                        models.find((m) => m.startsWith('kimi') && !m.includes('embed')) ??
                        models[0];
                      switched = `；模型已自动切换为 ${model}（原模型已下架或无权限）`;
                    }
                    // 测试通过即自动保存，避免"测的是新配置、拆解用的还是旧配置"的错位
                    const cleaned = { ...cfgDraft, model, apiKey: cfgDraft.apiKey.trim() };
                    setCfgDraft(cleaned);
                    saveLlmConfig(cleaned);
                    setLlmCfg(loadLlmConfig());
                    setConnStatus({ ok: true, msg: msg + switched });
                  } catch (e) {
                    setConnStatus({ ok: false, msg: e instanceof Error ? e.message : String(e) });
                  }
                  setTesting(false);
                }}
              >
                {testing ? '测试中…' : '测试连接'}
              </Button>
              {llmCfg?.apiKey && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    saveLlmConfig(null);
                    setLlmCfg(null);
                    setCfgDraft({ endpoint: DEFAULT_ENDPOINT, apiKey: '', model: DEFAULT_MODEL });
                  }}
                >
                  清除
                </Button>
              )}
            </div>
            {connStatus && (
              <p className={`mt-2 font-mono text-xs leading-relaxed md:col-span-2 ${connStatus.ok ? 'text-[#2F9E63]' : 'text-[#D64545]'}`}>
                {connStatus.ok ? `✓ ${connStatus.msg}（配置已自动保存，可直接拆解）` : `✗ 连接失败：${connStatus.msg}`}
              </p>
            )}
          </div>
        </details>
      </div>

      {draft && (
        <div className="mt-6 max-w-3xl space-y-5">
          {/* 第 2 步：核查流程。确认前任何内容都不会写入下方栏目 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-primary pt-3">
            <div>
              <h3 className="text-sm font-semibold">第 ② 步 · 逐项核查修改</h3>
              <p className="font-mono text-[11px] text-muted-foreground">
                在下方各模块中直接点击修改；不需要的条目取消勾选。全部确认后才入库
              </p>
            </div>
            <Button size="sm" onClick={commit}>
              第 ③ 步 · 全部确认，一键入库
            </Button>
          </div>

          {/* 联系人 */}
          {draft.contacts.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <User className="h-3.5 w-3.5" /> 联系人（电话/微信为原文照录，请重点核对）
                <button
                  type="button"
                  className="ml-auto font-mono text-[11px] text-primary hover:underline"
                  onClick={() => setModuleSkipped('c', draft.contacts.length, !moduleAllSkipped('c', draft.contacts.length))}
                >
                  {moduleAllSkipped('c', draft.contacts.length) ? '全选' : '全不选'}
                </button>
              </p>
              <div className="space-y-2">
                {draft.contacts.map((c, i) => {
                  // V7-02：落库前预览合并决定——强证据（电话/微信精确匹配）才自动合并；
                  // 同名但无特征吻合不合并，分别保留
                  const featureHit = state.contacts.find(
                    (e) => (c.phone && e.phone === c.phone) || (c.wechat && e.wechat === c.wechat)
                  );
                  // 姓名还指向库中另一个人 → 身份冲突，必须显著提示（GPT V7-02：不能无声强行选择）
                  const nameHit = state.contacts.find((e) => c.name && e.name === c.name && e.id !== featureHit?.id);
                  const sameName = !featureHit && nameHit;
                  return (
                  <div
                    key={`c-${i}`}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border py-2 text-sm"
                  >
                    <Checkbox
                      checked={!skipped.has(`c-${i}`)}
                      onCheckedChange={() => toggle(`c-${i}`)}
                      aria-label={`包含联系人 ${c.name || i + 1}`}
                    />
                    <Input
                      className={fieldCls + ' w-20'}
                      value={c.name}
                      aria-label={`联系人${i + 1} 姓名`}
                      placeholder="姓名"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.contacts[i].name = e.target.value;
                          return d;
                        })
                      }
                    />
                    <span className="rounded-sm bg-[#FCCF00]/60 px-1.5 py-0.5 font-mono text-xs">{c.phone || '未识别'}</span>
                    <Input
                      className={fieldCls + ' w-28 font-mono'}
                      value={c.wechat}
                      aria-label={`联系人${i + 1} 微信号`}
                      placeholder="微信"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.contacts[i].wechat = e.target.value;
                          return d;
                        })
                      }
                    />
                    <Input
                      className={fieldCls + ' w-24'}
                      value={c.company}
                      aria-label={`联系人${i + 1} 公司`}
                      placeholder="公司"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.contacts[i].company = e.target.value;
                          return d;
                        })
                      }
                    />
                    <Input
                      className={fieldCls + ' w-20'}
                      value={c.title}
                      aria-label={`联系人${i + 1} 职务`}
                      placeholder="职务"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.contacts[i].title = e.target.value;
                          return d;
                        })
                      }
                    />
                    {/* 查重预览徽标：入库前可见合并去向，而非事后才知道 */}
                    {featureHit && (
                      <span className="rounded-sm bg-[#2F9E63]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#2F9E63]">
                        ↔ 将合并到库中已有：{featureHit.name}
                      </span>
                    )}
                    {sameName && (
                      <span className="rounded-sm bg-[#FCCF00]/20 px-1.5 py-0.5 font-mono text-[11px] text-[#8a6d00]">
                        ⚠ 库中有同名「{sameName.name}」，将分别保存
                      </span>
                    )}
                    {featureHit && nameHit && (
                      <span className="rounded-sm bg-[#D64545]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#D64545]">
                        ⚠ 号码吻合「{featureHit.name}」但同名「{nameHit.name}」也在库中——将按号码合并，请核对（不认可请取消勾选）
                      </span>
                    )}
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 日程/接待 */}
          {draft.schedules.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <CalendarDays className="h-3.5 w-3.5" /> 日程 · 接待安排
                <button
                  type="button"
                  className="ml-auto font-mono text-[11px] text-primary hover:underline"
                  onClick={() => setModuleSkipped('s', draft.schedules.length, !moduleAllSkipped('s', draft.schedules.length))}
                >
                  {moduleAllSkipped('s', draft.schedules.length) ? '全选' : '全不选'}
                </button>
              </p>
              {draft.schedules.map((s, i) => (
                <div key={`s-${i}`} className="space-y-1 border-t border-border py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={!skipped.has(`s-${i}`)}
                      onCheckedChange={() => toggle(`s-${i}`)}
                      aria-label={`包含日程 ${i + 1}`}
                    />
                    <Input
                      className={fieldCls + ' flex-1'}
                      value={s.title}
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.schedules[i].title = e.target.value;
                          return d;
                        })
                      }
                    />
                  </div>
                  {/* 核查流程中时间/地点/规格均可直接修改 */}
                  <div className="flex flex-wrap items-center gap-2 pl-7">
                    <input
                      type="datetime-local"
                      aria-label={`日程${i + 1} 时间`}
                      className={fieldCls + ' font-mono text-xs'}
                      value={toLocalInput(s.datetime)}
                      onChange={(e) => {
                        const v = e.target.value;
                        patchDraft((d) => {
                          const dt = new Date(v);
                          if (!Number.isNaN(dt.getTime())) d.schedules[i].datetime = dt.toISOString();
                          return d;
                        });
                      }}
                    />
                    <Input
                      className={fieldCls + ' w-24 text-xs'}
                      value={s.location}
                      aria-label={`日程${i + 1} 地点`}
                      placeholder="地点"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.schedules[i].location = e.target.value;
                          return d;
                        })
                      }
                    />
                    <Input
                      className={fieldCls + ' w-32 text-xs'}
                      value={s.spec}
                      aria-label={`日程${i + 1} 规格`}
                      placeholder="接待规格"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.schedules[i].spec = e.target.value;
                          return d;
                        })
                      }
                    />
                    <Input
                      className={fieldCls + ' w-20 text-xs'}
                      value={s.person ?? ''}
                      aria-label={`日程${i + 1} 个人负责人`}
                      placeholder="个人（可空）"
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.schedules[i].person = e.target.value.trim() || undefined;
                          return d;
                        })
                      }
                    />
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {new Date(s.datetime).toLocaleString('zh-CN', { weekday: 'long' })}
                    </span>
                    {/* V7-09：逐条勾选关联联系人（默认预勾姓名出现在标题/规格中的），不再全量关联 */}
                    {draft.contacts.length > 0 && (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                        关联：
                        {draft.contacts.map((c, ci) => (
                          <label key={ci} className="flex items-center gap-0.5">
                            <input
                              type="checkbox"
                              className="h-3 w-3 accent-primary"
                              checked={(s.contactRefs ?? []).includes(ci)}
                              aria-label={`日程${i + 1} 关联联系人 ${c.name || ci + 1}`}
                              onChange={(e) =>
                                patchDraft((d) => {
                                  const refs = d.schedules[i].contactRefs ?? [];
                                  d.schedules[i].contactRefs = e.target.checked
                                    ? [...refs, ci]
                                    : refs.filter((x) => x !== ci);
                                  return d;
                                })
                              }
                            />
                            {c.name || `#${ci + 1}`}
                          </label>
                        ))}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* 项目任务 */}
          {draft.projects.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <FolderKanban className="h-3.5 w-3.5" /> 项目流程 · 将生成可编辑进度的子任务
                <button
                  type="button"
                  className="ml-auto font-mono text-[11px] text-primary hover:underline"
                  onClick={() => setModuleSkipped('p', draft.projects.length, !moduleAllSkipped('p', draft.projects.length))}
                >
                  {moduleAllSkipped('p', draft.projects.length) ? '全选' : '全不选'}
                </button>
              </p>
              {draft.projects.map((p, i) => (
                <div key={`p-${i}`} className="border-t border-border py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      checked={!skipped.has(`p-${i}`)}
                      onCheckedChange={() => toggle(`p-${i}`)}
                      aria-label={`包含项目 ${p.name}`}
                    />
                    <Badge variant="outline">{p.dept}</Badge>
                    <Input
                      className={fieldCls + ' flex-1'}
                      value={p.name}
                      aria-label={`项目${i + 1} 名称`}
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.projects[i].name = e.target.value;
                          return d;
                        })
                      }
                    />
                  </div>
                  <ul className="mt-1.5 space-y-1 pl-7">
                    {p.subtasks.map((st, j) => (
                      <li key={j} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                        <span className="h-1 w-1 rounded-full bg-primary" aria-hidden />
                        <Input
                          className={fieldCls + ' flex-1 text-xs'}
                          value={st.title}
                          aria-label={`项目${i + 1} 子任务${j + 1}`}
                          onChange={(e) =>
                            patchDraft((d) => {
                              d.projects[i].subtasks[j].title = e.target.value;
                              return d;
                            })
                          }
                        />
                        <span className="font-mono text-[11px]">
                          {st.ownerPerson && <b className="text-foreground">{st.ownerPerson} </b>}
                          {st.ownerDept}
                          {st.coDepts.length > 0 && `+${st.coDepts.join('+')}`} · {st.due}
                          {st.stage && (
                            <span className="ml-1 rounded-sm border border-primary/40 px-1 text-[10px] text-primary">
                              {st.stage}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {/* 数据处理 */}
          {draft.dataTasks.length > 0 && (
            <div>
              <p className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                <Table2 className="h-3.5 w-3.5" /> 数据处理（授权后方可执行）
                <button
                  type="button"
                  className="ml-auto font-mono text-[11px] text-primary hover:underline"
                  onClick={() => setModuleSkipped('d', draft.dataTasks.length, !moduleAllSkipped('d', draft.dataTasks.length))}
                >
                  {moduleAllSkipped('d', draft.dataTasks.length) ? '全选' : '全不选'}
                </button>
              </p>
              {draft.dataTasks.map((t, i) => (
                <div key={`d-${i}`} className="space-y-1 border-t border-border py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <Checkbox
                      checked={!skipped.has(`d-${i}`)}
                      onCheckedChange={() => toggle(`d-${i}`)}
                      aria-label={`包含数据任务 ${t.title}`}
                    />
                    <Input
                      className={fieldCls + ' w-56 text-sm'}
                      value={t.title}
                      aria-label={`数据任务${i + 1} 标题`}
                      onChange={(e) =>
                        patchDraft((d) => {
                          d.dataTasks[i].title = e.target.value;
                          return d;
                        })
                      }
                    />
                    <Badge className="bg-primary text-primary-foreground hover:bg-primary">难度：{t.difficulty}</Badge>
                    <span className="font-mono text-xs text-muted-foreground">
                      {t.person && <b className="text-foreground">{t.person} </b>}
                      {t.dept} · {t.due}
                    </span>
                  </div>
                  <p className="pl-7 text-xs text-muted-foreground">评级理由：{t.difficultyReason}</p>
                </div>
              ))}
            </div>
          )}

          {/* 未识别内容 */}
          {draft.unmatchedNotes.length > 0 && (
            <div className="border-t border-dashed border-[#D64545]/50 pt-2">
              <p className="mb-1 text-xs font-medium text-[#D64545]">待人工补充（模拟引擎未识别，未做任何猜测）</p>
              {draft.unmatchedNotes.map((n, i) => (
                <p key={i} className="font-mono text-xs leading-relaxed text-muted-foreground">
                  {n}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
