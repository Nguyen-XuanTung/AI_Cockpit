using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    internal sealed class AgyQueryOutcome
    {
        public bool Success { get; set; }
        public string ConnectionStatus { get; set; }
        public string ErrorCode { get; set; }
        public string ErrorMessage { get; set; }
        public string InferredPlanTier { get; set; }
        public string EmailHint { get; set; }
        public List<SyncQuotaItemDto> Quotas { get; set; }

        public AgyQueryOutcome()
        {
            ConnectionStatus = "error";
            InferredPlanTier = "unknown";
            Quotas = new List<SyncQuotaItemDto>();
        }
    }

    internal static class AgyRunner
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

        public static string FindAgyExecutable(string overridePath)
        {
            if (!string.IsNullOrWhiteSpace(overridePath) && File.Exists(overridePath.Trim()))
            {
                return overridePath.Trim();
            }

            string defaultPath = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                ".gemini", "bin", "agy.exe"
            );
            if (File.Exists(defaultPath)) return defaultPath;

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            foreach (string dir in pathEnv.Split(';'))
            {
                if (string.IsNullOrWhiteSpace(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir.Trim(), "agy.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            return null;
        }

        public static string GetVersion(string agyPath)
        {
            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath)) return null;
            var res = RunProcess(agyPath, "--version", null, false, 8000);
            if (res.ExitCode != 0 || string.IsNullOrWhiteSpace(res.Stdout)) return null;
            return res.Stdout.Trim().Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();
        }

        public static string NormalizeResetTimeUtc(string rawReset)
        {
            if (string.IsNullOrWhiteSpace(rawReset)) return null;
            DateTime parsed;
            if (!DateTime.TryParse(rawReset.Trim(), null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out parsed))
            {
                return null;
            }
            if (parsed.Year < 2000) return null;
            return parsed.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ");
        }

        public static AgyQueryOutcome ParseUsageAndCredits(string usageStdout, string creditsStdout, string fetchedAtIso)
        {
            var outcome = new AgyQueryOutcome();
            try
            {
                var root = Json.DeserializeObject(usageStdout) as Dictionary<string, object>;
                if (root == null || !string.Equals(GetString(root, "status"), "SUCCESS", StringComparison.OrdinalIgnoreCase))
                {
                    outcome.ErrorCode = "AGY_INVALID_RESPONSE";
                    outcome.ErrorMessage = "Đầu ra từ agy usage không hợp lệ.";
                    return outcome;
                }

                var cmd = root.ContainsKey("command") ? root["command"] as Dictionary<string, object> : null;
                var data = cmd != null && cmd.ContainsKey("data") ? cmd["data"] as Dictionary<string, object> : null;
                var groupsObj = data != null && data.ContainsKey("groups") ? data["groups"] as object[] : null;
                if (groupsObj == null)
                {
                    outcome.ErrorCode = "AGY_MISSING_GROUPS";
                    outcome.ErrorMessage = "Không có nhóm hạn mức trong dữ liệu agy usage.";
                    return outcome;
                }

                bool hasFiveHour = false;
                bool hasThirdParty = false;

                foreach (var gObj in groupsObj)
                {
                    var gDict = gObj as Dictionary<string, object>;
                    if (gDict == null) continue;
                    string groupName = GetString(gDict, "name");
                    if (string.IsNullOrWhiteSpace(groupName)) groupName = "Nhóm mô hình";
                    string groupDesc = GetString(gDict, "description");
                    string groupKey = Regex.Replace(groupName.Trim().ToLowerInvariant(), @"[^a-z0-9]+", "-").Trim('-');
                    if (string.IsNullOrEmpty(groupKey)) groupKey = "group";

                    var modelNames = ExtractModelNames(groupDesc);
                    var buckets = gDict.ContainsKey("buckets") ? gDict["buckets"] as object[] : null;
                    if (buckets == null) continue;

                    foreach (var bObj in buckets)
                    {
                        var bDict = bObj as Dictionary<string, object>;
                        if (bDict == null) continue;
                        string bucketId = GetString(bDict, "id");
                        if (string.IsNullOrWhiteSpace(bucketId)) continue;

                        string bucketName = GetString(bDict, "name");
                        string windowRaw = GetString(bDict, "window").ToLowerInvariant();
                        string windowType = windowRaw == "5h" ? "5h" : windowRaw == "weekly" ? "weekly" : "unknown";
                        if (windowType == "5h") hasFiveHour = true;
                        if (groupKey.Contains("claude") || groupKey.Contains("gpt") || bucketId.Contains("3p")) hasThirdParty = true;

                        double? pct = null;
                        if (bDict.ContainsKey("remaining_fraction") && bDict["remaining_fraction"] != null)
                        {
                            double frac = Convert.ToDouble(bDict["remaining_fraction"]);
                            if (frac >= 0.0 && frac <= 1.0)
                            {
                                pct = Math.Round(frac * 1000.0) / 10.0;
                            }
                        }

                        bool disabled = bDict.ContainsKey("disabled") && Convert.ToBoolean(bDict["disabled"]);
                        string availability = disabled
                            ? "disabled"
                            : !pct.HasValue
                                ? "unknown"
                                : pct.Value <= 0 ? "exhausted"
                                : pct.Value < 10 ? "critical"
                                : pct.Value < 20 ? "low"
                                : "available";

                        outcome.Quotas.Add(new SyncQuotaItemDto
                        {
                            providerId = "antigravity-cli",
                            quotaCategory = "antigravity_quota",
                            groupKey = groupKey,
                            groupName = groupName,
                            bucketId = bucketId,
                            bucketName = string.IsNullOrWhiteSpace(bucketName) ? bucketId : bucketName,
                            windowType = windowType,
                            modelNames = modelNames,
                            remainingPercent = pct,
                            remainingAmount = null,
                            totalAmount = null,
                            unit = pct.HasValue ? "percent" : "unknown",
                            resetAtUtc = NormalizeResetTimeUtc(GetString(bDict, "reset_time")),
                            availabilityStatus = availability,
                            dataSource = "live_cli",
                            fetchedAt = fetchedAtIso,
                            rawDescription = GetString(bDict, "description")
                        });
                    }
                }

                if (!string.IsNullOrWhiteSpace(creditsStdout))
                {
                    try
                    {
                        var cRoot = Json.DeserializeObject(creditsStdout) as Dictionary<string, object>;
                        if (cRoot != null && string.Equals(GetString(cRoot, "status"), "SUCCESS", StringComparison.OrdinalIgnoreCase))
                        {
                            var cCmd = cRoot.ContainsKey("command") ? cRoot["command"] as Dictionary<string, object> : null;
                            var cData = cCmd != null && cCmd.ContainsKey("data") ? cCmd["data"] as Dictionary<string, object> : null;
                            if (cData != null && cData.ContainsKey("remaining_credits") && cData["remaining_credits"] != null)
                            {
                                double credits = Convert.ToDouble(cData["remaining_credits"]);
                                outcome.Quotas.Add(new SyncQuotaItemDto
                                {
                                    providerId = "antigravity-cli",
                                    quotaCategory = "google_ai_credits",
                                    groupKey = "google-ai-credits",
                                    groupName = "Google AI Credits",
                                    bucketId = "remaining-credits",
                                    bucketName = "Số dư tín dụng AI",
                                    windowType = "balance",
                                    modelNames = new List<string>(),
                                    remainingPercent = null,
                                    remainingAmount = credits,
                                    totalAmount = null,
                                    unit = "credits",
                                    resetAtUtc = null,
                                    availabilityStatus = credits > 0 ? "available" : "exhausted",
                                    dataSource = "live_cli",
                                    fetchedAt = fetchedAtIso,
                                    rawDescription = "Số dư AI credits dùng khi vượt hạn mức"
                                });
                            }
                        }
                    }
                    catch { }
                }

                outcome.Success = outcome.Quotas.Count > 0;
                outcome.ConnectionStatus = outcome.Success ? "connected" : "error";
                outcome.InferredPlanTier = (hasFiveHour || hasThirdParty) ? "pro" : (outcome.Success ? "free" : "unknown");
                return outcome;
            }
            catch (Exception ex)
            {
                outcome.Success = false;
                outcome.ConnectionStatus = "error";
                outcome.ErrorCode = "AGY_PARSE_ERROR";
                outcome.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message);
                return outcome;
            }
        }

        public static AgyQueryOutcome QueryProfile(string agyPath, LocalAccountProfile profile)
        {
            string nowIso = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath))
            {
                return new AgyQueryOutcome
                {
                    Success = false,
                    ConnectionStatus = "error",
                    ErrorCode = "AGY_CLI_NOT_FOUND",
                    ErrorMessage = "Không tìm thấy Google Antigravity CLI (agy.exe) trên máy."
                };
            }

            if (profile.UseOsKeyring)
            {
                var usageRes = RunProcess(agyPath, "usage --json", null, false, 20000);
                if (usageRes.ExitCode != 0)
                {
                    return ClassifyCliFailure(usageRes.Stderr, usageRes.Stdout);
                }
                var creditsRes = RunProcess(agyPath, "-p /credits --output-format json --print-timeout 10s", null, false, 15000);
                return ParseUsageAndCredits(usageRes.Stdout, creditsRes.ExitCode == 0 ? creditsRes.Stdout : null, nowIso);
            }

            string tokenDpapiPath = GetProfileTokenPath(profile.ProfileId);
            if (!File.Exists(tokenDpapiPath))
            {
                return new AgyQueryOutcome
                {
                    Success = false,
                    ConnectionStatus = "needs_reauth",
                    ErrorCode = "AUTH_REQUIRED",
                    ErrorMessage = "Hồ sơ này chưa đăng nhập Google hoặc đã bị xóa thông tin xác thực."
                };
            }

            string tempHome = Path.Combine(Path.GetTempPath(), "ac-run-" + Guid.NewGuid().ToString("N"));
            try
            {
                SecurityHelper.EnsureSecureDirectory(tempHome);
                string cliDir = Path.Combine(tempHome, ".gemini", "antigravity-cli");
                SecurityHelper.EnsureSecureDirectory(cliDir);
                byte[] tokenPlain = SecurityHelper.UnprotectBytes(File.ReadAllBytes(tokenDpapiPath));
                string runtimeTokenPath = Path.Combine(cliDir, "antigravity-oauth-token");
                File.WriteAllBytes(runtimeTokenPath, tokenPlain);
                Array.Clear(tokenPlain, 0, tokenPlain.Length);

                var usageRes = RunProcess(agyPath, "usage --json", tempHome, true, 20000);
                string creditsOut = null;
                if (usageRes.ExitCode == 0)
                {
                    var creditsRes = RunProcess(agyPath, "-p /credits --output-format json --print-timeout 10s", tempHome, true, 15000);
                    if (creditsRes.ExitCode == 0) creditsOut = creditsRes.Stdout;
                }

                // Re-encrypt refreshed token if agy renewed it
                if (File.Exists(runtimeTokenPath))
                {
                    byte[] updated = File.ReadAllBytes(runtimeTokenPath);
                    if (updated.Length > 0)
                    {
                        SecurityHelper.EnsureSecureDirectory(Path.GetDirectoryName(tokenDpapiPath));
                        File.WriteAllBytes(tokenDpapiPath, SecurityHelper.ProtectBytes(updated));
                        Array.Clear(updated, 0, updated.Length);
                    }
                }

                string emailHint = ExtractEmailFromLog(Path.Combine(cliDir, "cli.log"));
                if (usageRes.ExitCode != 0)
                {
                    var fail = ClassifyCliFailure(usageRes.Stderr, usageRes.Stdout);
                    fail.EmailHint = emailHint;
                    return fail;
                }

                var parsed = ParseUsageAndCredits(usageRes.Stdout, creditsOut, nowIso);
                parsed.EmailHint = emailHint;
                return parsed;
            }
            catch (Exception ex)
            {
                return new AgyQueryOutcome
                {
                    Success = false,
                    ConnectionStatus = "error",
                    ErrorCode = "PROFILE_QUERY_FAILED",
                    ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message)
                };
            }
            finally
            {
                SecurityHelper.SecureDeleteDirectory(tempHome);
            }
        }

        public static bool LaunchInteractiveAuth(string agyPath, LocalAccountProfile profile, out string emailHint, out string errorMsg)
        {
            emailHint = string.Empty;
            errorMsg = string.Empty;

            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath))
            {
                errorMsg = "Không tìm thấy agy.exe trên máy.";
                return false;
            }

            if (profile.UseOsKeyring)
            {
                var p = new ProcessStartInfo
                {
                    FileName = agyPath,
                    UseShellExecute = true
                };
                var proc = Process.Start(p);
                if (proc != null) proc.WaitForExit();
                return true;
            }

            string tempHome = Path.Combine(Path.GetTempPath(), "ac-auth-" + Guid.NewGuid().ToString("N"));
            try
            {
                SecurityHelper.EnsureSecureDirectory(tempHome);
                string cliDir = Path.Combine(tempHome, ".gemini", "antigravity-cli");
                SecurityHelper.EnsureSecureDirectory(cliDir);
                string tokenPath = Path.Combine(cliDir, "antigravity-oauth-token");

                var psi = new ProcessStartInfo
                {
                    FileName = agyPath,
                    WorkingDirectory = tempHome,
                    UseShellExecute = false
                };
                psi.EnvironmentVariables["HOME"] = tempHome;
                psi.EnvironmentVariables["USERPROFILE"] = tempHome;
                psi.EnvironmentVariables["GEMINI_HOME"] = Path.Combine(tempHome, ".gemini");
                psi.EnvironmentVariables["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] = "1";
                psi.EnvironmentVariables["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true";
                psi.EnvironmentVariables.Remove("GEMINI_API_KEY");
                psi.EnvironmentVariables.Remove("GOOGLE_API_KEY");

                using (var proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        errorMsg = "Không khởi động được tiến trình agy.exe.";
                        return false;
                    }

                    // Wait up to 5 minutes for user to finish official Google browser OAuth; close TUI automatically once token file is written
                    var deadline = DateTime.UtcNow.AddMinutes(5);
                    while (!proc.HasExited && DateTime.UtcNow < deadline)
                    {
                        if (File.Exists(tokenPath))
                        {
                            var fi = new FileInfo(tokenPath);
                            if (fi.Length > 40)
                            {
                                Thread.Sleep(1500);
                                try { if (!proc.HasExited) proc.Kill(); } catch { }
                                break;
                            }
                        }
                        Thread.Sleep(500);
                    }
                }

                if (!File.Exists(tokenPath) || new FileInfo(tokenPath).Length == 0)
                {
                    errorMsg = "Chưa hoàn tất đăng nhập Google trong cửa sổ Antigravity CLI.";
                    return false;
                }

                byte[] plain = File.ReadAllBytes(tokenPath);
                string dpapiDest = GetProfileTokenPath(profile.ProfileId);
                SecurityHelper.EnsureSecureDirectory(Path.GetDirectoryName(dpapiDest));
                File.WriteAllBytes(dpapiDest, SecurityHelper.ProtectBytes(plain));
                Array.Clear(plain, 0, plain.Length);

                emailHint = ExtractEmailFromLog(Path.Combine(cliDir, "cli.log"));
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message);
                return false;
            }
            finally
            {
                SecurityHelper.SecureDeleteDirectory(tempHome);
            }
        }

        public static string GetProfileTokenPath(string profileId)
        {
            return Path.Combine(SecurityHelper.ProfilesDir, profileId, "token.dpapi");
        }

        public static void DeleteProfileData(string profileId)
        {
            string dir = Path.Combine(SecurityHelper.ProfilesDir, profileId);
            SecurityHelper.SecureDeleteDirectory(dir);
        }

        private static string ExtractEmailFromLog(string logPath)
        {
            try
            {
                if (!File.Exists(logPath)) return string.Empty;
                string txt = File.ReadAllText(logPath, Encoding.UTF8);
                var m = Regex.Match(txt, @"email=([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})");
                return m.Success ? m.Groups[1].Value.ToLowerInvariant() : string.Empty;
            }
            catch
            {
                return string.Empty;
            }
        }

        private static AgyQueryOutcome ClassifyCliFailure(string stderr, string stdout)
        {
            string combined = ((stderr ?? string.Empty) + "\n" + (stdout ?? string.Empty)).ToLowerInvariant();
            string code = "AGY_CLI_FAILED";
            string status = "error";
            if (combined.Contains("please sign in") || combined.Contains("authentication required") || combined.Contains("invalid_grant") || combined.Contains("not logged into"))
            {
                code = "AUTH_REQUIRED";
                status = "needs_reauth";
            }
            else if (combined.Contains("not eligible") || combined.Contains("location"))
            {
                code = "REGION_INELIGIBLE";
            }
            string safeDetail = SecurityHelper.RedactSensitiveText((stderr ?? string.Empty).Trim());
            if (safeDetail.Length > 300) safeDetail = safeDetail.Substring(0, 300);
            return new AgyQueryOutcome
            {
                Success = false,
                ConnectionStatus = status,
                ErrorCode = code,
                ErrorMessage = string.IsNullOrEmpty(safeDetail) ? "Truy vấn agy CLI thất bại." : safeDetail
            };
        }

        private static List<string> ExtractModelNames(string desc)
        {
            var list = new List<string>();
            if (string.IsNullOrWhiteSpace(desc)) return list;
            int idx = desc.IndexOf("Models within this group:", StringComparison.OrdinalIgnoreCase);
            if (idx < 0) return list;
            string tail = desc.Substring(idx + "Models within this group:".Length);
            foreach (var part in tail.Split(','))
            {
                string trimmed = part.Trim().TrimEnd('.');
                if (!string.IsNullOrEmpty(trimmed)) list.Add(trimmed);
            }
            return list;
        }

        private static string GetString(Dictionary<string, object> dict, string key)
        {
            if (!dict.ContainsKey(key) || dict[key] == null) return string.Empty;
            return Convert.ToString(dict[key]) ?? string.Empty;
        }

        private sealed class ProcResult
        {
            public int ExitCode;
            public string Stdout;
            public string Stderr;
        }

        private static ProcResult RunProcess(string exePath, string args, string isolatedHome, bool forceFileStorage, int timeoutMs)
        {
            var psi = new ProcessStartInfo
            {
                FileName = exePath,
                Arguments = args,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.EnvironmentVariables["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true";
            psi.EnvironmentVariables["AGY_CLI_NONINTERACTIVE_HEADLESS"] = "1";
            if (!string.IsNullOrEmpty(isolatedHome))
            {
                psi.WorkingDirectory = isolatedHome;
                psi.EnvironmentVariables["HOME"] = isolatedHome;
                psi.EnvironmentVariables["USERPROFILE"] = isolatedHome;
                psi.EnvironmentVariables["GEMINI_HOME"] = Path.Combine(isolatedHome, ".gemini");
            }
            if (forceFileStorage)
            {
                psi.EnvironmentVariables["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] = "1";
                psi.EnvironmentVariables.Remove("GEMINI_API_KEY");
                psi.EnvironmentVariables.Remove("GOOGLE_API_KEY");
            }

            using (var proc = Process.Start(psi))
            {
                if (proc == null)
                {
                    return new ProcResult { ExitCode = -1, Stdout = string.Empty, Stderr = "Cannot start process" };
                }
                var outTask = proc.StandardOutput.ReadToEndAsync();
                var errTask = proc.StandardError.ReadToEndAsync();
                if (!proc.WaitForExit(timeoutMs))
                {
                    try { proc.Kill(); } catch { }
                    return new ProcResult { ExitCode = -2, Stdout = string.Empty, Stderr = "Process timed out" };
                }
                return new ProcResult
                {
                    ExitCode = proc.ExitCode,
                    Stdout = outTask.Result,
                    Stderr = errTask.Result
                };
            }
        }
    }
}
