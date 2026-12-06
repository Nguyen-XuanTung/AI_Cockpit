using System;
using System.Collections.Generic;
using System.Diagnostics;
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
        private CheckBox _creditsCheck;
        private ListView _accountsList;
        private Button _addAccBtn;
        private Button _reauthBtn;
        private Button _removeBtn;
        private LinkLabel _installAgyLink;
        private Label _safeModeLabel;
        private Label _footerLabel;

        public ManagerForm(TrayAppContext app)
        {
            _app = app;
            Text = "AI Cockpit Companion v1.1.0";
            Width = 800;
            Height = 540;
            MinimumSize = new Size(660, 460);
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
            var pairGroup = new GroupBox { Text = "Kết nối Dashboard (HTTPS bắt buộc cho production)", Dock = DockStyle.Top, AutoSize = true, Padding = new Padding(10) };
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
            _creditsCheck = new CheckBox { Text = "Truy vấn AI Credits (/credits)", AutoSize = true };
            _creditsCheck.CheckedChanged += (s, e) => { _app.SetEnableCreditsQuery(_creditsCheck.Checked); RefreshUi(); };

            var syncNowBtn = new Button { Text = "Đồng bộ ngay", AutoSize = true };
            syncNowBtn.Click += (s, e) => Task.Run(() => _app.TriggerSyncNow(true));

            var openDashBtn = new Button { Text = "Mở Dashboard", AutoSize = true };
            openDashBtn.Click += (s, e) => _app.OpenDashboard();

            opts.Controls.AddRange(new Control[] { _startupCheck, _pauseCheck, _creditsCheck, syncNowBtn, openDashBtn });
            root.Controls.Add(opts, 0, 1);

            // 3. Accounts panel
            var accGroup = new GroupBox { Text = "Tài khoản Google Antigravity trên máy", Dock = DockStyle.Fill, Padding = new Padding(10) };
            var accLayout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 };
            accLayout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            accLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            accLayout.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            _safeModeLabel = new Label
            {
                AutoSize = true,
                ForeColor = Color.DimGray,
                Padding = new Padding(0, 0, 0, 6)
            };
            accLayout.Controls.Add(_safeModeLabel, 0, 0);

            _accountsList = new ListView
            {
                Dock = DockStyle.Fill,
                View = View.Details,
                FullRowSelect = true,
                GridLines = true
            };
            _accountsList.Columns.Add("Tên hiển thị", 180);
            _accountsList.Columns.Add("Chế độ", 110);
            _accountsList.Columns.Add("Trạng thái", 120);
            _accountsList.Columns.Add("Hạn mức gần nhất", 310);
            accLayout.Controls.Add(_accountsList, 0, 1);

            var accActions = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(0, 6, 0, 0) };
            _addAccBtn = new Button { Text = "Thêm tài khoản Google...", AutoSize = true };
            _addAccBtn.Click += (s, e) => DoAddAccount();
            _reauthBtn = new Button { Text = "Xác thực lại", AutoSize = true };
            _reauthBtn.Click += (s, e) => DoReauthSelected();
            _removeBtn = new Button { Text = "Xóa hồ sơ cục bộ", AutoSize = true };
            _removeBtn.Click += (s, e) => DoRemoveSelected();

            accActions.Controls.AddRange(new Control[] { _addAccBtn, _reauthBtn, _removeBtn });
            accLayout.Controls.Add(accActions, 0, 2);
            accGroup.Controls.Add(accLayout);
            root.Controls.Add(accGroup, 0, 2);

            var footerPanel = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(0, 4, 0, 0) };
            _footerLabel = new Label { AutoSize = true, ForeColor = Color.DimGray };
            _installAgyLink = new LinkLabel { Text = "Cài Google Antigravity CLI chính thức", AutoSize = true, Visible = false };
            _installAgyLink.LinkClicked += (s, e) =>
            {
                try { Process.Start(new ProcessStartInfo { FileName = "https://antigravity.google/docs/install", UseShellExecute = true }); }
                catch { }
            };
            footerPanel.Controls.Add(_footerLabel);
            footerPanel.Controls.Add(_installAgyLink);
            root.Controls.Add(footerPanel, 0, 3);

            Controls.Add(root);
        }

        public void RefreshUi()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(RefreshUi));
                return;
            }

            CompanionConfig cfgSnapshot;
            List<LocalAccountProfile> accountsSnapshot;
            lock (_app.ConfigLock)
            {
                cfgSnapshot = _app.Config;
                accountsSnapshot = new List<LocalAccountProfile>(cfgSnapshot.Accounts);
            }

            _apiUrlBox.Text = string.IsNullOrWhiteSpace(cfgSnapshot.ApiBaseUrl)
                ? SyncClient.ProductionApiUrl
                : cfgSnapshot.ApiBaseUrl;
            _pauseCheck.Checked = cfgSnapshot.Paused;
            _creditsCheck.Checked = cfgSnapshot.EnableCreditsQuery && !cfgSnapshot.DisableCreditsQuery;
            _creditsCheck.Enabled = !cfgSnapshot.DisableCreditsQuery;
            _startupCheck.Checked = IsWindowsStartupEnabled();
            _safeModeLabel.Text = cfgSnapshot.ExperimentalMultiProfileEnabled
                ? "Cảnh báo: Chế độ đa hồ sơ thử nghiệm đang bật (--enable-experimental-file-profiles)."
                : "Đang chạy nền đồng bộ qua Antigravity CLI/ACP chính thức (OS Keyring). Hãy nhấn Thêm tài khoản Google ngay trên web dashboard.";

            bool paired = !string.IsNullOrEmpty(cfgSnapshot.DeviceId);
            _revokeBtn.Enabled = paired;
            if (!paired && string.IsNullOrWhiteSpace(_pairCodeBox.Text))
            {
                try
                {
                    if (Clipboard.ContainsText())
                    {
                        string clip = Clipboard.GetText().Trim();
                        if (SyncClient.IsValidPairCode(clip))
                        {
                            _pairCodeBox.Text = clip;
                        }
                    }
                }
                catch { }
            }
            _pairStatusLabel.Text = paired
                ? "Đã liên kết thiết bị " + cfgSnapshot.DeviceId + (string.IsNullOrEmpty(cfgSnapshot.LastSyncAtUtc) ? "" : " | Đồng bộ cuối: " + cfgSnapshot.LastSyncAtUtc)
                : "Chưa ghép nối. Vào AI Cockpit > Kết nối > Tạo mã (WIN-XXXXX-XXXXX) rồi dán vào ô bên trên.";

            _accountsList.Items.Clear();
            foreach (var acc in accountsSnapshot)
            {
                if (acc.DeletedOnCloud) continue;
                var item = new ListViewItem(acc.DisplayName);
                item.Tag = acc.ProfileId;
                item.SubItems.Add(acc.UseOsKeyring ? "OS Keyring" : "Hồ sơ DPAPI");
                item.SubItems.Add(TranslateStatus(acc.LastStatus));
                item.SubItems.Add(string.IsNullOrEmpty(acc.LastSummaryText) ? acc.LastError : acc.LastSummaryText);
                _accountsList.Items.Add(item);
            }

            string agyPath = AgyRunner.FindAgyExecutable(cfgSnapshot.AgyPathOverride);
            bool hasAgy = !string.IsNullOrEmpty(agyPath);
            _installAgyLink.Visible = !hasAgy;
            _footerLabel.Text = !hasAgy
                ? "Chưa tìm thấy agy.exe trên máy."
                : "Antigravity CLI: " + agyPath + (string.IsNullOrEmpty(cfgSnapshot.LastSyncError) ? "" : " | Lỗi gần nhất: " + cfgSnapshot.LastSyncError);
        }

        private static string TranslateStatus(string status)
        {
            if (status == "connected") return "Đã kết nối";
            if (status == "needs_reauth") return "Cần xác thực lại";
            if (status == "disconnected") return "Đã ngắt kết nối";
            if (status == "deleted_on_cloud") return "Đã xóa trên Web";
            if (status == "error") return "Lỗi đồng bộ";
            return "Chờ đồng bộ";
        }

        private void DoPair()
        {
            string url = _apiUrlBox.Text.Trim();
            string code = _pairCodeBox.Text.Trim();
            if (string.IsNullOrEmpty(url) || string.IsNullOrEmpty(code))
            {
                MessageBox.Show("Vui lòng nhập URL dashboard và mã ghép nối WIN-XXXXX-XXXXX.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool allowLocalHttp;
            string agyOverride;
            lock (_app.ConfigLock)
            {
                allowLocalHttp = _app.Config.AllowLocalhostHttp;
                agyOverride = _app.Config.AgyPathOverride;
            }

            Uri validatedUri;
            bool isCustomHost;
            string urlErr;
            if (!SyncClient.ValidateApiBaseUrl(url, allowLocalHttp, out validatedUri, out isCustomHost, out urlErr))
            {
                MessageBox.Show("URL không hợp lệ hoặc không an toàn:\n" + urlErr, "Bảo mật kết nối", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }

            if (isCustomHost)
            {
                var confirm = MessageBox.Show(
                    "Bạn đang ghép nối tới máy chủ tùy chỉnh (" + validatedUri.Host + ") thay vì máy chủ mặc định " + SyncClient.ProductionApiHost + ".\n\nChỉ tiếp tục nếu đây là máy chủ do chính bạn kiểm soát. Tiếp tục?",
                    "Xác nhận máy chủ tùy chỉnh",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning,
                    MessageBoxDefaultButton.Button2
                );
                if (confirm != DialogResult.Yes) return;
            }

            if (!SyncClient.IsValidPairCode(code))
            {
                MessageBox.Show("Mã ghép nối phải có định dạng WIN-XXXXX-XXXXX.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _pairBtn.Enabled = false;
            Task.Run(() =>
            {
                string agyPath = AgyRunner.FindAgyExecutable(agyOverride);
                string agyVer = AgyRunner.GetVersion(agyPath);
                string normUrl, devId, token, protSignKey, err;
                Dictionary<string, string> pubJwk;
                int poll;

                bool ok = SyncClient.PairDevice(url, allowLocalHttp, code, agyVer, out normUrl, out devId, out token, out protSignKey, out pubJwk, out poll, out err);
                BeginInvoke(new Action(() =>
                {
                    _pairBtn.Enabled = true;
                    if (!ok)
                    {
                        MessageBox.Show("Ghép nối thất bại: " + err, "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        return;
                    }
                    lock (_app.ConfigLock)
                    {
                        _app.Config.ApiBaseUrl = normUrl;
                        _app.Config.DeviceId = devId;
                        _app.Config.ProtectedDeviceToken = SecurityHelper.ProtectString(token);
                        _app.Config.ProtectedSigningKey = protSignKey;
                        _app.Config.PublicKeyJwk = pubJwk;
                        _app.Config.PollIntervalSeconds = poll;
                        ConfigStore.Save(_app.Config);
                    }
                    _pairCodeBox.Text = string.Empty;
                    RefreshUi();
                    Task.Run(() => _app.TriggerSyncNow(true));
                    BeginInvoke(new Action(() => Hide()));
                }));
            });
        }

        private void DoRevoke()
        {
            lock (_app.ConfigLock)
            {
                SyncClient.SelfRevoke(_app.Config);
                _app.Config.DeviceId = string.Empty;
                _app.Config.ProtectedDeviceToken = string.Empty;
                _app.Config.ProtectedSigningKey = string.Empty;
                _app.Config.PublicKeyJwk = null;
                ConfigStore.Save(_app.Config);
            }
            RefreshUi();
        }

        private void DoAddAccount()
        {
            string agyOverride;
            bool experimentalMode;
            lock (_app.ConfigLock)
            {
                agyOverride = _app.Config.AgyPathOverride;
                experimentalMode = _app.Config.ExperimentalMultiProfileEnabled;
            }
            if (!experimentalMode)
            {
                MessageBox.Show(
                    "Chế độ an toàn mặc định đang được bật.\n\nGoogle hiện chưa công bố tài liệu chính thức xác nhận hỗ trợ đa hồ sơ qua biến AGY_CLI_FORCE_FILE_TOKEN_STORAGE hoặc tách token OAuth thành file.\n\nĐể tuân thủ điều khoản dịch vụ, Companion mặc định chỉ đồng bộ tài khoản đang đăng nhập trong OS Keyring chính thức của Google qua agy.exe usage --json.\n\nVới các tài khoản Google bổ sung, bạn có thể:\n1. Tạo hồ sơ trên Web Dashboard hoặc LifeHub để theo dõi và nhập snapshot thủ công.\n2. Hoặc chủ động chạy Companion kèm cờ --enable-experimental-file-profiles nếu tự chịu trách nhiệm thử nghiệm.",
                    "Chế độ an toàn mặc định",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                return;
            }
            string agyPath = AgyRunner.FindAgyExecutable(agyOverride);
            if (string.IsNullOrEmpty(agyPath))
            {
                MessageBox.Show("Chưa tìm thấy agy.exe trên máy. Hãy cài Google Antigravity CLI chính thức trước.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            string label = PromptText("Nhập tên gợi nhớ cho tài khoản Google (ví dụ: Ultra Công việc):");
            if (string.IsNullOrWhiteSpace(label)) return;
            string cleanLabel = label.Trim();

            _addAccBtn.Enabled = false;
            _footerLabel.Text = "Đang mở trình duyệt xác thực Google qua Antigravity CLI...";

            Task.Run(() =>
            {
                var staged = AgyRunner.LaunchInteractiveAuthStaging(agyPath, false, 5);
                BeginInvoke(new Action(() =>
                {
                    _addAccBtn.Enabled = true;
                    if (!staged.Success)
                    {
                        RefreshUi();
                        MessageBox.Show(staged.ErrorMessage, "Đăng nhập Google", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                        return;
                    }

                    lock (_app.ConfigLock)
                    {
                        var dup = AgyRunner.FindDuplicateProfile(_app.Config.Accounts, staged.Identity, null);
                        if (dup != null)
                        {
                            MessageBox.Show(
                                "Tài khoản Google này đã tồn tại trong danh sách cục bộ với tên \"" + dup.DisplayName + "\".\nNếu muốn làm mới phiên đăng nhập, hãy chọn hồ sơ đó và nhấn Xác thực lại.",
                                "Phát hiện tài khoản trùng lặp",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Warning
                            );
                            RefreshUi();
                            return;
                        }
                    }

                    if (staged.Identity == null || staged.Identity.VerificationLevel != IdentityVerificationLevel.CryptographicallyVerified)
                    {
                        string hintDetail;
                        if (staged.Identity != null && !string.IsNullOrEmpty(staged.Identity.Email))
                        {
                            hintDetail = "Định danh đọc từ CLI (" + staged.Identity.Source + "): " + staged.Identity.Email + " (chưa xác minh chữ ký mật mã).";
                        }
                        else if (staged.Identity != null && !string.IsNullOrEmpty(staged.Identity.SubjectId))
                        {
                            hintDetail = "Định danh đọc từ CLI (" + staged.Identity.Source + ") có mã subject nhưng chưa có email và chưa xác minh chữ ký JWT.";
                        }
                        else
                        {
                            hintDetail = "Antigravity CLI không trả về thông tin định danh tài khoản.";
                        }

                        var confirmUnverified = MessageBox.Show(
                            hintDetail + "\n\nBạn có tự xác nhận vừa đăng nhập đúng tài khoản Google muốn gắn cho \"" + cleanLabel + "\" không?",
                            "Xác nhận liên kết tài khoản",
                            MessageBoxButtons.YesNo,
                            MessageBoxIcon.Question
                        );
                        if (confirmUnverified != DialogResult.Yes)
                        {
                            RefreshUi();
                            return;
                        }
                    }

                    var profile = new LocalAccountProfile
                    {
                        ProfileId = "agy-" + Guid.NewGuid().ToString("N").Substring(0, 12),
                        ExternalIdentityKey = ConfigStore.GenerateOpaqueExternalKey(),
                        DisplayName = cleanLabel,
                        UseOsKeyring = false,
                        ShareEmailToCloud = false,
                        LastStatus = "connected",
                        BoundSubjectId = staged.Identity != null ? (staged.Identity.SubjectId ?? string.Empty) : string.Empty,
                        IdentitySource = staged.Identity != null ? (staged.Identity.Source ?? "none") : "none",
                        IdentityVerificationState = staged.Identity != null && staged.Identity.VerificationLevel == IdentityVerificationLevel.CryptographicallyVerified
                            ? "cryptographically_verified"
                            : "user_confirmed"
                    };

                    if (staged.Identity != null && !string.IsNullOrEmpty(staged.Identity.Email))
                    {
                        ConfigStore.SetBoundEmail(profile, staged.Identity.Email);
                    }

                    try
                    {
                        AgyRunner.CommitStagedToken(profile.ProfileId, staged.ProtectedTokenBytes);
                    }
                    catch (Exception ex)
                    {
                        MessageBox.Show("Không lưu được thông tin xác thực an toàn: " + ex.Message, "Lỗi bảo mật DPAPI", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        RefreshUi();
                        return;
                    }

                    lock (_app.ConfigLock)
                    {
                        _app.Config.Accounts.Add(profile);
                        ConfigStore.Save(_app.Config);
                    }
                    RefreshUi();
                    Task.Run(() => _app.TriggerSyncNow(true));
                    BeginInvoke(new Action(() => Hide()));
                }));
            });
        }

        private void DoReauthSelected()
        {
            if (_accountsList.SelectedItems.Count == 0)
            {
                MessageBox.Show("Vui lòng chọn một tài khoản trong danh sách để xác thực lại.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            string profileId = Convert.ToString(_accountsList.SelectedItems[0].Tag);
            LocalAccountProfile targetProfile;
            string agyOverride;
            bool experimentalMode;
            lock (_app.ConfigLock)
            {
                targetProfile = _app.Config.Accounts.Find(a => a.ProfileId == profileId);
                agyOverride = _app.Config.AgyPathOverride;
                experimentalMode = _app.Config.ExperimentalMultiProfileEnabled;
            }
            if (targetProfile == null) return;

            if (!targetProfile.UseOsKeyring && !experimentalMode)
            {
                MessageBox.Show(
                    "Hồ sơ này dùng file token thử nghiệm nhưng Companion đang chạy ở chế độ an toàn mặc định. Sử dụng tài khoản OS Keyring chính thức hoặc khởi động Companion với --enable-experimental-file-profiles.",
                    "Chế độ an toàn mặc định",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                return;
            }

            string agyPath = AgyRunner.FindAgyExecutable(agyOverride);
            if (string.IsNullOrEmpty(agyPath))
            {
                MessageBox.Show("Chưa tìm thấy agy.exe trên máy.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _reauthBtn.Enabled = false;
            _footerLabel.Text = "Đang xác thực lại tài khoản (hồ sơ cũ vẫn được giữ nguyên nếu hủy)...";

            Task.Run(() =>
            {
                var staged = AgyRunner.LaunchInteractiveAuthStaging(agyPath, targetProfile.UseOsKeyring, 5);
                BeginInvoke(new Action(() =>
                {
                    _reauthBtn.Enabled = true;
                    if (!staged.Success)
                    {
                        RefreshUi();
                        MessageBox.Show(staged.ErrorMessage + "\nThông tin xác thực cũ của \"" + targetProfile.DisplayName + "\" vẫn được giữ nguyên.", "Xác thực lại", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        return;
                    }

                    if (!targetProfile.UseOsKeyring)
                    {
                        IdentityMatchResult matchResult;
                        LocalAccountProfile otherDup;
                        bool requiresConfirm;
                        string reason;
                        bool allowedPolicy;
                        lock (_app.ConfigLock)
                        {
                            allowedPolicy = AgyRunner.EvaluateReauthCommitPolicy(
                                targetProfile,
                                staged.Identity,
                                _app.Config.Accounts,
                                out matchResult,
                                out otherDup,
                                out requiresConfirm,
                                out reason
                            );
                        }

                        if (matchResult == IdentityMatchResult.Mismatch)
                        {
                            if (otherDup != null)
                            {
                                MessageBox.Show(
                                    reason + "\n\nTài khoản Google bạn vừa chọn thuộc về hồ sơ \"" + otherDup.DisplayName + "\".\nHệ thống đã chặn việc ghi đè nhằm bảo vệ lịch sử hạn mức của \"" + targetProfile.DisplayName + "\".",
                                    "Phát hiện sai tài khoản Google",
                                    MessageBoxButtons.OK,
                                    MessageBoxIcon.Error
                                );
                                RefreshUi();
                                return;
                            }

                            var choice = MessageBox.Show(
                                reason + "\n\nĐể tránh trộn lẫn lịch sử hạn mức của hai tài khoản khác nhau, hệ thống không tự ghi đè vào \"" + targetProfile.DisplayName + "\".\n\nNhấn YES để thêm tài khoản vừa đăng nhập thành một hồ sơ mới riêng biệt.\nNhấn NO để hủy và giữ nguyên \"" + targetProfile.DisplayName + "\".",
                                "Phát hiện sai lệch tài khoản",
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Warning,
                                MessageBoxDefaultButton.Button2
                            );

                            if (choice == DialogResult.Yes)
                            {
                                string newName = PromptText("Nhập tên gợi nhớ cho hồ sơ mới:");
                                if (!string.IsNullOrWhiteSpace(newName))
                                {
                                    var extraProfile = new LocalAccountProfile
                                    {
                                        ProfileId = "agy-" + Guid.NewGuid().ToString("N").Substring(0, 12),
                                        ExternalIdentityKey = ConfigStore.GenerateOpaqueExternalKey(),
                                        DisplayName = newName.Trim(),
                                        UseOsKeyring = false,
                                        ShareEmailToCloud = false,
                                        LastStatus = "connected",
                                        BoundSubjectId = staged.Identity != null ? (staged.Identity.SubjectId ?? string.Empty) : string.Empty,
                                        IdentitySource = staged.Identity != null ? (staged.Identity.Source ?? "none") : "none",
                                        IdentityVerificationState = "user_confirmed"
                                    };
                                    if (staged.Identity != null && !string.IsNullOrEmpty(staged.Identity.Email))
                                    {
                                        ConfigStore.SetBoundEmail(extraProfile, staged.Identity.Email);
                                    }
                                    AgyRunner.CommitStagedToken(extraProfile.ProfileId, staged.ProtectedTokenBytes);
                                    lock (_app.ConfigLock)
                                    {
                                        _app.Config.Accounts.Add(extraProfile);
                                        ConfigStore.Save(_app.Config);
                                    }
                                    RefreshUi();
                                    Task.Run(() => _app.TriggerSyncNow(true));
                                }
                            }
                            else
                            {
                                RefreshUi();
                            }
                            return;
                        }

                        if (!allowedPolicy || requiresConfirm)
                        {
                            var confirmAction = MessageBox.Show(
                                reason + "\n\nHệ thống không tự động ghi đè token hoặc lịch sử khi danh tính chưa thể xác nhận chắc chắn.\nBạn có xác nhận thủ công rằng bạn vừa đăng nhập đúng tài khoản cho \"" + targetProfile.DisplayName + "\" không?",
                                matchResult == IdentityMatchResult.Unknown ? "Danh tính chưa xác định (Unknown)" : "Xác nhận danh tính chưa xác minh mật mã",
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Warning,
                                MessageBoxDefaultButton.Button2
                            );
                            if (confirmAction != DialogResult.Yes)
                            {
                                RefreshUi();
                                return;
                            }
                        }

                        try
                        {
                            AgyRunner.CommitStagedToken(targetProfile.ProfileId, staged.ProtectedTokenBytes);
                        }
                        catch (Exception ex)
                        {
                            MessageBox.Show("Không thể cập nhật token DPAPI an toàn: " + ex.Message, "Lỗi bảo mật", MessageBoxButtons.OK, MessageBoxIcon.Error);
                            RefreshUi();
                            return;
                        }
                    }

                    lock (_app.ConfigLock)
                    {
                        targetProfile.LastStatus = "connected";
                        targetProfile.LastError = string.Empty;
                        targetProfile.IdentityVerificationState = "user_confirmed";
                        if (staged.Identity != null)
                        {
                            if (!string.IsNullOrEmpty(staged.Identity.SubjectId)) targetProfile.BoundSubjectId = staged.Identity.SubjectId;
                            if (!string.IsNullOrEmpty(staged.Identity.Email)) ConfigStore.SetBoundEmail(targetProfile, staged.Identity.Email);
                            if (!string.IsNullOrEmpty(staged.Identity.Source) && staged.Identity.Source != "none") targetProfile.IdentitySource = staged.Identity.Source;
                        }
                        ConfigStore.Save(_app.Config);
                    }
                    RefreshUi();
                    Task.Run(() => _app.TriggerSyncNow(true));
                    BeginInvoke(new Action(() => Hide()));
                }));
            });
        }

        private void DoRemoveSelected()
        {
            if (_accountsList.SelectedItems.Count == 0) return;
            string profileId = Convert.ToString(_accountsList.SelectedItems[0].Tag);

            LocalAccountProfile target;
            lock (_app.ConfigLock)
            {
                target = _app.Config.Accounts.Find(a => a.ProfileId == profileId);
                if (target == null) return;
                if (target.UseOsKeyring)
                {
                    MessageBox.Show("Không thể xóa hồ sơ OS Keyring mặc định tại đây; chỉ có thể xóa các hồ sơ phụ đã thêm.", "AI Cockpit", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
            }

            var confirm = MessageBox.Show(
                "Xóa hồ sơ cục bộ \"" + target.DisplayName + "\" khỏi máy Windows?\n\nToken Google cục bộ sẽ bị xóa, còn lịch sử trên bảng điều khiển Web được giữ nguyên với trạng thái Đã ngắt kết nối.",
                "Xóa hồ sơ cục bộ",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm != DialogResult.Yes) return;

            string extKeyToDisconnect = target.ExternalIdentityKey;
            AgyRunner.DeleteProfileData(target.ProfileId);

            CompanionConfig cfgCopy;
            lock (_app.ConfigLock)
            {
                _app.Config.Accounts.Remove(target);
                ConfigStore.Save(_app.Config);
                cfgCopy = _app.Config;
            }
            RefreshUi();

            if (!string.IsNullOrEmpty(extKeyToDisconnect))
            {
                Task.Run(() => SyncClient.DisconnectAccounts(cfgCopy, new List<string> { extKeyToDisconnect }));
            }
        }

        private static string PromptText(string caption)
        {
            using (var dlg = new Form { Width = 440, Height = 160, Text = "AI Cockpit", StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false })
            {
                var lbl = new Label { Left = 14, Top = 12, Width = 396, Text = caption };
                var box = new TextBox { Left = 14, Top = 36, Width = 396 };
                var okBtn = new Button { Text = "Tiếp tục", Left = 248, Width = 78, Top = 76, DialogResult = DialogResult.OK };
                var cancelBtn = new Button { Text = "Hủy", Left = 332, Width = 78, Top = 76, DialogResult = DialogResult.Cancel };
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
