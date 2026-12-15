import { ArrowLeftRight, BarChart3, ShieldCheck } from 'lucide-react';

export type MobileTab = 'markets' | 'swap' | 'portfolio';

const NAV_ITEMS: { id: MobileTab; label: string; targetId: string; icon: typeof BarChart3 }[] = [
  { id: 'markets', label: 'Markets', targetId: 'markets-section', icon: BarChart3 },
  { id: 'swap', label: 'Swap', targetId: 'swap-panel', icon: ArrowLeftRight },
  { id: 'portfolio', label: 'Portfolio', targetId: 'verify-section', icon: ShieldCheck },
];

export function MobileBottomNav({
  activeTab,
  onSelect,
}: {
  activeTab: MobileTab;
  onSelect: (tab: MobileTab) => void;
}) {
  const handlePress = (item: (typeof NAV_ITEMS)[number]) => {
    onSelect(item.id);
    const el = document.getElementById(item.targetId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <nav
      aria-label="Mobile navigation"
      className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#0B1220]/95 backdrop-blur-xl lg:hidden"
    >
      <div className="mx-auto grid max-w-md grid-cols-3 px-2 py-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handlePress(item)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl px-2 py-1.5 text-[11px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#19BFFF]/60 ${
                active ? 'text-[#A8E063]' : 'text-[#A5B2C7] hover:text-[#F5F7FB]'
              }`}
            >
              <Icon className={`h-4 w-4 ${active ? 'text-[#A8E063]' : 'text-[#A5B2C7]'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
