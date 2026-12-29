import { useTranslations } from 'next-intl';
import { Camera, MessageCircle, Phone, Zap } from 'lucide-react';

const channels = [
  {
    channel: 'WhatsApp',
    name: 'Aria Patel',
    initials: 'AP',
    color: 'bg-emerald-100 text-emerald-800',
    icon: 'bg-emerald-600',
    Icon: Phone,
    message: 'delivery',
  },
  {
    channel: 'Instagram',
    name: 'Mira Jain',
    initials: 'MJ',
    color: 'bg-rose-100 text-rose-800',
    icon: 'bg-linear-to-tr from-orange-400 via-pink-600 to-violet-600',
    Icon: Camera,
    message: 'stock',
  },
  {
    channel: 'Messenger',
    name: 'Noah Lee',
    initials: 'NL',
    color: 'bg-sky-100 text-sky-800',
    icon: 'bg-blue-600',
    Icon: MessageCircle,
    message: 'thanks',
  },
] as const;

export function InboxPreview() {
  const t = useTranslations('LoginPage');
  return (
    <aside
      aria-hidden="true"
      className="relative isolate hidden overflow-hidden rounded-[32px] bg-[#311477] px-10 py-14 text-white lg:flex lg:flex-col lg:items-center lg:justify-center"
    >
      <div className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_16%_0%,#9974ff,transparent_62%),radial-gradient(ellipse_at_90%_65%,#6b34ed,transparent_70%)]" />
      <svg
        className="absolute inset-0 -z-10 size-full text-white/10"
        viewBox="0 0 600 800"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        stroke="currentColor"
      >
        {Array.from({ length: 16 }, (_, i) => (
          <path
            key={i}
            d={`M-30 ${130 + i * 22} C230 ${100 + i * 16} 320 ${810 - i * 13} 660 ${570 - i * 22}`}
          />
        ))}
      </svg>
      <div className="w-full max-w-[455px]">
        <h2 className="text-[clamp(2rem,3.2vw,3rem)] leading-[1.12] font-semibold tracking-[-.045em] text-balance">
          {t('headline')}
        </h2>
        <p className="mt-4 text-base leading-relaxed text-violet-100">
          {t('channels')}
        </p>
        <div className="mt-12 grid gap-3">
          {channels.map(
            ({ name, initials, color, icon, channel, Icon, message }, i) => (
              <div
                key={channel}
                className={`flex w-[93%] items-center gap-4 rounded-2xl bg-white p-4 text-slate-950 shadow-[0_16px_40px_-16px_#21084f99] ${i === 1 ? 'justify-self-end' : ''}`}
              >
                <div
                  className={`relative grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold ${color}`}
                >
                  {initials}
                  <span
                    className={`absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full text-white ring-2 ring-white ${icon}`}
                  >
                    <Icon className="size-3" strokeWidth={2.4} />
                    {i === 2 && <Zap className="absolute size-2 fill-white" />}
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <strong className="text-sm">{name}</strong>
                    <span className="text-xs text-slate-500">{channel}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{t(message)}</p>
                </div>
              </div>
            )
          )}
        </div>
      </div>
    </aside>
  );
}
