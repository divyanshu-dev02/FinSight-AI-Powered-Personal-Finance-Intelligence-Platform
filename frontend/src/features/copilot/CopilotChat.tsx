import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Send } from 'lucide-react';
import { completeReply, progressLabel, StreamRateLimit } from './stream';
import { QuestionMenu } from './QuestionMenu';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { api, type ApiResponse } from '@/lib/api';

type Source = { id: string; label: string; path: string };
type ChatStatus = { available: boolean; provider: string };
type Reply = { answer: string; sources: Source[] };
type Turn = Reply & { question: string; allowProvider:boolean };

const suggestions = [
  'Compare spending this month with last month',
  'How much did I spend on groceries last month?',
  'What is the progress of my savings goals?',
  'Show my account balances',
  'Show my budgets',
  'Show upcoming bills and income',
];

export function CopilotChat({ month, comparable }: { month: string; comparable: boolean }) {
  const availability = useQuery({
    queryKey: ['copilot-status'],
    queryFn: async ({ signal }) => (await api.get<ApiResponse<ChatStatus>>('/copilot/status', { signal })).data.data,
  });
  const [hindi, setHindi] = useState(false);
  const [menu, setMenu] = useState(true);
  const [input, setInput] = useState('');
  const [consentedProvider, setConsentedProvider] = useState<string>();
  const provider = availability.data?.provider;
  const consent = !!provider && consentedProvider === provider;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [stage, setStage] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();
  const [retryAt, setRetryAt] = useState<number>();
  const indicator = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const orb = indicator.current;
    if (!pending || !orb || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      orb.style.animationPlayState = entry?.isIntersecting ? 'running' : 'paused';
    });
    observer.observe(orb);
    return () => observer.disconnect();
  }, [pending]);
  const latest = useRef<HTMLElement>(null);
  useEffect(() => { latest.current?.scrollIntoView?.({ block: 'nearest' }); }, [turns]);
  const controller = useRef<AbortController>(null);

  useEffect(() => () => { controller.current?.abort(); }, []);

  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setTimeout(() => setRetryAt(undefined), Math.max(0, retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [retryAt]);

  function clear() {
    controller.current?.abort();
    controller.current = null;
    setTurns([]);
    setMenu(true);
    setInput('');
    setPending(undefined);
    setError(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await ask(input.trim());
  }

  async function ask(question: string, direct = false) {
    if (!question || controller.current) return;
    const allowProvider = !direct && consent && !retryAt;
    const request = new AbortController();
    controller.current = request;
    setStage(undefined);
    setPending(question);
    setError(undefined);
    try {
      const history = direct ? [] : turns.slice(-6).flatMap(turn => [
        { role: 'user', content: turn.question },
        { role: 'assistant', content: turn.answer },
      ]);
      const { data } = await api.post<ApiResponse<Reply> | string>('/copilot/chat', {
        question, consent: allowProvider, month, comparable, provider, history,
      }, {
        signal: request.signal,
        params: allowProvider ? { stream: true } : undefined,
        onDownloadProgress: allowProvider ? ({ event }) => {
          if (controller.current !== request || request.signal.aborted) return;
          const text = event?.target?.responseText;
          if (typeof text === 'string') {
            const next = progressLabel(text);
            if (next) setStage(next);
          }
        } : undefined,
      });
      if (!request.signal.aborted) {
        const reply = completeReply<Reply>(data);
        setTurns(current => [...current, { question, allowProvider, ...reply }]);
        setMenu(false);
        if (!direct) setInput('');
      }
    } catch (failure) {
      if (!request.signal.aborted) {
        const response = isAxiosError<ApiResponse<unknown>>(failure) ? failure.response : undefined;
        const seconds = failure instanceof StreamRateLimit ? failure.seconds : Number(response?.headers['retry-after']);
        if ((response?.status === 429 || failure instanceof StreamRateLimit) && Number.isInteger(seconds) && seconds > 0 && seconds <= 86_400) {
          setMenu(true);
          setRetryAt(Date.now() + seconds * 1000);
          setError(undefined);
        } else if (response?.status === 400 && response.data?.error?.code === 'COPILOT_UNAVAILABLE' && !allowProvider) {
          setError(hindi ? 'कृपया सूची से प्रश्न चुनें या AI चैट चालू करें।' : retryAt
            ? 'This question needs AI chat. Wait for the retry time or try a suggested question.'
            : availability.data?.available
              ? `This question needs ${provider}. Check the consent box above, then select Send again.`
              : 'AI chat is unavailable. Try a suggested question.');
        } else {
          setError(response?.data?.error?.message ?? 'Copilot could not answer right now. Try again.');
        }
      }
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setPending(undefined);
      }
    }
  }

  return (
    <section aria-labelledby="copilot-chat-title" className="copilot-chat space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="copilot-chat-title" className="text-lg font-bold text-slate-900"><span ref={indicator} className={'copilot-orb' + (pending ? ' busy' : '')} aria-hidden/>{hindi ? 'अपने रिकॉर्ड से पूछें' : 'Ask about your money'}</h2>
        {(turns.length > 0 || pending) && <button type="button" onClick={clear} className="text-sm font-semibold text-blue-700 underline">{hindi ? 'नई बातचीत' : 'New chat'}</button>}
      </div>
      {availability.isPending && <p role="status" className="text-sm text-slate-600">Checking chat availability…</p>}
      {availability.isError && <p role="alert" className="text-sm text-slate-700">
        Could not check AI chat availability. <button type="button" className="text-blue-700 underline" onClick={() => void availability.refetch()}>Retry</button>
      </p>}
      {availability.data?.available === false && <p className="text-sm text-slate-700">Use the suggested questions to check your records. AI chat is unavailable.</p>}
      <div role="log" aria-label="Copilot conversation" className="space-y-4">
        {turns.map((turn, index) => (
          <article ref={index === turns.length - 1 ? latest : undefined} key={index} className="space-y-3">
            <p className="ml-auto w-fit max-w-full whitespace-pre-wrap break-words rounded-xl bg-blue-50 px-4 py-2 text-sm text-slate-900">
              <span className="sr-only">You: </span>{turn.question}
            </p>
            <div className="space-y-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-900">
              <p className="muted">{turn.allowProvider ? (hindi?'AI की अनुमति थी · स्रोत जाँचें':'AI assistance allowed · Check sources') : (hindi?'FinSight · बाहरी AI बंद':'FinSight · External AI off')}</p>
              <p className="whitespace-pre-wrap break-words"><span className="sr-only">Copilot: </span>{turn.answer}</p>
              {turn.sources.length > 0 && (
                <ul aria-label="Sources" className="flex flex-wrap gap-2">
                  {turn.sources.map(source => (
                    <li key={source.id}>
                      <Link className="block break-words rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-blue-700 underline"
                        to={source.path}>{source.label}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </article>
        ))}
        {pending && <p role="status" className="break-words text-sm text-slate-700"><strong>{pending}</strong><br />{hindi ? 'जाँच रहे हैं…' : stage ?? 'Checking your question…'}</p>}
      </div>
      {turns.length > 0 && (
        <button type="button" aria-controls="copilot-options" aria-expanded={menu} disabled={!!pending}
          onClick={() => setMenu(value => !value)}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-blue-700">
          {hindi ? 'प्रश्न, तारीख और भाषा' : 'Questions, dates & language'}
          <ChevronDown aria-hidden size={16} className={menu ? 'rotate-180' : ''} />
        </button>
      )}
      <div id="copilot-options" hidden={!menu}>
        <QuestionMenu busy={!!pending} hindi={hindi} changeLanguage={setHindi} ask={q => void ask(q, true)} />
        {!hindi && <details open={!!retryAt} className="mt-2 text-sm text-slate-700">
          <summary className="cursor-pointer py-2 font-medium text-blue-700">Planning, balances and comparisons</summary>
          <div className="flex flex-wrap gap-2">
            {suggestions.map(question => (
              <button key={question} type="button" disabled={!!pending} onClick={() => void ask(question, true)}
                className="min-h-11 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-left text-sm text-slate-800 hover:border-blue-500">
                {question}
              </button>
            ))}
          </div>
        </details>}
      </div>
      <form className="grid min-w-0 gap-3" onSubmit={event => void submit(event)}>
        <div className="copilot-composer flex min-w-0 items-end gap-2 rounded-2xl border border-slate-300 bg-white p-2 focus-within:border-blue-500">
        <label className="min-w-0 flex-1">
          <span className="sr-only">
          {hindi ? 'अपना प्रश्न पूछें' : turns.length ? 'Ask a follow-up' : 'Ask a question'}</span>
          <textarea rows={2} onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} value={input} onChange={event => setInput(event.target.value)} maxLength={1800}
            disabled={!!pending} placeholder={hindi ? 'इस महीने कितना खर्च हुआ?' : 'Example: Spending at "Cafe" last month'}
            className="block w-full resize-y rounded-xl border-0 bg-transparent px-2 py-2 text-base sm:text-sm" />
        </label>
        <button type="submit" disabled={!input.trim() || !!pending}
          aria-label={hindi ? 'भेजें' : 'Send'} className="action-button action-primary min-h-11 min-w-11 shrink-0 justify-center">
          <Send size={17} aria-hidden /><span className="hidden sm:inline">{hindi ? 'भेजें' : 'Send'}</span>
        </button>
        </div>
        {availability.data?.available && <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={consent} disabled={!!pending} onChange={event => setConsentedProvider(event.target.checked ? provider : undefined)} />
          {hindi ? `AI चैट चालू करें। इस बातचीत और ज़रूरी वित्तीय जानकारी को ${provider} को भेजने की अनुमति दें।`
            : `Enable AI chat. Allow Copilot to send this conversation and the financial data needed to answer to ${provider}.`}
        </label>}
        {retryAt && (
          <p role="status" className="text-sm text-slate-700">
            Groq’s usage limit was reached. AI chat can be retried at {new Date(retryAt).toLocaleTimeString()}.
            The suggested questions still work without AI.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </form>
    </section>
  );
}
