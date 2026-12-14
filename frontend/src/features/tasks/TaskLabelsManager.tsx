import { Check, Pencil, Plus, Tag, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../../app/api';
import { usePreferences } from '../../app/Preferences';
import { createLabel, patchLabel, removeLabel } from './api';
import { LABEL_COLOR_PALETTE, type LabelColor, type WorkspaceLabel } from './model';

const COLORS: LabelColor[] = ['teal', 'blue', 'purple', 'pink', 'amber', 'emerald', 'rose', 'slate'];

type Props = {
  workspaceId: string;
  labels: WorkspaceLabel[];
  selectedLabelIds: string[];
  canEdit: boolean;
  busy: boolean;
  onToggleLabel: (labelId: string, nextChecked: boolean) => void;
  onLabelsChanged: () => void;
};

export function TaskLabelsManager({
  workspaceId,
  labels,
  selectedLabelIds,
  canEdit,
  busy,
  onToggleLabel,
  onLabelsChanged,
}: Props) {
  const { t } = usePreferences();
  const [managing, setManaging] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftColor, setDraftColor] = useState<LabelColor>('teal');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setDraftName('');
    setDraftColor('teal');
    setErrorMsg(null);
  };

  const handleSaveLabel = async () => {
    const trimmed = draftName.trim();
    if (!trimmed || submitting || !canEdit) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (editingId) {
        await patchLabel(workspaceId, editingId, { name: trimmed, color: draftColor });
      } else {
        const created = await createLabel(workspaceId, trimmed, draftColor);
        if (!selectedLabelIds.includes(created.id)) {
          onToggleLabel(created.id, true);
        }
      }
      resetForm();
      onLabelsChanged();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setErrorMsg(t('labelDuplicateError'));
      } else {
        setErrorMsg(t('labelSaveError'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteLabel = async (labelId: string) => {
    if (submitting || !canEdit) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await removeLabel(workspaceId, labelId);
      if (editingId === labelId) resetForm();
      onLabelsChanged();
    } catch {
      setErrorMsg(t('labelSaveError'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-on-surface-variant font-semibold inline-flex items-center gap-1.5">
          <Tag size={13} className="text-primary" />
          <span>{t('labels')}</span>
        </span>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setManaging((v) => !v);
              resetForm();
            }}
            className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
          >
            {managing ? <X size={12} /> : <Plus size={12} />}
            <span>{managing ? t('dashboardClose') : t('manageLabels')}</span>
          </button>
        )}
      </div>

      {labels.length === 0 && !managing ? (
        <div className="p-2.5 rounded-xl bg-surface-container border border-outline-variant/40 flex items-center justify-between gap-2">
          <span className="text-[11px] text-on-surface-variant">{t('noLabelsYet')}</span>
          {canEdit && (
            <button
              type="button"
              onClick={() => setManaging(true)}
              className="px-2 py-1 rounded-lg bg-primary/15 text-primary font-semibold text-[11px] hover:bg-primary/20"
            >
              + {t('createLabel')}
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {labels.map((label) => {
            const checked = selectedLabelIds.includes(label.id);
            const palette = LABEL_COLOR_PALETTE[label.color] ?? LABEL_COLOR_PALETTE.teal;
            return (
              <div key={label.id} className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={!canEdit || busy}
                  aria-pressed={checked}
                  onClick={() => onToggleLabel(label.id, !checked)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-all ${
                    checked
                      ? `${palette.badge} ring-1 ring-current`
                      : 'bg-surface-container border-outline-variant/45 text-on-surface-variant hover:text-on-surface hover:border-outline-variant'
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full shrink-0 ${palette.dot}`} />
                  <span>{label.name}</span>
                  {checked && <Check size={11} strokeWidth={2.5} />}
                </button>
                {managing && canEdit && (
                  <>
                    <button
                      type="button"
                      aria-label={`${t('editLabel')}: ${label.name}`}
                      title={t('editLabel')}
                      onClick={() => {
                        setEditingId(label.id);
                        setDraftName(label.name);
                        setDraftColor(label.color);
                        setErrorMsg(null);
                      }}
                      className="p-1 rounded text-on-surface-variant hover:text-primary hover:bg-surface-container-high"
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      aria-label={`${t('deleteLabel')}: ${label.name}`}
                      title={t('deleteLabel')}
                      disabled={submitting}
                      onClick={() => void handleDeleteLabel(label.id)}
                      className="p-1 rounded text-on-surface-variant hover:text-error hover:bg-error/10"
                    >
                      <Trash2 size={11} />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {managing && canEdit && (
        <div className="p-2.5 rounded-xl bg-surface-container border border-outline-variant/50 flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              maxLength={40}
              aria-label={t('labelNamePlaceholder')}
              placeholder={t('labelNamePlaceholder')}
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveLabel();
                }
              }}
              className="flex-1 min-w-0 bg-surface-container-low border border-outline-variant/50 rounded-lg px-2.5 py-1.5 text-xs text-on-surface focus:outline-none focus:border-primary"
            />
            <button
              type="button"
              disabled={!draftName.trim() || submitting}
              onClick={() => void handleSaveLabel()}
              className="px-2.5 py-1.5 rounded-lg bg-primary text-on-primary font-bold text-xs disabled:opacity-50"
            >
              {editingId ? t('saveComment') : t('createLabel')}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-2 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface text-xs"
              >
                {t('cancel')}
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {COLORS.map((color) => {
              const active = draftColor === color;
              return (
                <button
                  key={color}
                  type="button"
                  aria-label={color}
                  aria-pressed={active}
                  onClick={() => setDraftColor(color)}
                  className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                    active ? 'scale-110 ring-2 ring-offset-1 ring-offset-surface-container ring-primary' : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: LABEL_COLOR_PALETTE[color].swatch }}
                >
                  {active && <Check size={11} className="text-white" strokeWidth={3} />}
                </button>
              );
            })}
          </div>
          {errorMsg && (
            <p role="alert" className="text-[11px] text-error font-medium">
              {errorMsg}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
