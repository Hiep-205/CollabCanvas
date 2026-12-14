import { api } from '../../app/api';

export type AttachmentTargetType = 'task' | 'note';

export type AttachmentUploader = {
  id: string;
  displayName: string;
};

export type AttachmentItem = {
  id: string;
  workspaceId: string;
  taskId: string | null;
  noteId: string | null;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  uploadedBy: AttachmentUploader;
  createdAt: string;
  contentUrl: string;
};

export type AttachmentListResponse = {
  items: AttachmentItem[];
};

function targetSegment(targetType: AttachmentTargetType): string {
  return targetType === 'task' ? 'tasks' : 'notes';
}

export const listAttachments = (
  workspaceId: string,
  targetType: AttachmentTargetType,
  targetId: string,
) =>
  api<AttachmentListResponse>(
    `/workspaces/${workspaceId}/${targetSegment(targetType)}/${targetId}/attachments`,
  );

export const uploadAttachment = (
  workspaceId: string,
  targetType: AttachmentTargetType,
  targetId: string,
  file: File,
) => {
  const formData = new FormData();
  formData.append('file', file);
  return api<AttachmentItem>(
    `/workspaces/${workspaceId}/${targetSegment(targetType)}/${targetId}/attachments`,
    {
      method: 'POST',
      body: formData,
    },
  );
};

export const deleteAttachment = (workspaceId: string, attachmentId: string) =>
  api<{ success: boolean }>(`/workspaces/${workspaceId}/attachments/${attachmentId}`, {
    method: 'DELETE',
  });
