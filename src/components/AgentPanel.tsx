import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, MoreHorizontal, RefreshCw, RotateCcw, X } from 'lucide-react';
import { SUGGESTED_PROMPTS } from '../data/mockData';
import { useAfterHoursStore } from '../store/useAfterHoursStore';

import { readable } from '../services/marketPresentation';
import type { ChatMessage } from '../types/market';

function Brief({msg}:{msg:ChatMessage}){
  if(msg.provider==='welcome'||msg.provider==='error') return <p>{msg.content}</p>;
  const observations=(msg.bullets??[]).map(readable).filter(Boolean);
  const limitation=msg.dataSource==='stale'?'These observations are stale. Check a fresh quote.':
    msg.recommendationText?readable(msg.recommendationText):'Prices can change before a swap is confirmed.';
  const blocked=msg.dataSource==='stale'||/mint conflict|no (?:jupiter )?route|swaps disabled/i.test([msg.content,limitation,msg.warning].join(' '));
  const tradeable=!blocked&&Boolean(msg.action);
  const opportunity=!blocked&&!tradeable&&/spread|gap|expansion|mover|spike/i.test([msg.content,...observations].join(' '));
  const actionLabel=blocked
    ?'Not tradeable · Route or identity verification failed.'
    :tradeable
      ?`Tradeable · ${msg.action!.fromToken} → ${msg.action!.toToken} (${msg.action!.allocationPct}%) ready in Swap.`
      :opportunity
        ?'Opportunity detected · Further verification required before execution.'
        :'Further verification required · Check a fresh route and price impact.';
  const heading='mb-1 mt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400';
  return <>
    <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">Market conclusion</h3>
    <p className="font-medium">{readable(msg.content)}</p>
    <h4 className={heading}>Key observations</h4>
    {observations.length?<ul className="list-disc space-y-1 pl-4 text-slate-200">
      {observations.slice(0,3).map((o,i)=><li key={i}>{o}</li>)}
    </ul>:<p>No current observations available.</p>}
    <h4 className={heading}>Risk assessment</h4>
    <p>{limitation}</p>
    <h4 className={heading}>Actionability</h4>
    <p className={tradeable?'text-[#A8E063]':blocked?'text-[#F16D75]':'text-amber-200'}>{actionLabel}</p>
    <details className="mt-3 text-xs text-slate-400">
      <summary className="cursor-pointer text-cyan-300">View evidence</summary>
      <ul className="mt-2 space-y-1">{observations.map((o,i)=><li key={i}>{o}</li>)}</ul>
      {msg.dataTimestamp&&<p className="mt-2">Snapshot · {new Date(msg.dataTimestamp).toLocaleString()}</p>}
      {msg.toolsUsed&&msg.toolsUsed.length>0&&<p>{msg.toolsUsed.join(' · ')}</p>}
    </details>
  </>;
}

export function AgentPanel({ onClose, mobileOverlay = false }: { onClose?: () => void; mobileOverlay?: boolean } = {}) {
  const messages = useAfterHoursStore((s) => s.messages);
  const isAgentThinking = useAfterHoursStore((s) => s.isAgentThinking);
  const sendPrompt = useAfterHoursStore((s) => s.sendPrompt);
  const clearChat = useAfterHoursStore((s) => s.clearChat);
  const syncMarkets = useAfterHoursStore((s) => s.syncMarkets);

  const [inputValue, setInputValue] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && shouldAutoScrollRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, isAgentThinking]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 80;
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inputValue.trim()) return;
    shouldAutoScrollRef.current = true;
    sendPrompt(inputValue);
    setInputValue('');
  };

  return (
    <section
      aria-label="24/7 RWA & Macro Agent"
      className={
        mobileOverlay
          ? 'flex h-full min-h-0 flex-1 flex-col bg-[#080D19] px-4 pt-3 pb-safe'
          : 'glass-panel flex min-h-0 flex-1 flex-col rounded-2xl p-4 lg:h-full lg:p-[18px]'
      }
    >
      <div className="mb-2.5 flex shrink-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {mobileOverlay && (
            <img
              src="/gecko-avatar.svg"
              alt="AfterHours"
              className="h-8 w-8 shrink-0 rounded-xl object-cover ring-1 ring-[#8DC63F]/45"
            />
          )}
          <h2 className="truncate text-lg font-semibold tracking-tight text-white sm:text-[22px]">
            24/7 RWA &amp; Macro Agent
          </h2>
        </div>

        <div className="flex items-center gap-1">
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Agent options"
              aria-expanded={menuOpen}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60 sm:min-h-0 sm:min-w-0"
            >
              <MoreHorizontal className="h-5 w-5" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 z-20 mt-1.5 w-48 rounded-xl border border-white/15 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-xl">
                <button
                  type="button"
                  onClick={() => {
                    void syncMarkets();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-200 transition hover:bg-white/10"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-emerald-400" />
                  Refresh Market Data
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearChat();
                    setMenuOpen(false);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-200 transition hover:bg-white/10"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-purple-400" />
                  Reset Briefing
                </button>
              </div>
            )}
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AfterHours Agent"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/10 bg-[#151F32] text-[#A5B2C7] transition hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`custom-scrollbar flex flex-1 flex-col gap-3.5 overflow-y-auto pr-1 ${
          mobileOverlay ? 'min-h-0' : 'min-h-[240px] max-h-[380px] lg:min-h-0 lg:max-h-none'
        }`}
      >
        {messages.map((msg) =>
            msg.role === 'user' ? (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                className="flex justify-end"
              >
                <div className="max-w-[85%] rounded-2xl border border-[#9945FF]/45 bg-[#9945FF]/15 px-4 py-2.5 text-sm font-medium text-[#F5F7FB] shadow-sm">
                  {msg.content}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22 }}
                className="flex items-start gap-3"
              >
                <img
                  src="/gecko-avatar.svg"
                  alt="AfterHours Agent"
                  className="mt-0.5 h-10 w-10 shrink-0 rounded-xl object-cover shadow-lg ring-1 ring-[#8DC63F]/45"
                />

                <div className="glass-subcard flex-1 rounded-2xl p-4 text-[13.5px] leading-relaxed text-[#F5F7FB]/90">
                  <Brief msg={msg}/>

                  <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-2 text-[11px] text-slate-400">
                    {msg.warning&&/conflict|Wormhole|mint differs/i.test(msg.warning)&&
                      <p className="text-amber-300">Solana mint conflict · Swaps disabled</p>}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono">{msg.timestamp}</span>
                        {msg.dataTimestamp && (
                          <span className="font-mono text-[10px] text-slate-500">
                            Snapshot{' '}
                            {new Date(msg.dataTimestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                              hour12: false,
                            })}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {msg.retryPrompt && (
                          <button
                            type="button"
                            onClick={() => sendPrompt(msg.retryPrompt!)}
                            className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-0.5 text-[10px] font-semibold text-white hover:border-[#8DC63F]/50"
                          >
                            <RefreshCw className="h-2.5 w-2.5" />
                            Retry
                          </button>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            msg.provider?.startsWith('gemini')
                              ? 'bg-[#8DC63F]/15 text-[#A8E063]'
                              : msg.provider?.startsWith('openai')
                                ? 'bg-[#19BFFF]/15 text-[#19BFFF]'
                                : msg.provider === 'error'
                                  ? 'bg-[#F16D75]/15 text-[#F16D75]'
                                  : 'bg-white/[0.07] text-slate-300'
                          }`}
                        >
                          {msg.provider?.startsWith('gemini')
                            ? 'Gemini'
                            : msg.provider?.startsWith('openai')
                              ? 'OpenAI'
                              : msg.provider === 'error'
                                ? 'Agent Error'
                                : msg.provider === 'welcome' ? 'AfterHours' : 'Data-based briefing'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )
          )}

          {isAgentThinking && (
            <div className="flex items-center gap-3">
              <img
                src="/gecko-avatar.svg"
                alt="AfterHours Agent"
                className="h-10 w-10 shrink-0 rounded-xl opacity-80 ring-1 ring-cyan-400/30"
              />
              <div className="glass-subcard rounded-2xl px-4 py-3 text-xs text-slate-300">
                Analyzing Solana RWA pools &amp; after-hours spreads...
              </div>
            </div>
          )}
      </div>

      <div className={`mt-3.5 shrink-0 border-t border-white/[0.06] pt-3 ${mobileOverlay ? 'pb-3' : ''}`}>
        <div className={`mb-2.5 flex gap-2 ${mobileOverlay ? 'overflow-x-auto pb-1' : 'flex-wrap'}`}>
          {(mobileOverlay ? SUGGESTED_PROMPTS : SUGGESTED_PROMPTS.slice(0, 2)).map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => sendPrompt(prompt)}
              disabled={isAgentThinking}
              className={`min-h-[40px] rounded-xl border border-white/10 bg-[#1B263B]/70 px-3.5 py-2 text-xs font-medium text-[#F5F7FB] transition hover:border-[#19BFFF]/45 hover:bg-[#1B263B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/50 disabled:opacity-50 ${
                mobileOverlay ? 'shrink-0 whitespace-nowrap' : ''
              }`}
            >
              {prompt}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="relative flex items-center">
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Ask AfterHours..."
            aria-label="Ask AfterHours"
            className="min-h-[44px] w-full rounded-full border border-white/10 bg-[#1B263B]/65 py-2.5 pl-4 pr-12 text-sm text-[#F5F7FB] placeholder-[#A5B2C7]/75 outline-none transition focus:border-[#9945FF]/60 focus:bg-[#1B263B] focus:ring-2 focus:ring-[#19BFFF]/25"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() || isAgentThinking}
            aria-label="Send prompt"
            className="absolute right-1.5 inline-flex h-9 w-9 items-center justify-center rounded-full text-[#A5B2C7] transition hover:bg-white/10 hover:text-[#19BFFF] disabled:opacity-40"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>
      </div>
    </section>
  );
}
