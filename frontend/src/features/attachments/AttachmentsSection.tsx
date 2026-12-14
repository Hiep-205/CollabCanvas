import {
  Download,
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePreferences } from '../../app/Preferences';
import { deleteAttachment, listAttachments, uploadAttachment } from './api';
import type { AttachmentItem, AttachmentTargetType } from './api';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const BLOCKED_UPLOAD_MIME_TYPES = new Set(['image/svg+xml', 'text/html']);

export interface AttachmentsSectionProps {
  workspaceId: string;
  targetType: AttachmentTargetType;
  targetId: string;
  canEdit: boolean;
  isTargetUnsaved?: boolean;
  lastAttachmentEvent?: { targetType: 'task' | 'note'; targetId: string } | null;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Math.max(0, Math.round(bytes))} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

function renderFileIcon(mimeType: string, originalName: string) {
  const lower = originalName.toLowerCase();
  if (mimeType === 'application/pdf' || mimeType.startsWith('text/') || lower.endsWith('.doc') || lower.endsWith('.docx')) {
    return <FileText size={16} className="text-primary shrink-0" aria-hidden="true" />;
  }
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType === 'text/csv' || lower.endsWith('.csv')) {
    return <FileSpreadsheet size={16} className="text-primary shrink-0" aria-hidden="true" />;
  }
  if (mimeType.includes('zip') || lower.endsWith('.zip')) {
    return <FileArchive size={16} className="text-primary shrink-0" aria-hidden="true" />;
  }
  if (mimeType === 'application/json' || lower.endsWith('.json')) {
    return <FileCode size={16} className="text-primary shrink-0" aria-hidden="true" />;
  }
  return <File size={16} className="text-primary shrink-0" aria-hidden="true" />;
}

export function AttachmentsSection({
  workspaceId,
  targetType,
  targetId,
  canEdit,
  isTargetUnsaved = false,
  lastAttachmentEvent,
}: AttachmentsSectionProps) {
  const { t } = usePreferences();
  const targetKey = `${workspaceId}:${targetType}:${targetId}`;

  const [loadState, setLoadState] = useState<{
    key: string;
    items: AttachmentItem[];
    error: string | null;
  }>({
    key: '',
    items: [],
    error: null,
  });
  const [actionError, setActionError] = useState<{ key: string; message: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const items = !isTargetUnsaved && loadState.key === targetKey ? loadState.items : [];
  const loading = !isTargetUnsaved && loadState.key !== targetKey;
  const displayedError =
    (actionError?.key === targetKey ? actionError.message : null) ??
    (!isTargetUnsaved && loadState.key === targetKey ? loadState.error : null);

  const previewItem = previewId ? items.find((item) => item.id === previewId) ?? null : null;

  const refreshAttachments = useCallback(async () => {
    if (isTargetUnsaved) return;
    try {
      const res = await listAttachments(workspaceId, targetType, targetId);
      setLoadState({ key: targetKey, items: res.items, error: null });
    } catch {
      setLoadState((prev) => ({
        key: targetKey,
        items: prev.key === targetKey ? prev.items : [],
        error: t('attachmentFailed'),
      }));
    }
  }, [workspaceId, targetType, targetId, targetKey, isTargetUnsaved, t]);

  useEffect(() => {
    if (isTargetUnsaved) return;
    let active = true;
    void (async () => {
      try {
        const res = await listAttachments(workspaceId, targetType, targetId);
        if (!active) return;
        setLoadState({ key: targetKey, items: res.items, error: null });
      } catch {
        if (!active) return;
        setLoadState((prev) => ({
          key: targetKey,
          items: prev.key === targetKey ? prev.items : [],
          error: t('attachmentFailed'),
        }));
      }
    })();

    return () => {
      active = false;
    };
  }, [workspaceId, targetType, targetId, targetKey, isTargetUnsaved, t]);

  useEffect(() => {
    if (
      !lastAttachmentEvent ||
      isTargetUnsaved ||
      lastAttachmentEvent.targetType !== targetType ||
      lastAttachmentEvent.targetId !== targetId
    ) {
      return;
    }

    let active = true;
    void (async () => {
      try {
        const res = await listAttachments(workspaceId, targetType, targetId);
        if (!active) return;
        setLoadState({ key: targetKey, items: res.items, error: null });
      } catch {
        // Keep current attachment list if a background refresh fails
      }
    })();

    return () => {
      active = false;
    };
  }, [lastAttachmentEvent, workspaceId, targetType, targetId, targetKey, isTargetUnsaved]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (previewItem && !dialog.open) {
      dialog.showModal();
    } else if (!previewItem && dialog.open) {
      dialog.close();
    }
  }, [previewItem]);

  const closePreview = useCallback(() => {
    if (dialogRef.current?.open) {
      dialogRef.current.close();
    }
    setPreviewId(null);
  }, []);

  const handleFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || !canEdit || isTargetUnsaved || uploading) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const validFiles: File[] = [];
    let hasInvalid = false;

    for (const file of files) {
      const normalizedMime = file.type.split(';')[0].trim().toLowerCase();
      if (
        file.size <= 0 ||
        file.size > MAX_FILE_SIZE_BYTES ||
        BLOCKED_UPLOAD_MIME_TYPES.has(normalizedMime)
      ) {
        hasInvalid = true;
        continue;
      }
      validFiles.push(file);
    }

    if (hasInvalid) {
      setActionError({ key: targetKey, message: t('attachmentFailed') });
    } else {
      setActionError(null);
    }

    if (validFiles.length === 0) return;

    setUploading(true);
    try {
      for (const file of validFiles) {
        await uploadAttachment(workspaceId, targetType, targetId, file);
      }
      await refreshAttachments();
    } catch {
      setActionError({ key: targetKey, message: t('attachmentFailed') });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (attachmentId: string) => {
    if (!canEdit || isTargetUnsaved || deletingId) return;
    setDeletingId(attachmentId);
    setActionError(null);
    try {
      await deleteAttachment(workspaceId, attachmentId);
      if (previewId === attachmentId) {
        closePreview();
      }
      await refreshAttachments();
    } catch {
      setActionError({ key: targetKey, message: t('attachmentFailed') });
    } finally {
      setDeletingId(null);
    }
  };

  const imageItems = items.filter((item) => item.isImage);
  const fileItems = items.filter((item) => !item.isImage);

  return (
    <div className="flex flex-col gap-2.5 pt-3 border-t border-outline-variant/30">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-on-surface text-xs">
          <Paperclip size={14} className="text-primary" aria-hidden="true" />
          <span>{t('attachments')}</span>
          {!isTargetUnsaved && (
            <span className="font-mono text-[11px] text-primary/80">({items.length})</span>
          )}
        </div>
      </div>

      {displayedError && (
        <div role="alert" className="cc-alert-danger text-xs rounded-lg p-2">
          {displayedError}
        </div>
      )}

      {isTargetUnsaved ? (
        <div className="text-xs text-on-surface-variant bg-surface-container border border-outline-variant/45 rounded-xl p-2.5">
          {t('attachmentNoteUnsavedHint')}
        </div>
      ) : (
        <>
          {/* Upload Dropzone */}
          {canEdit && (
            <div
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!uploading) setIsDragging(true);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!uploading && !isDragging) setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragging(false);
                void handleFiles(e.dataTransfer.files);
              }}
              className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-3 text-center transition-colors ${
                isDragging
                  ? 'border-primary bg-primary/10'
                  : 'border-outline-variant/45 bg-surface-container hover:border-primary/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.csv,.md,.markdown,.json,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                className="hidden"
                onChange={(e) => {
                  const selected = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  void handleFiles(selected);
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-on-primary transition-all hover:brightness-105 disabled:opacity-50"
              >
                <Upload size={13} aria-hidden="true" />
                <span>{uploading ? t('attachmentUploading') : t('uploadAttachment')}</span>
              </button>
              <p className="text-[11px] text-on-surface-variant leading-snug">
                {t('attachmentDropHint')}
              </p>
            </div>
          )}

          {/* Attachment List */}
          {loading ? (
            <div className="text-xs text-on-surface-variant text-center py-3">
              {t('loading')}
            </div>
          ) : items.length === 0 ? (
            <div className="text-xs text-on-surface-variant/75 text-center py-2 italic">
              {t('attachmentEmpty')}
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {/* Image Thumbnails Grid */}
              {imageItems.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  {imageItems.map((item) => (
                    <div
                      key={item.id}
                      className="group flex flex-col overflow-hidden rounded-xl border border-outline-variant/45 bg-surface-container"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewId(item.id)}
                        className="relative block h-24 w-full overflow-hidden bg-surface-container-high text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        aria-label={item.originalName}
                        title={item.originalName}
                      >
                        <img
                          src={item.contentUrl}
                          alt={item.originalName}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        />
                        <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-md bg-black/55 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <ImageIcon size={12} aria-hidden="true" />
                        </span>
                      </button>

                      <div className="flex items-center justify-between gap-1.5 px-2 py-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[11px] font-medium text-on-surface" title={item.originalName}>
                            {item.originalName}
                          </p>
                          <p className="truncate text-[10px] text-on-surface-variant">
                            {formatFileSize(item.sizeBytes)}
                          </p>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <a
                            href={`${item.contentUrl}?download=1`}
                            download={item.originalName}
                            title={t('attachmentDownload')}
                            aria-label={`${t('attachmentDownload')}: ${item.originalName}`}
                            className="rounded-md p-1 text-on-surface-variant hover:bg-surface-container-high hover:text-primary transition-colors"
                          >
                            <Download size={13} aria-hidden="true" />
                          </a>
                          {canEdit && (
                            <button
                              type="button"
                              disabled={deletingId === item.id}
                              onClick={() => void handleDelete(item.id)}
                              title={t('attachmentDelete')}
                              aria-label={`${t('attachmentDelete')}: ${item.originalName}`}
                              className="rounded-md p-1 text-on-surface-variant hover:bg-surface-container-high hover:text-error transition-colors disabled:opacity-40"
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Non-Image File Rows */}
              {fileItems.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  {fileItems.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2.5 rounded-xl border border-outline-variant/45 bg-surface-container p-2"
                    >
                      {renderFileIcon(item.mimeType, item.originalName)}

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-on-surface" title={item.originalName}>
                          {item.originalName}
                        </p>
                        <p className="truncate text-[10px] text-on-surface-variant">
                          {formatFileSize(item.sizeBytes)} · {item.uploadedBy.displayName}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <a
                          href={`${item.contentUrl}?download=1`}
                          download={item.originalName}
                          title={t('attachmentDownload')}
                          aria-label={`${t('attachmentDownload')}: ${item.originalName}`}
                          className="rounded-lg p-1.5 text-on-surface-variant hover:bg-surface-container-high hover:text-primary transition-colors"
                        >
                          <Download size={14} aria-hidden="true" />
                        </a>
                        {canEdit && (
                          <button
                            type="button"
                            disabled={deletingId === item.id}
                            onClick={() => void handleDelete(item.id)}
                            title={t('attachmentDelete')}
                            aria-label={`${t('attachmentDelete')}: ${item.originalName}`}
                            className="rounded-lg p-1.5 text-on-surface-variant hover:bg-surface-container-high hover:text-error transition-colors disabled:opacity-40"
                          >
                            <Trash2 size={14} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Full-Screen Image Lightbox Modal */}
      {previewItem && (
        <dialog
          ref={dialogRef}
          aria-labelledby="attachment-lightbox-title"
          onCancel={(e) => {
            e.preventDefault();
            closePreview();
          }}
          onClick={(e) => {
            if (e.target === dialogRef.current) {
              closePreview();
            }
          }}
          className="m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-4xl overflow-hidden rounded-2xl border border-outline-variant/60 bg-surface-container-high p-0 text-on-surface shadow-2xl backdrop:bg-black/75"
        >
          <div className="flex items-center justify-between gap-3 border-b border-outline-variant/45 px-4 py-3">
            <div className="min-w-0 flex-1">
              <h3
                id="attachment-lightbox-title"
                className="truncate text-sm font-semibold text-on-surface"
                title={previewItem.originalName}
              >
                {previewItem.originalName}
              </h3>
              <p className="truncate text-xs text-on-surface-variant">
                {formatFileSize(previewItem.sizeBytes)} · {previewItem.uploadedBy.displayName}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={`${previewItem.contentUrl}?download=1`}
                download={previewItem.originalName}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-on-primary transition-all hover:brightness-105"
              >
                <Download size={14} aria-hidden="true" />
                <span>{t('attachmentDownload')}</span>
              </a>
              <button
                type="button"
                onClick={closePreview}
                aria-label={t('cancel')}
                title={t('cancel')}
                className="grid size-8 place-items-center rounded-lg border border-outline-variant/45 text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex max-h-[calc(90dvh_-_4.5rem)] items-center justify-center overflow-auto bg-surface-container p-4">
            <img
              src={previewItem.contentUrl}
              alt={previewItem.originalName}
              className="max-h-[75dvh] max-w-full rounded-lg object-contain"
            />
          </div>
        </dialog>
      )}
    </div>
  );
}
