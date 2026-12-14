import React, { useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import type { User, Workspace } from '../../app/api';
import { api, ApiError } from '../../app/api';
import { usePreferences } from '../../app/Preferences';
import { SessionSettings } from './SessionSettings';

interface SettingsPageProps {
  user: User;
  workspace?: Workspace;
  onUpdateProfile: (name: string) => Promise<void>;
  onReturnToWorkspace: () => void;
  onLogout: () => void | Promise<void>;
  onOpenWorkspaceHub: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  user,
  workspace,
  onUpdateProfile,
  onReturnToWorkspace,
  onLogout,
  onOpenWorkspaceHub,
}) => {
  const { locale, t, showCursors, setShowCursors, canvasGrid, setCanvasGrid } = usePreferences();
  const [activeSection, setActiveSection] = useState<string>('ho-so-ca-nhan');

  // Profile form state
  const [displayName, setDisplayName] = useState(user.displayName || user.email);
  const [profileSaving, setProfileSaving] = useState(false);
  const [toastFeedback, setToastFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Danger Zone confirmation modal
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleResetDefaults = () => {
    setDisplayName(user.displayName || user.email);
    setShowCursors(true);
    setCanvasGrid('dot');
    setToastFeedback({ type: 'success', text: 'Đã đặt lại cấu hình mặc định!' });
    setTimeout(() => setToastFeedback(null), 3000);
  };

  const handleSaveProfile = async () => {
    setProfileSaving(true);
    setToastFeedback(null);
    try {
      await onUpdateProfile(displayName.trim());
      setToastFeedback({ type: 'success', text: 'Đã lưu tên hiển thị.' });
      setTimeout(() => setToastFeedback(null), 3500);
    } catch {
      setToastFeedback({ type: 'error', text: 'Có lỗi xảy ra khi lưu thông tin.' });
      setTimeout(() => setToastFeedback(null), 4000);
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (!currentPassword) {
      setPasswordFeedback({ type: 'error', text: 'Vui lòng nhập mật khẩu hiện tại.' });
      return;
    }
    if (newPassword.length < 12) {
      setPasswordFeedback({ type: 'error', text: 'Mật khẩu mới phải có tối thiểu 12 ký tự.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ type: 'error', text: 'Mật khẩu xác nhận không trùng khớp.' });
      return;
    }

    setPasswordSaving(true);
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setPasswordFeedback({ type: 'success', text: 'Đổi mật khẩu bảo mật thành công!' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => setPasswordFeedback(null), 4000);
    } catch (err) {
      if (err instanceof ApiError) {
        setPasswordFeedback({ type: 'error', text: err.message || 'Mật khẩu hiện tại không chính xác.' });
      } else {
        setPasswordFeedback({ type: 'error', text: 'Không thể đổi mật khẩu. Vui lòng thử lại.' });
      }
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText !== 'XÓA TÀI KHOẢN') return;
    setIsDeletingAccount(true);
    setDeleteError(null);
    try {
      await api('/auth/account', { method: 'DELETE' });
      await onLogout();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setDeleteError(
          locale === 'vi'
            ? 'Bạn vẫn đang là chủ sở hữu của ít nhất một không gian làm việc. Vui lòng chuyển quyền sở hữu hoặc xóa không gian đó trước khi xóa tài khoản.'
            : 'You still own one or more workspaces. Please transfer ownership or delete them before deleting your account.',
        );
      } else {
        setDeleteError(
          locale === 'vi'
            ? 'Không thể xóa tài khoản. Vui lòng thử lại sau.'
            : 'Could not delete account. Please try again later.',
        );
      }
      setIsDeletingAccount(false);
    }
  };

  const userInitials = (displayName || user.displayName || user.email).slice(0, 2).toUpperCase();

  return (
    <div className="account-settings flex flex-col w-full min-h-screen bg-surface text-on-surface">
      {/* Toast Notification */}
      {toastFeedback && (
        <div
          role={toastFeedback.type === 'error' ? 'alert' : 'status'}
          className={`fixed top-20 right-8 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-xl backdrop-blur-xl animate-in fade-in slide-in-from-top-4 ${
            toastFeedback.type === 'success' ? 'cc-alert-success' : 'cc-alert-danger'
          }`}
        >
          {toastFeedback.type === 'success' ? (
            <CheckCircle2 size={18} className="shrink-0" />
          ) : (
            <AlertCircle size={18} className="shrink-0" />
          )}
          <span className="text-xs font-semibold">{toastFeedback.text}</span>
        </div>
      )}

      {/* Main Settings Page Container */}
      <main className="relative pt-2 bg-surface min-h-screen w-full pb-16 max-w-6xl mx-auto">
        <div className="flex flex-col w-full pb-12">
          {/* Top Action & Meta Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
            <div className="flex flex-col">
              <button
                type="button"
                onClick={onReturnToWorkspace}
                aria-label={workspace ? undefined : t('navBackOverview')}
                className="text-xs text-on-surface-variant hover:text-primary flex items-center gap-1.5 mb-2.5 font-semibold w-fit transition-colors"
              >
                <ArrowLeft size={15} />
                <span>{workspace ? `Quay lại ${workspace.name}` : t('navBackOverview')}</span>
              </button>
              <div className="flex items-center gap-2 mb-1.5">
                <span className="cc-badge-teal px-2.5 py-0.5 rounded-full border text-[10px] font-bold uppercase tracking-wider">
                  Tài khoản Studio
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-on-surface tracking-tight">
                Cài đặt &amp; Tài khoản
              </h1>
              <p className="text-sm text-on-surface-variant mt-1">
                Cập nhật hồ sơ, quản lý phiên đăng nhập và tùy chỉnh Canvas.
              </p>
            </div>
            <div className="flex items-center gap-2.5 self-start md:self-auto">
              <button
                type="button"
                onClick={handleResetDefaults}
                className="px-4 py-2.5 rounded-xl bg-surface-container-low border border-outline-variant/50 hover:border-primary/40 text-on-surface-variant hover:text-on-surface text-xs font-semibold transition-colors flex items-center gap-2 shadow-xs"
              >
                <RotateCcw size={15} />
                <span>Đặt lại mặc định</span>
              </button>
              <button
                type="button"
                onClick={handleSaveProfile}
                disabled={profileSaving}
                className="px-5 py-2.5 rounded-xl bg-primary hover:brightness-105 text-on-primary text-xs font-bold shadow-sm transition-all active:scale-[0.98] flex items-center gap-2 disabled:opacity-50"
              >
                <CheckCircle2 size={16} />
                <span>{profileSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
              </button>
            </div>
          </div>

          {/* Settings Split Architecture */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-start">
            {/* Left Navigation Pane (Sticky Sub-nav) */}
            <aside className="lg:col-span-3 lg:sticky lg:top-24 flex flex-col gap-1.5 bg-surface-container-low p-3 rounded-2xl shadow-xs border border-outline-variant/45">
              <div className="px-3 py-1.5">
                <span className="text-[10px] text-on-surface-variant uppercase tracking-wider font-bold">
                  Danh mục cài đặt
                </span>
              </div>
              <nav className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('ho-so-ca-nhan');
                    document.getElementById('ho-so-ca-nhan')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                    activeSection === 'ho-so-ca-nhan'
                      ? 'bg-primary/12 text-primary font-bold'
                      : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <UserIcon size={16} />
                    <span>Hồ sơ cá nhân</span>
                  </div>
                  {activeSection === 'ho-so-ca-nhan' && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('bao-mat-2fa');
                    document.getElementById('bao-mat-2fa')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                    activeSection === 'bao-mat-2fa'
                      ? 'bg-primary/12 text-primary font-bold'
                      : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Lock size={16} />
                    <span>Bảo mật</span>
                  </div>
                  <span className="cc-badge-teal px-1.5 py-0.5 rounded border text-[10px] font-bold">Active</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('trai-nghiem-canvas');
                    document.getElementById('trai-nghiem-canvas')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                  className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                    activeSection === 'trai-nghiem-canvas'
                      ? 'bg-primary/12 text-primary font-bold'
                      : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Palette size={16} />
                    <span>Trải nghiệm Canvas</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={onOpenWorkspaceHub}
                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors text-xs font-semibold"
                >
                  <div className="flex items-center gap-2.5">
                    <Building2 size={16} />
                    <span>Không gian làm việc</span>
                  </div>
                  <ArrowRight size={14} className="text-on-surface-variant" />
                </button>
              </nav>
            </aside>

            {/* Main Content Panels */}
            <div className="lg:col-span-9 flex flex-col gap-6">
              {/* 1. Hồ sơ cá nhân */}
              <section
                className="rounded-2xl bg-surface-container-low p-6 sm:p-7 shadow-xs flex flex-col gap-5 border border-outline-variant/45"
                id="ho-so-ca-nhan"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-outline-variant/30">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl cc-badge-teal border flex items-center justify-center">
                      <UserIcon size={18} />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-on-surface">Hồ sơ cá nhân</h2>
                      <p className="text-xs text-on-surface-variant">
                        Thông tin hiển thị khi bạn tham gia vào các phòng Canvas chung.
                      </p>
                    </div>
                  </div>
                  <span className="cc-badge-info self-start sm:self-auto px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border">
                    <ShieldCheck size={14} />
                    <span>{workspace ? t(workspace.role) : t('navAccount')}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <div aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-base font-bold text-on-primary shadow-xs">
                    {userInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold text-on-surface">{user.displayName || user.email}</p>
                    <p className="break-all text-xs text-on-surface-variant">{user.email}</p>
                  </div>
                </div>
                <label className="flex max-w-lg flex-col gap-2 text-xs font-semibold text-on-surface">
                  {t('displayName')}
                  <input
                    type="text"
                    value={displayName}
                    maxLength={120}
                    required
                    onChange={(event) => setDisplayName(event.target.value)}
                    className="rounded-xl border border-outline-variant/55 bg-surface-container px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:border-primary"
                  />
                </label>
              </section>

              {/* 2. Bảo mật & Xác thực */}
              <section
                className="rounded-2xl bg-surface-container-low p-6 sm:p-7 shadow-xs flex flex-col gap-6 border border-outline-variant/45"
                id="bao-mat-2fa"
              >
                <div className="flex items-center gap-3 pb-3.5 border-b border-outline-variant/30">
                  <div className="w-9 h-9 rounded-xl cc-badge-info border flex items-center justify-center">
                    <ShieldCheck size={18} />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-on-surface">{locale === 'vi' ? 'Bảo mật & Xác thực' : 'Security & Authentication'}</h2>
                    <p className="text-xs text-on-surface-variant">
                      {locale === 'vi' ? 'Đổi mật khẩu và quản lý các phiên đăng nhập.' : 'Update your password and manage active sign-in sessions.'}
                    </p>
                  </div>
                </div>

                {/* Đổi mật khẩu tài khoản */}
                <form
                  onSubmit={handleChangePassword}
                  className="p-5 rounded-xl bg-surface-container flex flex-col gap-4 border border-outline-variant/40"
                >
                  <h3 className="text-sm font-bold text-on-surface flex items-center gap-2">
                    <KeyRound size={16} className="text-primary" />
                    <span>{locale === 'vi' ? 'Đổi mật khẩu tài khoản' : 'Change password'}</span>
                  </h3>

                  {passwordFeedback && (
                    <div
                      role={passwordFeedback.type === 'error' ? 'alert' : 'status'}
                      className={`p-3 rounded-xl text-xs font-medium flex items-center gap-2 ${
                        passwordFeedback.type === 'success' ? 'cc-alert-success' : 'cc-alert-danger'
                      }`}
                    >
                      {passwordFeedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                      <span>{passwordFeedback.text}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-on-surface-variant font-medium">{locale === 'vi' ? 'Mật khẩu hiện tại' : 'Current password'}</span>
                      <input
                        className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low text-on-surface text-xs border border-outline-variant/55 focus:outline-none focus:border-primary transition-all"
                        placeholder="••••••••••••"
                        type="password"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-on-surface-variant font-medium">{locale === 'vi' ? 'Mật khẩu mới' : 'New password'}</span>
                      <input
                        className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low text-on-surface text-xs border border-outline-variant/55 focus:outline-none focus:border-primary transition-all"
                        placeholder={locale === 'vi' ? 'Ít nhất 12 ký tự' : 'At least 12 characters'}
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-on-surface-variant font-medium">{locale === 'vi' ? 'Xác nhận mật khẩu' : 'Confirm password'}</span>
                      <input
                        className="w-full px-3.5 py-2.5 rounded-xl bg-surface-container-low text-on-surface text-xs border border-outline-variant/55 focus:outline-none focus:border-primary transition-all"
                        placeholder={locale === 'vi' ? 'Nhập lại mật khẩu mới' : 'Re-enter new password'}
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={passwordSaving}
                      className="px-4 py-2 rounded-xl bg-surface-container-low hover:bg-surface-container-high text-on-surface text-xs font-bold transition-colors border border-outline-variant/50 disabled:opacity-50 shadow-2xs"
                    >
                      {passwordSaving ? (locale === 'vi' ? 'Đang cập nhật...' : 'Updating...') : (locale === 'vi' ? 'Cập nhật mật khẩu' : 'Update password')}
                    </button>
                  </div>
                </form>

                <SessionSettings />
              </section>

              {/* 3. Trải nghiệm Canvas & Phím tắt */}
              <section
                className="rounded-2xl bg-surface-container-low p-6 sm:p-7 shadow-xs flex flex-col gap-6 border border-outline-variant/45"
                id="trai-nghiem-canvas"
              >
                <div className="flex items-center gap-3 pb-3.5 border-b border-outline-variant/30">
                  <div className="w-9 h-9 rounded-xl cc-badge-teal border flex items-center justify-center">
                    <Sparkles size={18} />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-on-surface">{locale === 'vi' ? 'Trải nghiệm Canvas & Phím tắt' : 'Canvas Experience & Shortcuts'}</h2>
                    <p className="text-xs text-on-surface-variant">
                      {locale === 'vi' ? 'Tùy chỉnh lưới và con trỏ cộng tác trên Canvas.' : 'Customize grid appearance and collaborative cursors.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl bg-surface-container flex items-center justify-between border border-outline-variant/40">
                    <div className="flex flex-col pr-3">
                      <span className="text-xs font-bold text-on-surface">{t('showCollaboratorCursors')}</span>
                      <span className="text-[11px] text-on-surface-variant mt-0.5">
                        {t('showCollaboratorCursorsDescription')}
                      </span>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        aria-label={t('showCollaboratorCursors')}
                        checked={showCursors}
                        onChange={(e) => setShowCursors(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-surface-container-highest peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2 rounded-full peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary" />
                    </label>
                  </div>
                </div>

                <label className="flex max-w-sm flex-col gap-2 text-xs font-semibold text-on-surface">
                  {t('canvasGrid')}
                  <select
                    value={canvasGrid}
                    onChange={(event) => setCanvasGrid(event.target.value as typeof canvasGrid)}
                    className="rounded-xl border border-outline-variant/55 bg-surface-container px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:border-primary"
                  >
                    <option value="dot">{t('canvasGridDot')}</option>
                    <option value="square">{t('canvasGridSquare')}</option>
                    <option value="blank">{t('canvasGridBlank')}</option>
                  </select>
                  <span className="font-normal text-on-surface-variant">{t('canvasGridHint')}</span>
                </label>

                {/* Quick Keyboard Shortcuts Reference Table */}
                <div className="flex flex-col gap-2.5">
                  <span className="text-xs font-semibold text-on-surface">{locale === 'vi' ? 'Phím tắt thao tác nhanh' : 'Keyboard shortcuts'}</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-2.5 rounded-xl bg-surface-container flex items-center justify-between border border-outline-variant/40">
                      <span className="text-[11px] text-on-surface-variant">{locale === 'vi' ? 'Thanh bên' : 'Sidebar'}</span>
                      <kbd className="px-2 py-0.5 rounded bg-surface-container-highest text-on-surface text-[11px] font-mono font-bold">
                        Ctrl+B
                      </kbd>
                    </div>
                    <div className="p-2.5 rounded-xl bg-surface-container flex items-center justify-between border border-outline-variant/40">
                      <span className="text-[11px] text-on-surface-variant">{locale === 'vi' ? 'Tìm kiếm' : 'Search'}</span>
                      <kbd className="px-2 py-0.5 rounded bg-surface-container-highest text-on-surface text-[11px] font-mono font-bold">
                        Ctrl+K
                      </kbd>
                    </div>
                    <div className="p-2.5 rounded-xl bg-surface-container flex items-center justify-between border border-outline-variant/40">
                      <span className="text-[11px] text-on-surface-variant">{locale === 'vi' ? 'Tạo thẻ mới' : 'New task'}</span>
                      <kbd className="px-2 py-0.5 rounded bg-surface-container-highest text-on-surface text-[11px] font-mono font-bold">
                        N
                      </kbd>
                    </div>
                    <div className="p-2.5 rounded-xl bg-surface-container flex items-center justify-between border border-outline-variant/40">
                      <span className="text-[11px] text-on-surface-variant">{locale === 'vi' ? 'Hoàn tác Canvas' : 'Undo Canvas'}</span>
                      <kbd className="px-2 py-0.5 rounded bg-surface-container-highest text-on-surface text-[11px] font-mono font-bold">
                        Ctrl+Z
                      </kbd>
                    </div>
                  </div>
                </div>
              </section>

              {/* 4. Danger Zone */}
              <section className="rounded-2xl bg-surface-container-low p-6 sm:p-7 flex flex-col gap-4 shadow-xs border border-error/30">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl cc-badge-danger border flex items-center justify-center">
                    <AlertTriangle size={18} />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-error">Vùng bảo mật đặc biệt</h3>
                    <p className="text-xs text-on-surface-variant">
                      Các tác vụ xóa hoặc vô hiệu hóa tài khoản không thể phục hồi sau 30 ngày.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-surface-container border border-outline-variant/40">
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-on-surface">Xóa vĩnh viễn tài khoản cá nhân</span>
                    <span className="text-xs text-on-surface-variant max-w-xl mt-0.5">
                      Tất cả bảng vẽ riêng tư, lịch sử con trỏ và dữ liệu liên kết sẽ bị xóa vĩnh viễn khỏi đám mây CollabCanvas.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDeleteModalOpen(true)}
                    className="cc-badge-danger px-4 py-2.5 rounded-xl hover:brightness-95 text-xs font-bold transition-all whitespace-nowrap self-start sm:self-auto flex items-center gap-1.5 border"
                  >
                    <Trash2 size={15} />
                    <span>Xóa tài khoản...</span>
                  </button>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>

      {/* Delete Account Confirmation Modal */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-md p-4 animate-in fade-in">
          <div className="cc-floating-panel w-full max-w-md bg-surface-container-low border border-error/40 rounded-2xl p-6 shadow-2xl flex flex-col gap-4 text-left">
            <div className="flex items-center gap-3 text-error">
              <AlertTriangle size={24} />
              <h3 className="text-lg font-bold text-on-surface">Xác nhận xóa tài khoản vĩnh viễn</h3>
            </div>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Hành động này <strong className="text-error">không thể hoàn tác</strong>. Mọi không gian làm việc,
              nhiệm vụ và dữ liệu cá nhân liên quan đến tài khoản <strong className="text-on-surface">{user.email}</strong> sẽ bị xóa sạch khỏi hệ thống.
            </p>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-on-surface-variant">
                Để tiếp tục, vui lòng gõ chính xác cụm từ <strong className="text-on-surface">XÓA TÀI KHOẢN</strong>:
              </span>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="XÓA TÀI KHOẢN"
                className="w-full px-3.5 py-2 rounded-xl bg-surface-container border border-error/40 text-sm text-on-surface focus:outline-none focus:border-error"
              />
            </div>
            {deleteError && (
              <div role="alert" className="cc-alert-danger p-3 rounded-xl text-xs font-medium flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-3 mt-2">
              <button
                type="button"
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setDeleteConfirmText('');
                  setDeleteError(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-on-surface-variant hover:text-on-surface hover:bg-surface-container"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={deleteConfirmText !== 'XÓA TÀI KHOẢN' || isDeletingAccount}
                onClick={handleDeleteAccount}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40 transition-colors"
              >
                {isDeletingAccount ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
