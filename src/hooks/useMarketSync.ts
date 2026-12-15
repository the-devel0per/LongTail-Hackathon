import { useEffect } from 'react';
import { subscribeMarketStream } from '../services/coingecko';
import { useAfterHoursStore } from '../store/useAfterHoursStore';

const REST_FALLBACK_INTERVAL_MS = 60_000;

export function useMarketSync() {
  const syncMarkets = useAfterHoursStore((s) => s.syncMarkets);
  const applyStreamSnapshot = useAfterHoursStore((s) => s.applyStreamSnapshot);
  const applyStreamTick = useAfterHoursStore((s) => s.applyStreamTick);
  const markStreamDisconnected = useAfterHoursStore((s) => s.markStreamDisconnected);

  useEffect(() => {
    void syncMarkets();

    const unsubscribe = subscribeMarketStream({
      onSnapshot: (snap) => applyStreamSnapshot(snap),
      onTick: (tick) => applyStreamTick(tick),
      onStatus: (snap) => applyStreamSnapshot(snap),
      onDisconnect: () => markStreamDisconnected(),
    });

    // Check locally even when the browser loses its stream without an error.
    const expire = () => useAfterHoursStore.getState().expireMarkets();
    const clock = window.setInterval(expire, 5000);
    document.addEventListener('visibilitychange', expire);
    const fallbackTimer = window.setInterval(() => {
      void syncMarkets();
    }, REST_FALLBACK_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', expire);
      window.clearInterval(clock);
      unsubscribe();
      window.clearInterval(fallbackTimer);
    };
  }, [syncMarkets, applyStreamSnapshot, applyStreamTick, markStreamDisconnected]);
}
