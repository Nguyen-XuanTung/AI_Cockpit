using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace AICockpitCompanion
{
    internal sealed class TrayAppContext : ApplicationContext
    {
        private readonly NotifyIcon _tray;
        private readonly ToolStripMenuItem _statusItem;
        private readonly ToolStripMenuItem _pauseItem;
        private readonly System.Threading.Timer _timer;
        private readonly object _syncLock = new object();
        private readonly object _configLock = new object();
        private readonly bool _allowLocalHttp;
        private readonly bool _experimentalFileProfiles;
        private readonly CancellationTokenSource _shutdownCts = new CancellationTokenSource();

        private bool _syncing;
        private bool _resyncPending;
        private DateTime _lastSyncAttemptUtc = DateTime.MinValue;
        private int _consecutiveFailures;
        private ManagerForm _form;

        public CompanionConfig Config { get; private set; }
        public object ConfigLock { get { return _configLock; } }

        public TrayAppContext(bool startMinimized, bool allowLocalHttp = false, bool experimentalFileProfiles = false)
        {
            _allowLocalHttp = allowLocalHttp;
            _experimentalFileProfiles = experimentalFileProfiles;

            int orphansCleaned = SecurityHelper.CleanupOrphanRuntimeDirectories();
            if (orphansCleaned > 0)
            {
                SecurityHelper.Log("INFO", "Cleaned up " + orphansCleaned + " orphaned runtime directories from previous run.");
            }

            Config = ConfigStore.Load();
            Config.AllowLocalhostHttp = allowLocalHttp;
            Config.ExperimentalMultiProfileEnabled = experimentalFileProfiles;
            ConfigStore.Save(Config);

            var menu = new ContextMenuStrip();
            _statusItem = new ToolStripMenuItem("Trạng thái: Sẵn sàng") { Enabled = false };
            var openMgr = new ToolStripMenuItem("Quản lý tài khoản và cài đặt...", null, (s, e) => ShowManager());
            var openDash = new ToolStripMenuItem("Mở Dashboard Web", null, (s, e) => OpenDashboard());
            var syncNow = new ToolStripMenuItem("Đồng bộ ngay", null, (s, e) => Task.Run(() => TriggerSyncNow(true)));
            _pauseItem = new ToolStripMenuItem(Config.Paused ? "Tiếp tục đồng bộ" : "Tạm dừng đồng bộ", null, (s, e) => TogglePause());
            var openLogs = new ToolStripMenuItem("Mở thư mục nhật ký", null, (s, e) => OpenLogsFolder());
            var exitItem = new ToolStripMenuItem("Thoát", null, (s, e) => ExitApp());

            menu.Items.AddRange(new ToolStripItem[]
            {
                _statusItem,
                new ToolStripSeparator(),
                openMgr,
                openDash,
                syncNow,
                _pauseItem,
                openLogs,
                new ToolStripSeparator(),
                exitItem
            });

            _tray = new NotifyIcon
            {
                Icon = SystemIcons.Application,
                Text = "AI Cockpit Companion v1.0.2",
                ContextMenuStrip = menu,
                Visible = true
            };
            _tray.DoubleClick += (s, e) => ShowManager();

            _timer = new System.Threading.Timer(_ => TriggerSyncNow(false), null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(Math.Max(300, Config.PollIntervalSeconds)));

            if (!startMinimized)
            {
                ShowManager();
            }
        }

        public void ShowManager()
        {
            if (_form == null || _form.IsDisposed)
            {
                _form = new ManagerForm(this);
            }
            _form.RefreshUi();
            _form.Show();
            _form.BringToFront();
            _form.Activate();
        }

        public void OpenDashboard()
        {
            string url;
            lock (_configLock)
            {
                url = string.IsNullOrWhiteSpace(Config.ApiBaseUrl) ? SyncClient.ProductionApiUrl : Config.ApiBaseUrl;
            }
            Uri validated;
            bool isCustom;
            string err;
            if (!SyncClient.ValidateApiBaseUrl(url, _allowLocalHttp, out validated, out isCustom, out err))
            {
                MessageBox.Show("URL dashboard không hợp lệ: " + err, "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            try
            {
                Process.Start(new ProcessStartInfo { FileName = validated.AbsoluteUri, UseShellExecute = true });
            }
            catch { }
        }

        public void OpenLogsFolder()
        {
            try
            {
                SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.LogsDir, false);
                Process.Start(new ProcessStartInfo { FileName = SecurityHelper.LogsDir, UseShellExecute = true });
            }
            catch { }
        }

        public void SetEnableCreditsQuery(bool enable)
        {
            lock (_configLock)
            {
                Config.EnableCreditsQuery = enable;
                ConfigStore.Save(Config);
            }
        }

        public void SetPaused(bool paused)
        {
            lock (_configLock)
            {
                Config.Paused = paused;
                ConfigStore.Save(Config);
            }
            _pauseItem.Text = paused ? "Tiếp tục đồng bộ" : "Tạm dừng đồng bộ";
            _statusItem.Text = paused ? "Trạng thái: Đang tạm dừng" : "Trạng thái: Sẵn sàng";
        }

        private void TogglePause()
        {
            bool next;
            lock (_configLock) { next = !Config.Paused; }
            SetPaused(next);
            if (_form != null && !_form.IsDisposed) _form.RefreshUi();
        }

        public void TriggerSyncNow(bool manual = false)
        {
            lock (_syncLock)
            {
                bool paused;
                lock (_configLock) { paused = Config.Paused; }
                if (paused || _shutdownCts.IsCancellationRequested) return;

                if (_syncing)
                {
                    if (manual) _resyncPending = true;
                    return;
                }
                if (manual && (DateTime.UtcNow - _lastSyncAttemptUtc).TotalSeconds < 5)
                {
                    return;
                }
                _syncing = true;
                _lastSyncAttemptUtc = DateTime.UtcNow;
                _resyncPending = false;
            }

            try
            {
                string agyPath;
                bool enableCredits;
                bool disableCredits;
                bool experimentalProfiles;
                List<LocalAccountProfile> snapshotAccounts;
                lock (_configLock)
                {
                    agyPath = AgyRunner.FindAgyExecutable(Config.AgyPathOverride);
                    enableCredits = Config.EnableCreditsQuery;
                    disableCredits = Config.DisableCreditsQuery;
                    experimentalProfiles = _experimentalFileProfiles;
                    snapshotAccounts = new List<LocalAccountProfile>();
                    foreach (var acc in Config.Accounts)
                    {
                        if (acc.DeletedOnCloud) continue;
                        if (!acc.UseOsKeyring && !experimentalProfiles) continue;
                        snapshotAccounts.Add(acc);
                    }
                }

                string agyVer = AgyRunner.GetVersion(agyPath);
                var reports = new List<SyncAccountReportDto>();
                bool trippedCredits = false;

                foreach (var acc in snapshotAccounts)
                {
                    if (_shutdownCts.IsCancellationRequested) break;

                    var outcome = AgyRunner.QueryProfile(agyPath, acc, enableCredits, disableCredits, experimentalProfiles, _shutdownCts.Token);
                    if (outcome.CreditsCircuitBreakerTripped)
                    {
                        trippedCredits = true;
                        SecurityHelper.Log("WARN", "Credits circuit breaker tripped; disabling /credits query.");
                    }

                    string summaryText = BuildSummaryText(outcome.Quotas);
                    SyncAccountReportDto reportDto;

                    lock (_configLock)
                    {
                        if (acc.DeletedOnCloud) continue;
                        acc.LastStatus = outcome.ConnectionStatus;
                        acc.LastError = outcome.ErrorMessage ?? string.Empty;
                        acc.LastSyncAtUtc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                        acc.LastSummaryText = summaryText;

                        if (outcome.ObservedIdentity != null)
                        {
                            if (!string.IsNullOrEmpty(outcome.ObservedIdentity.SubjectId) && string.IsNullOrEmpty(acc.BoundSubjectId))
                            {
                                acc.BoundSubjectId = outcome.ObservedIdentity.SubjectId;
                            }
                            if (!string.IsNullOrEmpty(outcome.ObservedIdentity.Email) && string.IsNullOrEmpty(ConfigStore.GetDecryptedBoundEmail(acc)))
                            {
                                ConfigStore.SetBoundEmail(acc, outcome.ObservedIdentity.Email);
                            }
                            if (!string.IsNullOrEmpty(outcome.ObservedIdentity.Source) && outcome.ObservedIdentity.Source != "none")
                            {
                                acc.IdentitySource = outcome.ObservedIdentity.Source;
                            }
                            if (acc.IdentityVerificationState == "none" && outcome.ObservedIdentity.VerificationLevel == IdentityVerificationLevel.Unverified)
                            {
                                acc.IdentityVerificationState = "unverified";
                            }
                        }

                        string boundEmail = ConfigStore.GetDecryptedBoundEmail(acc);
                        reportDto = new SyncAccountReportDto
                        {
                            externalIdentityKey = acc.ExternalIdentityKey,
                            previousExternalIdentityKey = string.IsNullOrEmpty(acc.LegacyExternalIdentityKey) ? null : acc.LegacyExternalIdentityKey,
                            displayName = acc.DisplayName,
                            email = acc.ShareEmailToCloud && !string.IsNullOrEmpty(boundEmail) ? boundEmail : null,
                            shareEmailToCloud = acc.ShareEmailToCloud,
                            inferredPlanTier = acc.PlanTier != "unknown" ? acc.PlanTier : outcome.InferredPlanTier,
                            connectionStatus = outcome.ConnectionStatus,
                            errorCode = outcome.ErrorCode,
                            errorMessage = outcome.ErrorMessage,
                            quotas = outcome.Quotas
                        };
                    }
                    reports.Add(reportDto);
                }

                CompanionConfig syncCfgCopy;
                lock (_configLock)
                {
                    if (trippedCredits) Config.DisableCreditsQuery = true;
                    syncCfgCopy = Config;
                }

                if (!string.IsNullOrEmpty(syncCfgCopy.DeviceId))
                {
                    SyncIngestResponseDto responseDto;
                    string err;
                    bool ok = SyncClient.IngestBatch(syncCfgCopy, agyVer, reports, out responseDto, out err);

                    lock (_configLock)
                    {
                        if (ok)
                        {
                            _consecutiveFailures = 0;
                            Config.LastSyncAtUtc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                            Config.LastSyncError = string.Empty;

                            // Clear legacy migration keys once server accepted the batch
                            foreach (var r in reports)
                            {
                                var target = Config.Accounts.Find(a => a.ExternalIdentityKey == r.externalIdentityKey);
                                if (target != null && !string.IsNullOrEmpty(target.LegacyExternalIdentityKey))
                                {
                                    target.LegacyExternalIdentityKey = string.Empty;
                                }
                            }

                            // Respect cloud soft-delete / tombstone list so deleted accounts stay deleted
                            if (responseDto != null && responseDto.DeletedIdentityKeys != null)
                            {
                                foreach (var delKey in responseDto.DeletedIdentityKeys)
                                {
                                    var match = Config.Accounts.Find(a => a.ExternalIdentityKey == delKey || a.LegacyExternalIdentityKey == delKey);
                                    if (match != null)
                                    {
                                        match.DeletedOnCloud = true;
                                        match.LastStatus = "deleted_on_cloud";
                                        match.LastError = "Tài khoản đã bị xóa trên bảng điều khiển Web.";
                                    }
                                }
                            }

                            // Sync authoritative cloud metadata (rename & privacy flag) back to Companion
                            if (responseDto != null && responseDto.AccountMetadata != null)
                            {
                                foreach (var meta in responseDto.AccountMetadata)
                                {
                                    if (string.IsNullOrEmpty(meta.externalIdentityKey)) continue;
                                    var localAcc = Config.Accounts.Find(a => a.ExternalIdentityKey == meta.externalIdentityKey);
                                    if (localAcc != null && !localAcc.DeletedOnCloud)
                                    {
                                        if (!string.IsNullOrEmpty(meta.displayName))
                                        {
                                            localAcc.DisplayName = meta.displayName;
                                        }
                                        localAcc.ShareEmailToCloud = meta.shareEmailToCloud;
                                        if (!meta.shareEmailToCloud)
                                        {
                                            localAcc.EmailHint = string.Empty;
                                        }
                                    }
                                }
                            }

                            if (responseDto != null && responseDto.PollIntervalSeconds >= 300 && responseDto.PollIntervalSeconds != Config.PollIntervalSeconds)
                            {
                                Config.PollIntervalSeconds = responseDto.PollIntervalSeconds;
                                _timer.Change(TimeSpan.FromSeconds(responseDto.PollIntervalSeconds), TimeSpan.FromSeconds(responseDto.PollIntervalSeconds));
                            }
                            _statusItem.Text = "Đồng bộ cuối: " + DateTime.Now.ToString("HH:mm");
                        }
                        else
                        {
                            _consecutiveFailures += 1;
                            Config.LastSyncError = err;
                            int backoffSec = SyncClient.ComputeBackoffSeconds(_consecutiveFailures);
                            _statusItem.Text = "Lỗi đồng bộ (thử lại sau " + backoffSec + "s)";
                            SecurityHelper.Log("WARN", "Sync ingest failed: " + err);
                        }
                    }
                }

                lock (_configLock)
                {
                    ConfigStore.Save(Config);
                }
                if (_form != null && !_form.IsDisposed) _form.RefreshUi();
            }
            catch (Exception ex)
            {
                SecurityHelper.Log("ERROR", "Sync cycle exception: " + ex.Message);
            }
            finally
            {
                bool runAgain = false;
                lock (_syncLock)
                {
                    _syncing = false;
                    if (_resyncPending && !_shutdownCts.IsCancellationRequested)
                    {
                        _resyncPending = false;
                        runAgain = true;
                    }
                }
                if (runAgain)
                {
                    Task.Run(() => TriggerSyncNow(false));
                }
            }
        }

        private static string BuildSummaryText(List<SyncQuotaItemDto> quotas)
        {
            if (quotas == null || quotas.Count == 0) return string.Empty;
            var sb = new StringBuilder();
            foreach (var q in quotas)
            {
                if (q.quotaCategory == "antigravity_quota" && q.remainingPercent.HasValue)
                {
                    if (sb.Length > 0) sb.Append(" | ");
                    sb.Append(q.groupName).Append(" ").Append(q.windowType).Append(": ").Append(q.remainingPercent.Value).Append("%");
                }
            }
            return sb.ToString();
        }

        private void ExitApp()
        {
            _shutdownCts.Cancel();
            _tray.Visible = false;
            _timer.Dispose();
            SecurityHelper.CleanupOrphanRuntimeDirectories();
            Application.Exit();
        }
    }
}
