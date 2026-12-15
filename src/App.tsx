import { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { AgentPanel } from './components/AgentPanel';
import { ApiStatusModal } from './components/ApiStatusModal';
import { MarketsPanel } from './components/MarketsPanel';
import { MobileBottomNav, type MobileTab } from './components/MobileBottomNav';
import { MobileFloatingAgent } from './components/MobileFloatingAgent';
import { RwaAssetModal } from './components/RwaAssetModal';
import { RwaExplorerModal } from './components/RwaExplorerModal';
import { SwapConfirmModal } from './components/SwapConfirmModal';
import { SwapPanel } from './components/SwapPanel';
import { TopBar } from './components/TopBar';
import { VerifyPanel } from './components/VerifyPanel';
import { WalletModal } from './components/WalletModal';
import { useMarketSync } from './hooks/useMarketSync';

export function App() {
  useMarketSync();
  const rootRef = useRef<HTMLDivElement>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('markets');

  useEffect(() => {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion || !rootRef.current) return;

    let disposed = false;
    let revert: (() => void) | undefined;
    const started = performance.now();
    void import('gsap').then(({ default: gsap }) => {
      // Leave the visible dashboard alone if the optional animation arrives late.
      if (disposed || !rootRef.current || performance.now() - started > 150) return;
      const ctx = gsap.context(() => {
        gsap.from('.ah-stagger', {
          y: 14,
          opacity: 0,
          duration: 0.45,
          stagger: 0.06,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        });
      }, rootRef);
      revert = () => ctx.revert();
    }).catch(() => { /* The dashboard remains visible without motion. */ });
    return () => { disposed = true; revert?.(); };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div
        ref={rootRef}
        className="afterhours-backdrop flex min-h-dvh w-full flex-col"
      >
        <div className="ah-stagger sticky top-0 z-30 shrink-0">
          <TopBar />
        </div>

        <main className="mx-auto grid w-full max-w-[1280px] flex-1 grid-cols-1 gap-4 px-3.5 pt-3 pb-36 sm:px-6 sm:pt-3.5 lg:grid-cols-12 lg:items-start lg:gap-5 lg:px-8 lg:pt-3.5 lg:pb-6">
          <div className="ah-stagger hidden min-h-0 flex-col lg:sticky lg:top-[68px] lg:col-span-6 lg:flex lg:h-[calc(100dvh-88px)]">
            <AgentPanel />
          </div>

          <div className="flex min-h-0 flex-col gap-3.5 lg:col-span-6">
            <div id="markets-section" className="ah-stagger relative z-30 flex scroll-mt-20 flex-col">
              <MarketsPanel />
            </div>
            <div className="ah-stagger relative z-20 flex scroll-mt-20 flex-col">
              <SwapPanel />
            </div>
            <div id="verify-section" className="ah-stagger relative z-10 flex scroll-mt-20 flex-col">
              <VerifyPanel />
            </div>
          </div>
        </main>

        <MobileFloatingAgent />
        <MobileBottomNav activeTab={mobileTab} onSelect={setMobileTab} />

        <SwapConfirmModal />
        <WalletModal />
        <ApiStatusModal />
        <RwaExplorerModal />
        <RwaAssetModal />
      </div>
    </MotionConfig>
  );
}

export default App;
