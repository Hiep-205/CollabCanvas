import { Check, Code2, FilePlus2, Rocket } from 'lucide-react';
import { usePreferences } from '../../app/Preferences';

export type WorkspaceStarterTemplate = 'blank' | 'software_sprint' | 'product_launch';

type Props = {
  value: WorkspaceStarterTemplate;
  onChange: (value: WorkspaceStarterTemplate) => void;
  disabled?: boolean;
};

export function StarterTemplatePicker({ value, onChange, disabled }: Props) {
  const { t } = usePreferences();

  const options = [
    {
      id: 'blank' as const,
      title: t('templateBlankTitle'),
      desc: t('templateBlankDesc'),
      icon: FilePlus2,
      tone: 'text-primary bg-primary/12 border-primary/30',
    },
    {
      id: 'software_sprint' as const,
      title: t('templateSprintTitle'),
      desc: t('templateSprintDesc'),
      icon: Code2,
      tone: 'text-sky-600 dark:text-sky-300 bg-sky-500/12 border-sky-500/30',
    },
    {
      id: 'product_launch' as const,
      title: t('templateLaunchTitle'),
      desc: t('templateLaunchDesc'),
      icon: Rocket,
      tone: 'text-violet-600 dark:text-violet-300 bg-violet-500/12 border-violet-500/30',
    },
  ];

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold text-on-surface">{t('templateHeading')}</span>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {options.map((opt) => {
          const Icon = opt.icon;
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => onChange(opt.id)}
              className={`p-3 rounded-xl border text-left flex flex-col gap-1.5 transition-all cursor-pointer ${
                active
                  ? 'border-primary bg-primary/10 ring-1 ring-primary/40 shadow-xs'
                  : 'border-outline-variant/50 bg-surface-container hover:border-primary/40 hover:bg-surface-container-high'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className={`w-7 h-7 rounded-lg border flex items-center justify-center ${opt.tone}`}>
                  <Icon size={14} />
                </span>
                {active && <Check size={14} className="text-primary shrink-0" />}
              </div>
              <strong className="text-xs font-bold text-on-surface leading-snug">{opt.title}</strong>
              <span className="text-[10px] text-on-surface-variant leading-relaxed line-clamp-3">
                {opt.desc}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
