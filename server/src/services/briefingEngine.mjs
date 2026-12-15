import { env } from '../config/env.mjs';
import { TARGET_ASSETS } from './assetDiscovery.mjs';
import { briefingFacts, explainBriefing } from './briefingAI.mjs';

const interval = 15 * 60_000;
const dailyLimit = 4;
const dayOf = now => new Date(now).toISOString().slice(0,10);
const equity = TARGET_ASSETS.filter(a => a.assetClass === 'tokenized_equity');

// This is a two-token sample of trailing returns, never an underlying equity forecast.
function regime(assets, now) {
  const samples = [];
  for (const cfg of equity) {
    const a = assets[cfg.symbol];
    const age = now - Date.parse(a?.lastUpdated);
    if (a?.available && a.coingeckoId === cfg.defaultId && age >= 0 && age < env.staleThresholdMs &&
        Number.isFinite(a.change24h) && Number.isFinite(a.priceUsd) && a.priceUsd > 0) {
      samples.push({ symbol: cfg.symbol, id: cfg.defaultId, change24h: a.change24h,
        observedAt: a.lastUpdated, source: a.source });
    }
  }
  let label = 'unavailable';
  if (samples.length === equity.length && samples.length >= 2) {
    label = samples.every(a => a.change24h > 0) ? 'both higher' :
      samples.every(a => a.change24h < 0) ? 'both lower' :
      samples.every(a => a.change24h === 0) ? 'both unchanged' : 'mixed';
  }
  return { label, samples };
}

export function buildBriefing(market, pools, analysis, previous, now) {
  const continuous = previous && now - previous.generatedAt <= interval + 60_000;
  const from = continuous ? previous.generatedAt : now - interval;
  const trend = regime(market.assets, now);
  const current = analysis.history.filter(r => {
    const time = Date.parse(r.timestamp);
    return time > from && time <= now && r.evidence?.length;
  });
  const ranked = current.map(r => {
    const multiple = Number.isFinite(r.thresholdMultiple) && r.thresholdMultiple >= 1 ? r.thresholdMultiple : null;
    const weight = r.confidence === 'moderate' ? 1 : 0.7;
    return { ...r, thresholdMultiple: multiple, priority: multiple === null ? null : multiple * weight };
  }).sort((a,b) => (b.priority ?? 0) - (a.priority ?? 0) || Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const poolLive = pools.state === 'live' && pools.expiresAt > now && analysis.status.pools === 'live';
  const comparison = poolLive ? analysis.comparisons[0] ?? null : null;
  const complete = poolLive && !pools.partial && ['LIVE','UPDATED'].includes(market.status) &&
    trend.label !== 'unavailable' &&
    analysis.status.market === 'evaluated' && !market.diagnostics?.analysisError;
  const coverage = complete ? 'complete' : trend.samples.length || poolLive ? 'partial' : 'unavailable';
  const prior = continuous ? { generatedAt: previous.generatedAt, regime: previous.regime.label,
    reportCount: previous.reportCount, truncated: previous.truncated, coverage: previous.coverage } : null;
  const truncated = analysis.history.length >= 100 && analysis.history.every(r => Date.parse(r.timestamp) > from);
  return { id: String(now), generatedAt: now, from, coverage, regime: trend, prior,
    reportCount: ranked.length, truncated, reports: ranked.slice(0, 3),
    sources: { pools: pools.state, partial: pools.partial, market: market.status,
      investigation: analysis.status, poolCheckedAt: pools.checkedAt ?? null },
    comparison, comparisonCount: poolLive ? analysis.comparisons.length : null,
    explanation: null };
}

export class BriefingEngine {
  constructor(history, broadcaster, { now = Date.now, explain = explainBriefing } = {}) {
    Object.assign(this, { history, broadcaster, now, explain });
    this.failed = false;
  }

  start() {
    if (this.timer) return;
    // Give the initial REST and pool scans time to complete.
    this.timer = setInterval(() => this.tick(), 30_000);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  tick() {
    try {
      const now = this.now();
      const list = this.history.state.briefings;
      const previous = list[0];
      if (previous && now - previous.generatedAt < interval && now >= previous.generatedAt) return;
      if (previous && now < previous.generatedAt) throw Error('Clock moved backwards');
      const pools = this.broadcaster.pools.snapshot();
      const analysis = this.broadcaster.investigations.snapshot(pools);
      const brief = buildBriefing(this.broadcaster.getSnapshot(), pools, analysis, previous, now);
      list.unshift(brief);
      list.length = Math.min(96, list.length);
      this.history.scheduleSave();
      this.failed = false;
    } catch {
      this.failed = true;
    }
  }

  status() {
    const now = this.now();
    const latest = this.history.state.briefings[0];
    const usage = this.history.state.briefingUsage;
    const day = dayOf(now);
    const state = this.failed ? 'failed' : !latest ? 'pending' :
      now < latest.generatedAt || now - latest.generatedAt >= interval ? 'stale' :
      latest.coverage === 'unavailable' ? 'unavailable' : 'ready';
    return { state, persistence: this.history.persistence, intervalMs: interval,
      usage: { day, attempts: usage.day === day ? usage.attempts : 0, dailyLimit } };
  }

  async annotate(brief) {
    if (this.flight && this.flightId === brief.id) return this.flight;
    if (brief.explanation) return brief.explanation;
    if (this.flight) return { state: 'pending' };
    if (!Object.keys(briefingFacts(brief)).length) return { state:'unavailable' };
    const { usage } = this.status();
    const state = this.history.state;
    if (this.history.persistence === 'failed' || state.briefingUsage.day > usage.day) return { state: 'storage-failed' };
    if (usage.attempts >= dailyLimit) return { state: 'limit-reached' };
    if (this.explain === explainBriefing && !(env.llmProvider === 'gemini' && env.geminiApiKey ||
        env.llmProvider === 'openai' && env.openaiApiKey)) return { state: 'unavailable' };
    // Reserve before sending. A timeout or malformed response still counts toward the cap.
    state.briefingUsage = { day: usage.day, attempts: usage.attempts + 1 };
    brief.explanation = { state: 'pending' };
    this.history.save();
    if (this.history.persistence !== 'saved') {
      state.briefingUsage.attempts = usage.attempts;
      brief.explanation = null;
      return { state: 'storage-failed' };
    }
    this.flightId = brief.id;
    this.flight = Promise.resolve().then(() => this.explain(brief)).catch(() => ({state:'failed'}))
      .then(result => {
        brief.explanation = result;
        this.history.save();
        return result;
      }).finally(() => { this.flight = null; });
    return this.flight;
  }

  async reply(useAI) {
    const brief = this.history.state.briefings[0];
    const { state } = this.status();
    const base = { action: null, provider: 'afterhours-monitor', toolsUsed: ['Market briefings'],
      timestamp: new Date(this.now()).toISOString(), feedStatus: 'UNVERIFIED' };
    if (!brief || state !== 'ready') return { ...base, content: 'Market briefing · ' + state +
      '. A current monitored sample is required.', feedStatus: state === 'stale' ? 'STALE' : 'UNVERIFIED' };
    const ai = useAI ? await this.annotate(brief) : brief.explanation;
    if (brief !== this.history.state.briefings[0] || this.status().state !== 'ready') return this.reply(false);
    const bullets = [];
    const { regime, comparison } = brief;
    const direction={
      mixed:'NVDAx and TSLAx showed mixed momentum over the past 24 hours.',
      'both higher':'NVDAx and TSLAx both gained over the past 24 hours.',
      'both lower':'NVDAx and TSLAx both declined over the past 24 hours.',
      'both unchanged':'NVDAx and TSLAx were unchanged over the past 24 hours.'
    };
    const content=direction[regime.label] ?? (comparison
      ? 'Sampled '+comparison.symbol+' prices differed across Solana venues.'
      : 'The available sample is too narrow to establish a market direction.');
    if(regime.samples.length) bullets.push(regime.samples.map(s=>s.symbol+' '+(s.change24h>0?'+':'')+
      s.change24h.toFixed(2)+'%').join(' · ')+' over 24h.');
    if(comparison) bullets.push(comparison.symbol+' showed the largest sampled gap of '+
      comparison.gapPct.toFixed(2)+'% between '+comparison.low.dex+' and '+comparison.high.dex+'.');
    for(const r of brief.reports.slice(0,2)) bullets.push('Earlier alert · '+r.summary);
    const risk=[brief.coverage!=='complete'?'Coverage is incomplete.':'',
      ai?.state==='ready'?ai.text:comparison?'Fees, slippage and timing can erase the observed gap.':
      'Two equity tokens provide a narrow view of the market.'].filter(Boolean).join(' ');
    return { ...base, content, recommendationText:risk, dataTimestamp:new Date(brief.generatedAt).toISOString(),
      briefingId: brief.id, bullets, provider: ai?.provider ?? base.provider,
      warning: [ai && ai.state !== 'ready' ? 'AI explanation ' + ai.state + '.' : '',
        this.history.persistence === 'failed' ? 'History storage failed.' : ''].filter(Boolean).join(' ') || undefined };
  }
}
