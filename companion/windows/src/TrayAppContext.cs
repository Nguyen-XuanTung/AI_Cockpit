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
        private bool _syncing;
        private int _consecutiveFailures;
        private ManagerForm _form;

        public CompanionConfig Config { get; private set; }

        public TrayAppContext(bool startMinimized)
        {
            Config = ConfigStore.Load();

            var menu = new ContextMenuStrip();
            _statusItem = new ToolStripMenuItem("Trạng thái: Sẵn sàng") { Enabled = false };
            var openMgr = new ToolStripMenuItem("Quản lý tài khoản và cài đặt...", null, (s, e) => ShowManager());
            var openDash = new ToolStripMenuItem("Mở Dashboard Web", null, (s, e) => OpenDashboard());
            var syncNow = new ToolStripMenuItem("Đồng bộ ngay", null, (s, e) => Task.Run(() => TriggerSyncNow()));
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
                Text = "AI Cockpit Companion",
                ContextMenuStrip = menu,
                Visible = true
            };
            _tray.DoubleClick += (s, e) => ShowManager();

            _timer = new System.Threading.Timer(_ => TriggerSyncNow(), null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(Math.Max(300, Config.PollIntervalSeconds)));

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
            string url = string.IsNullOrWhiteSpace(Config.ApiBaseUrl) ? "https://ai-cockpit.hanpath.workers.dev" : Config.ApiBaseUrl;
            try
            {
                Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true });
            }
            catch { }
        }

        public void OpenLogsFolder()
        {
            try
            {
                SecurityHelper.EnsureSecureDirectory(SecurityHelper.LogsDir);
                Process.Start(new ProcessStartInfo { FileName = SecurityHelper.LogsDir, UseShellExecute = true });
            }
            catch { }
        }

        public void SetPaused(bool paused)
        {
            Config.Paused = paused;
            ConfigStore.Save(Config);
            _pauseItem.Text = paused ? "Tiếp tục đồng bộ" : "Tạm dừng đồng bộ";
            _statusItem.Text = paused ? "Trạng thái: Đang tạm dừng" : "Trạng thái: Sẵn sàng";
        }

        private void TogglePause()
        {
            SetPaused(!Config.Paused);
            if (_form != null && !_form.IsDisposed) _form.RefreshUi();
        }

        public void TriggerSyncNow()
        {
            lock (_syncLock)
            {
                if (_syncing || Config.Paused) return;
                _syncing = true;
            }

            try
            {
                string agyPath = AgyRunner.FindAgyExecutable(Config.AgyPathOverride);
                string agyVer = AgyRunner.GetVersion(agyPath);
                var reports = new List<SyncAccountReportDto>();

                foreach (var acc in Config.Accounts)
                {
                    var outcome = AgyRunner.QueryProfile(agyPath, acc);
                    acc.LastStatus = outcome.ConnectionStatus;
                    acc.LastError = outcome.ErrorMessage ?? string.Empty;
                    acc.LastSyncAtUtc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                    if (!string.IsNullOrEmpty(outcome.EmailHint)) acc.EmailHint = outcome.EmailHint;

                    var sb = new StringBuilder();
                    foreach (var q in outcome.Quotas)
                    {
                        if (q.quotaCategory == "antigravity_quota" && q.remainingPercent.HasValue)
                        {
                            if (sb.Length > 0) sb.Append(" | ");
                            sb.Append(q.groupName).Append(" ").Append(q.windowType).Append(": ").Append(q.remainingPercent.Value).Append("%");
                        }
                    }
                    acc.LastSummaryText = sb.ToString();

                    reports.Add(new SyncAccountReportDto
                    {
                        externalIdentityKey = acc.ExternalIdentityKey,
                        displayName = acc.DisplayName,
                        email = acc.ShareEmailToCloud && !string.IsNullOrEmpty(acc.EmailHint) ? acc.EmailHint : null,
                        shareEmailToCloud = acc.ShareEmailToCloud,
                        inferredPlanTier = acc.PlanTier != "unknown" ? acc.PlanTier : outcome.InferredPlanTier,
                        connectionStatus = outcome.ConnectionStatus,
                        errorCode = outcome.ErrorCode,
                        errorMessage = outcome.ErrorMessage,
                        quotas = outcome.Quotas
                    });
                }

                if (!string.IsNullOrEmpty(Config.DeviceId))
                {
                    int newPoll;
                    string err;
                    bool ok = SyncClient.IngestBatch(Config, agyVer, reports, out newPoll, out err);
                    if (ok)
                    {
                        _consecutiveFailures = 0;
                        Config.LastSyncAtUtc = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
                        Config.LastSyncError = string.Empty;
                        if (newPoll >= 300 && newPoll != Config.PollIntervalSeconds)
                        {
                            Config.PollIntervalSeconds = newPoll;
                            _timer.Change(TimeSpan.FromSeconds(newPoll), TimeSpan.FromSeconds(newPoll));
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

                ConfigStore.Save(Config);
                if (_form != null && !_form.IsDisposed) _form.RefreshUi();
            }
            catch (Exception ex)
            {
                SecurityHelper.Log("ERROR", "Sync cycle exception: " + ex.Message);
            }
            finally
            {
                lock (_syncLock) { _syncing = false; }
            }
        }

        private void ExitApp()
        {
            _tray.Visible = false;
            _timer.Dispose();
            Application.Exit();
        }
    }
}
