import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { AgentPanel } from './AgentPanel';

export function MobileFloatingAgent() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open AfterHours Agent"
        className="ah-agent-breathe fixed right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+76px)] z-40 inline-flex h-14 w-14 items-center justify-center rounded-full border border-[#9945FF]/55 bg-[#10182A]/90 text-[#F5F7FB] backdrop-blur-xl transition active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF] lg:hidden"
      >
        <img
          src="/gecko-avatar.svg"
          alt=""
          aria-hidden="true"
          className="h-9 w-9 rounded-full object-cover ring-1 ring-[#19BFFF]/45"
        />
        <span className="absolute -right-0.5 -top-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-[#19BFFF]/50 bg-[#151F32] text-[#19BFFF] shadow-sm">
          <Sparkles className="h-2.5 w-2.5" />
        </span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="AfterHours Agent"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 z-[65] flex flex-col bg-[#080D19] lg:hidden"
          >
            <AgentPanel mobileOverlay onClose={() => setOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
