using System;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace AICockpitCompanion
{
    internal sealed class ManagerForm : Form
    {
        private readonly TrayAppContext _app;
        private TextBox _apiUrlBox;
        private TextBox _pairCodeBox;
        private Label _pairStatusLabel;
        private Button _pairBtn;
        private Button _revokeBtn;
        private CheckBox _startupCheck;
        private CheckBox _pauseCheck;
        private ListView _accountsList;
        private Label _footerLabel;

        public ManagerForm(TrayAppContext app)
        {
            _app = app;
            Text = "AI Cockpit Companion";
            Width = 760;
            Height = 520;
            MinimumSize = new Size(640, 440);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font("Segoe UI", 9.5f);

            BuildLayout();
            RefreshUi();
        }

        private void BuildLayout()
        {
            var root = new TableLayoutPanel
            {
                Dock = DockStyle.Fill,
                ColumnCount = 1,
                RowCount = 4,
                Padding = new Padding(12)
            };
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            root.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            // 1. Pairing group
            var pairGroup = new GroupBox { Text = "Kết nối Dashboard", Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(10) };
            var pairGrid = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 4, AutoSize = true };
            pairGrid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            pairGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 55));
            pairGrid.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 45));
            pairGrid.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));

            pairGrid.Controls.Add(new Label { Text = "URL:", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 0);
            _apiUrlBox = new TextBox { Dock = DockStyle.Fill };
            pairGrid.Controls.Add(_apiUrlBox, 1, 0);

            _pairCodeBox = new TextBox { Dock = DockStyle.Fill };
            pairGrid.Controls.Add(_pairCodeBox, 2, 0);

            var pairBtnPanel = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight };
            _pairBtn = new Button { Text = "Ghép nối", AutoSize = true };
            _pairBtn.Click += (s, e) => DoPair();
            _revokeBtn = new Button { Text = "Ngắt liên kết", AutoSize = true };
            _revokeBtn.Click += (s, e) => DoRevoke();
            pairBtnPanel.Controls.Add(_pairBtn);
            pairBtnPanel.Controls.Add(_revokeBtn);
            pairGrid.Controls.Add(pairBtnPanel, 3, 0);

            _pairStatusLabel = new Label { AutoSize = true, ForeColor = Color.DimGray, Padding = new Padding(0, 6, 0, 0) };
            pairGrid.Controls.Add(_pairStatusLabel, 1, 1);
            pairGrid.SetColumnSpan(_pairStatusLabel, 3);
            pairGroup.Controls.Add(pairGrid);
            root.Controls.Add(pairGroup, 0, 0);

            // 2. Options bar
            var opts = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(0, 6, 0, 6) };
            _startupCheck = new CheckBox { Text = "Khởi động cùng Windows", AutoSize = true };
            _startupCheck.CheckedChanged += (s, e) => SetWindowsStartup(_startupCheck.Checked);
            _pauseCheck = new CheckBox { Text = "Tạm dừng đồng bộ tự động", AutoSize = true };
            _pauseCheck.CheckedChanged += (s, e) => { _app.SetPaused(_pauseCheck.Checked); RefreshUi(); };

            var syncNowBtn = new Button { Text = "Đồng bộ ngay", AutoSize = true };
            syncNowBtn.Click += (s, e) => Task.Run(() => _app.TriggerSyncNow());

            var openDashBtn = new Button { Text = "Mở Dashboard", AutoSize = true };
            openDashBtn.Click += (s, e) => _app.OpenDashboard();

            opts.Controls.AddRange(new Control[] { _startupCheck, _pauseCheck, syncNowBtn, openDashBtn });
            root.Controls.Add(opts, 0, 1);

            // 3. Accounts panel
            var accGroup = new GroupBox { Text = "Tài khoản Google Antigravity trên máy", Dock = DockStyle.Fill, Padding = new Padding(10) };
            var accLayout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 2 };
            accLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            accLayout.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            _accountsList = new ListView
            {
                Dock = DockStyle.Fill,
                View = View.Details,
                FullRowSelect = true,
                GridLines = true
            };
            _accountsList.Columns.Add("Tên hiển thị", 170);
            _accountsList.Columns.Add("Chế độ", 110);
            _accountsList.Columns.Add("Trạng thái", 100);
            _accountsList.Columns.Add("Hạn mức gần nhất", 280);
            accLayout.Controls.Add(_accountsList, 0, 0);

            var accActions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(0, 6, 0, 0) };
            var addAccBtn = new Button { Text = "Thêm tài khoản Google...", AutoSize = true };
            addAccBtn.Click += (s, e) => DoAddAccount();
            var reauthBtn = new Button { Text = "Xác thực lại", AutoSize = true };
            reauthBtn.Click += (s, e) => DoReauthSelected();
            var removeBtn = new Button { Text = "Xóa hồ sơ cục bộ", AutoSize = true };
            removeBtn.Click += (s, e) => DoRemoveSelected();

            accActions.Controls.AddRange(new Control[] { addAccBtn, reauthBtn, removeBtn });
            accLayout.Controls.Add(accActions, 0, 1);
            accGroup.Controls.Add(accLayout);
            root.Controls.Add(accGroup, 0, 2);

            _footerLabel = new Label { Dock = DockStyle.Fill, AutoSize = true, ForeColor = Color.DimGray, Padding = new Padding(0, 4, 0, 0) };
            root.Controls.Add(_footerLabel, 0, 3);

            Controls.Add(root);
        }

        public void RefreshUi()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(RefreshUi));
                return;
            }
            var cfg = _app.Config;
            _apiUrlBox.Text = cfg.ApiBaseUrl;
            _pauseCheck.Checked = cfg.Paused;
            _startupCheck.Checked = IsWindowsStartupEnabled();

            bool paired = !string.IsNullOrEmpty(cfg.DeviceId);
            _revokeBtn.Enabled = paired;
            _pairStatusLabel.Text = paired
                ? "Đã liên kết thiết bị " + cfg.DeviceId + (string.IsNullOrEmpty(cfg.LastSyncAtUtc) ? "" : " | Đồng bộ cuối: " + cfg.LastSyncAtUtc)
                : "Chưa ghép nối. Vào AI Cockpit > Kết nối > Tạo mã ghép nối rồi dán vào ô bên trên.";

            _accountsList.Items.Clear();
            foreach (var acc in cfg.Accounts)
            {
                var item = new ListViewItem(acc.DisplayName);
                item.Tag = acc.ProfileId;
                item.SubItems.Add(acc.UseOsKeyring ? "OS Keyring" : "Hồ sơ DPAPI");
                item.SubItems.Add(acc.LastStatus);
                item.SubItems.Add(string.IsNullOrEmpty(acc.LastSummaryText) ? acc.LastError : acc.LastSummaryText);
                _accountsList.Items.Add(item);
            }

            string agyPath = AgyRunner.FindAgyExecutable(cfg.AgyPathOverride);
            _footerLabel.Text = string.IsNullOrEmpty(agyPath)
                ? "Chưa tìm thấy agy.exe. Vui lòng cài Antigravity CLI chính thức."
                : "Antigravity CLI: " + agyPath + (string.IsNullOrEmpty(cfg.LastSyncError) ? "" : " | Lỗi gần nhất: " + cfg.LastSyncError);
        }

        private void DoPair()
        {
            string url = _apiUrlBox.Text.Trim();
            string code = _pairCodeBox.Text.Trim();
            if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(code))
            {
                MessageBox.Show("Vui lòng nhập URL dashboard và mã ghép nối.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            _pairBtn.Enabled = false;
            Task.Run(() =>
            {
                string agyPath = AgyRunner.FindAgyExecutable(_app.Config.AgyPathOverride);
                string agyVer = AgyRunner.GetVersion(agyPath);
                string devId, token, err;
                int poll;
                bool ok = SyncClient.PairDevice(url, code, agyVer, out devId, out token, out poll, out err);
                BeginInvoke(new Action(() =>
                {
                    _pairBtn.Enabled = true;
                    if (!ok)
                    {
                        MessageBox.Show("Ghép nối thất bại: " + err, "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return;
                    }
                    _app.Config.ApiBaseUrl = url;
                    _app.Config.DeviceId = devId;
                    _app.Config.ProtectedDeviceToken = SecurityHelper.ProtectString(token);
                    _app.Config.PollIntervalSeconds = poll;
                    ConfigStore.Save(_app.Config);
                    _pairCodeBox.Text = string.Empty;
                    RefreshUi();
                    Task.Run(() => _app.TriggerSyncNow());
                }));
            });
        }

        private void DoRevoke()
        {
            SyncClient.SelfRevoke(_app.Config);
            _app.Config.DeviceId = string.Empty;
            _app.Config.ProtectedDeviceToken = string.Empty;
            ConfigStore.Save(_app.Config);
            RefreshUi();
        }

        private void DoAddAccount()
        {
            string label = PromptText("Nhập tên gợi nhớ cho tài khoản Google (ví dụ: Pro Công việc):");
            if (string.IsNullOrWhiteSpace(label)) return;

            var profile = new LocalAccountProfile
            {
                ProfileId = "agy-" + Guid.NewGuid().ToString("N").Substring(0, 12),
                ExternalIdentityKey = "agy:" + Guid.NewGuid().ToString("N"),
                DisplayName = label.Trim(),
                UseOsKeyring = false,
                LastStatus = "pending"
            };
            _app.Config.Accounts.Add(profile);
            ConfigStore.Save(_app.Config);
            RefreshUi();

            Task.Run(() =>
            {
                string agyPath = AgyRunner.FindAgyExecutable(_app.Config.AgyPathOverride);
                string emailHint, err;
                bool ok = AgyRunner.LaunchInteractiveAuth(agyPath, profile, out emailHint, out err);
                if (ok)
                {
                    profile.EmailHint = emailHint;
                    profile.LastStatus = "connected";
                    profile.LastError = string.Empty;
                    if (!string.IsNullOrEmpty(emailHint))
                    {
                        profile.ExternalIdentityKey = "agy-email:" + emailHint;
                    }
                }
                else
                {
                    profile.LastStatus = "needs_reauth";
                    profile.LastError = err;
                }
                ConfigStore.Save(_app.Config);
                BeginInvoke(new Action(() =>
                {
                    RefreshUi();
                    if (ok) Task.Run(() => _app.TriggerSyncNow());
                    else MessageBox.Show(err, "Đăng nhập Google", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }));
            });
        }

        private void DoReauthSelected()
        {
            if (_accountsList.SelectedItems.Count == 0) return;
            string profileId = Convert.ToString(_accountsList.SelectedItems[0].Tag);
            var profile = _app.Config.Accounts.Find(a => a.ProfileId == profileId);
            if (profile == null) return;

            Task.Run(() =>
            {
                string agyPath = AgyRunner.FindAgyExecutable(_app.Config.AgyPathOverride);
                string emailHint, err;
                bool ok = AgyRunner.LaunchInteractiveAuth(agyPath, profile, out emailHint, out err);
                if (ok)
                {
                    profile.LastStatus = "connected";
                    profile.LastError = string.Empty;
                    if (!string.IsNullOrEmpty(emailHint)) profile.EmailHint = emailHint;
                }
                else
                {
                    profile.LastError = err;
                }
                ConfigStore.Save(_app.Config);
                BeginInvoke(new Action(() =>
                {
                    RefreshUi();
                    if (ok) Task.Run(() => _app.TriggerSyncNow());
                }));
            });
        }

        private void DoRemoveSelected()
        {
            if (_accountsList.SelectedItems.Count == 0) return;
            string profileId = Convert.ToString(_accountsList.SelectedItems[0].Tag);
            var profile = _app.Config.Accounts.Find(a => a.ProfileId == profileId);
            if (profile == null) return;
            if (profile.UseOsKeyring)
            {
                MessageBox.Show("Không thể xóa hồ sơ OS Keyring mặc định tại đây; chỉ có thể xóa các hồ sơ phụ đã thêm.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }
            AgyRunner.DeleteProfileData(profile.ProfileId);
            _app.Config.Accounts.Remove(profile);
            ConfigStore.Save(_app.Config);
            RefreshUi();
        }

        private static string PromptText(string caption)
        {
            using (var dlg = new Form { Width = 420, Height = 155, Text = "AI Cockpit", StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false })
            {
                var lbl = new Label { Left = 14, Top = 12, Width = 380, Text = caption };
                var box = new TextBox { Left = 14, Top = 36, Width = 376 };
                var okBtn = new Button { Text = "Tiếp tục", Left = 230, Width = 78, Top = 72, DialogResult = DialogResult.OK };
                var cancelBtn = new Button { Text = "Hủy", Left = 314, Width = 76, Top = 72, DialogResult = DialogResult.Cancel };
                dlg.Controls.AddRange(new Control[] { lbl, box, okBtn, cancelBtn });
                dlg.AcceptButton = okBtn;
                return dlg.ShowDialog() == DialogResult.OK ? box.Text : string.Empty;
            }
        }

        private static bool IsWindowsStartupEnabled()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", false))
                {
                    return key != null && key.GetValue("AICockpitCompanion") != null;
                }
            }
            catch { return false; }
        }

        private static void SetWindowsStartup(bool enable)
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                {
                    if (key == null) return;
                    if (enable)
                    {
                        key.SetValue("AICockpitCompanion", "\"" + Application.ExecutablePath + "\" --minimized");
                    }
                    else
                    {
                        key.DeleteValue("AICockpitCompanion", false);
                    }
                }
            }
            catch { }
        }
    }
}
