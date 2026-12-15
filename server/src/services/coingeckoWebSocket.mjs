import { env } from '../config/env.mjs';

const CHANNEL_IDENTIFIER = JSON.stringify({ channel: 'CGSimplePrice' });

export class CoinGeckoWebSocketClient {
  constructor({ onTick, onStatusChange }) {
    this.onTick = onTick;
    this.onStatusChange = onStatusChange;

    this.ws = null;
    this.coinIds = [];
    this.stopped = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.lastEventKeyById = new Map();
  }

  start(coinIds) {
    this.coinIds = [...coinIds];
    this.stopped = false;
    if (!env.isPro || !env.coingeckoApiKey) {
      this.onStatusChange(false, 'WebSocket requires a CoinGecko Pro API key');
      return;
    }
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.detach();
  }

  detach() {
    const socket = this.ws;
    this.ws = null;
    if (!socket) return;
    socket.onmessage = socket.onopen = socket.onclose = socket.onerror = null;
    try { socket.close(); } catch { /* Already closed */ }
  }

  recover(reason) {
    if (this.stopped) return;
    this.detach();
    this.onStatusChange(false, reason);
    this.scheduleReconnect();
  }

  checkHealth(now = Date.now()) {
    if (!this.ws || this.stopped) return;
    if (now - this.lastMessageMs >= 45_000) {
      this.recover('CoinGecko WebSocket heartbeat timed out');
    } else if (now - this.lastPriceMs >= env.staleThresholdMs) {
      this.recover('CoinGecko WebSocket has no fresh price updates');
    }
  }

  connect() {
    if (this.stopped) return;
    let socket;
    try {
      const url = new URL(env.wsUrl);
      url.searchParams.set('x_cg_pro_api_key', env.coingeckoApiKey);
      socket = new WebSocket(url.toString());
    } catch {
      this.recover('WebSocket initialization failed');
      return;
    }
    this.ws = socket;
    this.lastMessageMs = this.lastPriceMs = Date.now();
    this.lastEventKeyById.clear();
    const send = payload => {
      try { socket.send(JSON.stringify(payload)); }
      catch { this.recover('CoinGecko subscription failed'); }
    };
    socket.onopen = () => {
      if (this.ws === socket) send({ command: 'subscribe', identifier: CHANNEL_IDENTIFIER });
    };
    socket.onmessage = event => {
      if (this.ws !== socket) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      const now = Date.now();
      this.lastFrameMs = this.lastMessageMs = now;
      if (msg.type === 'ping') return;
      if (msg.type === 'reject_subscription' || msg.type === 'disconnect') {
        this.recover('CoinGecko stream subscription unavailable');
        return;
      }
      if (msg.type === 'confirm_subscription') {
        send({ command: 'message', identifier: CHANNEL_IDENTIFIER,
          data: JSON.stringify({ coin_id: this.coinIds, action: 'set_tokens' }) });
        if (this.ws === socket) this.onStatusChange(true);
        return;
      }
      if (msg.c !== 'C1' || !this.coinIds.includes(msg.i) || (msg.vs && msg.vs !== 'usd') ||
          !Number.isFinite(msg.p) || msg.p <= 0 || !Number.isFinite(msg.t) ||
          msg.t * 1000 > now || now - msg.t * 1000 >= env.staleThresholdMs) return;
      const key = msg.t + ':' + msg.p;
      if (this.lastEventKeyById.get(msg.i) === key) return;
      this.lastEventKeyById.set(msg.i, key);
      this.lastPriceMs = now;
      this.reconnectAttempts = 0;
      this.onTick({
        coingeckoId: msg.i, priceUsd: msg.p, epochSec: msg.t,
        change24h: Number.isFinite(msg.pp) ? Number(msg.pp.toFixed(2)) : null,
        volume24hUsd: Number.isFinite(msg.v) ? msg.v : null,
        marketCapUsd: Number.isFinite(msg.m) ? msg.m : null,
      });
    };
    socket.onerror = () => {
      if (this.ws === socket) this.recover('CoinGecko WebSocket error');
    };
    socket.onclose = () => {
      if (this.ws === socket) this.recover('CoinGecko WebSocket disconnected');
    };
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delayMs = Math.min(30_000, 1000 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }
}
