using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    internal enum IdentityVerificationLevel
    {
        None,
        Unverified,
        CliProvided,
        UserConfirmed,
        CryptographicallyVerified
    }

    internal enum IdentityMatchResult
    {
        Match,
        Mismatch,
        Unknown
    }

    internal sealed class AccountIdentityInfo
    {
        public string SubjectId { get; set; }
        public string Email { get; set; }
        public string Source { get; set; }
        public IdentityVerificationLevel VerificationLevel { get; set; }

        public AccountIdentityInfo()
        {
            SubjectId = string.Empty;
            Email = string.Empty;
            Source = "none";
            VerificationLevel = IdentityVerificationLevel.None;
        }
    }

    internal sealed class StagingAuthResult
    {
        public bool Success { get; set; }
        public bool Canceled { get; set; }
        public bool TimedOut { get; set; }
        public byte[] ProtectedTokenBytes { get; set; }
        public AccountIdentityInfo Identity { get; set; }
        public string ErrorMessage { get; set; }

        public StagingAuthResult()
        {
            Identity = new AccountIdentityInfo();
            ErrorMessage = string.Empty;
        }
    }

    internal sealed class AcpProbeResult
    {
        public bool Success { get; set; }
        public bool IsAuthenticated { get; set; }
        public string Email { get; set; }
        public string PlanTier { get; set; }
        public string PlanSource { get; set; }
        public string TierDisplayName { get; set; }
        public string ErrorCode { get; set; }
        public string ErrorMessage { get; set; }
        public AccountIdentityInfo Identity { get; set; }

        public AcpProbeResult()
        {
            Email = string.Empty;
            PlanTier = "unknown";
            PlanSource = "unknown";
            TierDisplayName = string.Empty;
            ErrorCode = string.Empty;
            ErrorMessage = string.Empty;
            Identity = new AccountIdentityInfo();
        }
    }

    internal sealed class AgyQueryOutcome
    {
        public bool Success { get; set; }
        public string ConnectionStatus { get; set; }
        public string ErrorCode { get; set; }
        public string ErrorMessage { get; set; }
        public string InferredPlanTier { get; set; }
        public AccountIdentityInfo ObservedIdentity { get; set; }
        public bool CreditsCircuitBreakerTripped { get; set; }
        public List<SyncQuotaItemDto> Quotas { get; set; }

        public AgyQueryOutcome()
        {
            ConnectionStatus = "error";
            InferredPlanTier = "unknown";
            ObservedIdentity = new AccountIdentityInfo();
            Quotas = new List<SyncQuotaItemDto>();
        }
    }

    internal static class AgyRunner
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
        private static readonly Dictionary<string, object> ProfileLocks = new Dictionary<string, object>();
        private static readonly object ProfileLocksDictLock = new object();

        private static object GetProfileLock(string profileId)
        {
            string key = string.IsNullOrEmpty(profileId) ? "default" : profileId;
            lock (ProfileLocksDictLock)
            {
                object obj;
                if (!ProfileLocks.TryGetValue(key, out obj))
                {
                    obj = new object();
                    ProfileLocks[key] = obj;
                }
                return obj;
            }
        }

        private static T WithProfileExecutionLock<T>(string profileId, Func<T> action)
        {
            object inProc = GetProfileLock(profileId);
            lock (inProc)
            {
                string mutexName = @"Local\AICockpitProfile_" + SecurityHelper.ComputeSha256Hex(profileId ?? "default").Substring(0, 12);
                using (var mutex = new Mutex(false, mutexName))
                {
                    bool acquired = false;
                    try
                    {
                        try { acquired = mutex.WaitOne(TimeSpan.FromSeconds(15), false); }
                        catch (AbandonedMutexException) { acquired = true; }
                        if (!acquired)
                        {
                            throw new TimeoutException("Hồ sơ đang được truy vấn bởi một tiến trình khác.");
                        }
                        return action();
                    }
                    finally
                    {
                        if (acquired)
                        {
                            try { mutex.ReleaseMutex(); } catch { }
                        }
                    }
                }
            }
        }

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
            var res = RunProcess(agyPath, "--version", null, null, false, 8000);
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

        public static AgyQueryOutcome ParseUsageAndCredits(
            string usageStdout,
            string creditsStdout,
            string fetchedAtIso,
            bool redactEmails = true)
        {
            var outcome = new AgyQueryOutcome();
            try
            {
                if (string.IsNullOrWhiteSpace(usageStdout))
                {
                    outcome.ErrorCode = "AGY_INVALID_RESPONSE";
                    outcome.ErrorMessage = "Đầu ra từ agy usage rỗng hoặc không hợp lệ.";
                    return outcome;
                }

                var root = Json.DeserializeObject(usageStdout) as Dictionary<string, object>;
                if (root == null || !string.Equals(GetString(root, "status"), "SUCCESS", StringComparison.OrdinalIgnoreCase))
                {
                    outcome.ErrorCode = "AGY_INVALID_RESPONSE";
                    outcome.ErrorMessage = "Đầu ra từ agy usage không trả về status SUCCESS.";
                    return outcome;
                }

                var cmd = root.ContainsKey("command") ? root["command"] as Dictionary<string, object> : null;
                if (cmd == null || !string.Equals(GetString(cmd, "name"), "usage", StringComparison.OrdinalIgnoreCase))
                {
                    outcome.ErrorCode = "AGY_SCHEMA_CHANGED";
                    outcome.ErrorMessage = "Cấu trúc phản hồi agy usage đã thay đổi (thiếu command.usage).";
                    return outcome;
                }

                var data = cmd.ContainsKey("data") ? cmd["data"] as Dictionary<string, object> : null;
                var groupsObj = data != null && data.ContainsKey("groups") ? data["groups"] as object[] : null;
                if (groupsObj == null)
                {
                    outcome.ErrorCode = "AGY_SCHEMA_CHANGED";
                    outcome.ErrorMessage = "Cấu trúc phản hồi agy usage thiếu mảng groups.";
                    return outcome;
                }

                bool hasFiveHour = false;
                bool hasThirdParty = false;
                bool hasFrontierGemini = false;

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
                    string joinedModels = string.Join(" ", modelNames).ToLowerInvariant();
                    if (joinedModels.Contains("neon") || joinedModels.Contains("carbon") || joinedModels.Contains("orchestrator"))
                    {
                        hasFrontierGemini = true;
                    }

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
                        if (groupKey.Contains("claude") || groupKey.Contains("gpt") || bucketId.ToLowerInvariant().Contains("3p"))
                        {
                            hasThirdParty = true;
                        }

                        double? pct = null;
                        if (bDict.ContainsKey("remaining_fraction") && bDict["remaining_fraction"] != null)
                        {
                            try
                            {
                                double frac = Convert.ToDouble(bDict["remaining_fraction"], System.Globalization.CultureInfo.InvariantCulture);
                                if (!double.IsNaN(frac) && !double.IsInfinity(frac) && frac >= 0.0 && frac <= 1.0)
                                {
                                    pct = Math.Round(frac * 1000.0) / 10.0;
                                }
                            }
                            catch { pct = null; }
                        }

                        bool disabled = false;
                        if (bDict.ContainsKey("disabled") && bDict["disabled"] != null)
                        {
                            try { disabled = Convert.ToBoolean(bDict["disabled"]); } catch { disabled = false; }
                        }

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
                            rawDescription = SecurityHelper.RedactSensitiveText(GetString(bDict, "description"), redactEmails)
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
                            int numTurns = 0;
                            if (cRoot.ContainsKey("num_turns") && cRoot["num_turns"] != null)
                            {
                                int.TryParse(Convert.ToString(cRoot["num_turns"]), out numTurns);
                            }
                            double totalTokens = 0;
                            var usageObj = cRoot.ContainsKey("usage") ? cRoot["usage"] as Dictionary<string, object> : null;
                            if (usageObj != null && usageObj.ContainsKey("total_tokens") && usageObj["total_tokens"] != null)
                            {
                                double.TryParse(Convert.ToString(usageObj["total_tokens"]), out totalTokens);
                            }

                            var cCmd = cRoot.ContainsKey("command") ? cRoot["command"] as Dictionary<string, object> : null;
                            string cCmdName = cCmd != null ? GetString(cCmd, "name") : string.Empty;

                            if (numTurns > 0 || totalTokens > 0 || !string.Equals(cCmdName, "credits", StringComparison.OrdinalIgnoreCase))
                            {
                                // Circuit breaker: /credits unexpectedly invoked inference or returned non-credits command
                                outcome.CreditsCircuitBreakerTripped = true;
                            }
                            else
                            {
                                var cData = cCmd != null && cCmd.ContainsKey("data") ? cCmd["data"] as Dictionary<string, object> : null;
                                if (cData != null && cData.ContainsKey("remaining_credits") && cData["remaining_credits"] != null)
                                {
                                    double credits = Convert.ToDouble(cData["remaining_credits"], System.Globalization.CultureInfo.InvariantCulture);
                                    if (credits >= 0)
                                    {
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
                        }
                    }
                    catch { }
                }

                outcome.Success = outcome.Quotas.Count > 0;
                outcome.ConnectionStatus = outcome.Success ? "connected" : "error";
                // Never claim Pro or Ultra when CLI only exposes Free vs Paid tier characteristics
                outcome.InferredPlanTier = (hasFiveHour || hasThirdParty || hasFrontierGemini) ? "paid" : (outcome.Success ? "free" : "unknown");
                return outcome;
            }
            catch (Exception ex)
            {
                outcome.Success = false;
                outcome.ConnectionStatus = "error";
                outcome.ErrorCode = "AGY_PARSE_ERROR";
                outcome.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return outcome;
            }
        }

        public static string NormalizeAcpTierId(string tierId, string tierName)
        {
            string combined = ((tierId ?? string.Empty) + " " + (tierName ?? string.Empty)).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(combined)) return "unknown";
            if (combined.Contains("ultra")) return "ultra";
            if (combined.Contains("pro")) return "pro";
            if (combined.Contains("free") || combined.Contains("plus") || combined.Contains("standard")) return "free";
            return "unknown";
        }

        public static AcpProbeResult ParseAcpSessionAndLog(string sessionNewJsonLine, string logContent)
        {
            var res = new AcpProbeResult();

            if (!string.IsNullOrWhiteSpace(sessionNewJsonLine))
            {
                try
                {
                    var root = Json.DeserializeObject(sessionNewJsonLine) as Dictionary<string, object>;
                    if (root != null)
                    {
                        if (root.ContainsKey("error") && root["error"] is Dictionary<string, object>)
                        {
                            var errObj = root["error"] as Dictionary<string, object>;
                            string errMsg = GetString(errObj, "message");
                            string lower = errMsg.ToLowerInvariant();
                            if (lower.Contains("authentication required") || lower.Contains("not logged into") || lower.Contains("please sign in"))
                            {
                                res.IsAuthenticated = false;
                                res.ErrorCode = "AUTH_REQUIRED";
                                res.ErrorMessage = "Antigravity CLI chưa đăng nhập tài khoản Google.";
                            }
                            else
                            {
                                res.ErrorCode = "ACP_ERROR";
                                res.ErrorMessage = SecurityHelper.RedactSensitiveText(errMsg, true);
                            }
                        }
                        else if (root.ContainsKey("result") && root["result"] is Dictionary<string, object>)
                        {
                            var resObj = root["result"] as Dictionary<string, object>;
                            res.Success = true;
                            res.IsAuthenticated = true;

                            var meta = resObj.ContainsKey("_meta") ? resObj["_meta"] as Dictionary<string, object> : null;
                            var agyMeta = meta != null && meta.ContainsKey("antigravity") ? meta["antigravity"] as Dictionary<string, object> : null;
                            var tierObj = agyMeta != null && agyMeta.ContainsKey("tier") ? agyMeta["tier"] as Dictionary<string, object> : null;
                            if (tierObj != null)
                            {
                                string tid = GetString(tierObj, "id");
                                string tname = GetString(tierObj, "name");
                                string normalizedTier = NormalizeAcpTierId(tid, tname);
                                if (normalizedTier != "unknown")
                                {
                                    res.PlanTier = normalizedTier;
                                    res.PlanSource = "provider_verified";
                                    res.TierDisplayName = tname;
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            if (!string.IsNullOrEmpty(logContent))
            {
                var oauthMatch = Regex.Match(logContent, @"OAuth:\s+authenticated successfully as\s+([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})", RegexOptions.IgnoreCase);
                string email = oauthMatch.Success ? oauthMatch.Groups[1].Value.Trim().ToLowerInvariant() : string.Empty;
                if (string.IsNullOrEmpty(email))
                {
                    var fallbackMatch = Regex.Match(logContent, @"email=([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})", RegexOptions.IgnoreCase);
                    if (fallbackMatch.Success) email = fallbackMatch.Groups[1].Value.Trim().ToLowerInvariant();
                }

                if (!string.IsNullOrEmpty(email))
                {
                    res.Email = email;
                    res.Identity = new AccountIdentityInfo
                    {
                        Email = email,
                        Source = "acp_oauth_session",
                        VerificationLevel = IdentityVerificationLevel.CliProvided
                    };
                }

                if (string.IsNullOrEmpty(res.ErrorCode) &&
                    !res.IsAuthenticated &&
                    (logContent.IndexOf("You are not logged into Antigravity", StringComparison.OrdinalIgnoreCase) >= 0 ||
                     logContent.IndexOf("error getting token source", StringComparison.OrdinalIgnoreCase) >= 0))
                {
                    res.IsAuthenticated = false;
                    res.ErrorCode = "AUTH_REQUIRED";
                    res.ErrorMessage = "Antigravity CLI chưa đăng nhập tài khoản Google.";
                }
            }

            return res;
        }

        private static string ReadJsonRpcLineWithId(Process proc, string targetId, int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(Math.Max(500, timeoutMs));
            string pattern = "\"id\"\\s*:\\s*" + targetId + "(?:[,\\s}])";
            while (DateTime.UtcNow < deadline)
            {
                int remaining = (int)Math.Max(100, (deadline - DateTime.UtcNow).TotalMilliseconds);
                var task = proc.StandardOutput.ReadLineAsync();
                if (!task.Wait(remaining))
                {
                    return null;
                }
                string line = task.Result;
                if (line == null) return null;
                if (Regex.IsMatch(line, pattern))
                {
                    return line;
                }
            }
            return null;
        }

        public static AcpProbeResult ProbeOfficialAcpSession(string agyPath, int timeoutMs = 15000)
        {
            var fallback = new AcpProbeResult();
            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath))
            {
                fallback.ErrorCode = "AGY_CLI_NOT_FOUND";
                fallback.ErrorMessage = "Không tìm thấy Google Antigravity CLI (agy.exe) trên máy.";
                return fallback;
            }

            string tempDir = Path.Combine(SecurityHelper.RuntimeRootDir, "ac-acp-" + Guid.NewGuid().ToString("N"));
            try
            {
                SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.RuntimeRootDir, false);
                SecurityHelper.EnsureSecureDirectoryStrict(tempDir, true);
                File.WriteAllText(Path.Combine(tempDir, ".pid"), Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8);
                string logPath = Path.Combine(tempDir, "acp.log");

                var psi = new ProcessStartInfo
                {
                    FileName = agyPath,
                    Arguments = "acp --disable-telemetry --log-file \"" + logPath + "\"",
                    WorkingDirectory = tempDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                psi.EnvironmentVariables["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true";

                string sessionLine = null;
                using (var proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        fallback.ErrorCode = "ACP_START_FAILED";
                        fallback.ErrorMessage = "Không khởi động được agy acp.";
                        return fallback;
                    }
                    try
                    {
                        proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":1,\"clientInfo\":{\"name\":\"ai-cockpit\",\"version\":\"1.1.0\"}}}");
                        proc.StandardInput.Flush();
                        string initLine = ReadJsonRpcLineWithId(proc, "1", 5000);
                        if (initLine != null)
                        {
                            string cwdJson = Json.Serialize(tempDir);
                            proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"session/new\",\"params\":{\"cwd\":" + cwdJson + ",\"mcpServers\":[]}}");
                            proc.StandardInput.Flush();
                            sessionLine = ReadJsonRpcLineWithId(proc, "2", timeoutMs);
                        }
                    }
                    finally
                    {
                        KillProcessTreeSafe(proc);
                    }
                }

                string logContent = File.Exists(logPath) ? File.ReadAllText(logPath, Encoding.UTF8) : string.Empty;
                var parsed = ParseAcpSessionAndLog(sessionLine, logContent);
                if (sessionLine == null && string.IsNullOrEmpty(parsed.ErrorCode))
                {
                    parsed.ErrorCode = "ACP_TIMEOUT";
                    parsed.ErrorMessage = "Không nhận được phản hồi kịp thời từ agy acp.";
                }
                return parsed;
            }
            catch (Exception ex)
            {
                fallback.ErrorCode = "ACP_ERROR";
                fallback.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return fallback;
            }
            finally
            {
                SecurityHelper.BestEffortDeleteDirectory(tempDir);
            }
        }

        public static AcpProbeResult RunOfficialAcpBrowserLogin(string agyPath, bool clearActiveSessionFirst, int timeoutSeconds = 180)
        {
            var fallback = new AcpProbeResult();
            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath))
            {
                fallback.ErrorCode = "AGY_CLI_NOT_FOUND";
                fallback.ErrorMessage = "Không tìm thấy Google Antigravity CLI (agy.exe) trên máy.";
                return fallback;
            }

            string tempDir = Path.Combine(SecurityHelper.RuntimeRootDir, "ac-acp-auth-" + Guid.NewGuid().ToString("N"));
            try
            {
                SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.RuntimeRootDir, false);
                SecurityHelper.EnsureSecureDirectoryStrict(tempDir, true);
                File.WriteAllText(Path.Combine(tempDir, ".pid"), Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8);
                string logPath = Path.Combine(tempDir, "acp-auth.log");

                var psi = new ProcessStartInfo
                {
                    FileName = agyPath,
                    Arguments = "acp --disable-telemetry --log-file \"" + logPath + "\"",
                    WorkingDirectory = tempDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                psi.EnvironmentVariables["AGY_CLI_DISABLE_AUTO_UPDATE"] = "true";

                string authOrSessionLine = null;
                using (var proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        fallback.ErrorCode = "ACP_START_FAILED";
                        fallback.ErrorMessage = "Không khởi động được luồng đăng nhập Google chính thức.";
                        return fallback;
                    }
                    try
                    {
                        proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":1,\"clientInfo\":{\"name\":\"ai-cockpit\",\"version\":\"1.1.0\"}}}");
                        proc.StandardInput.Flush();
                        string initLine = ReadJsonRpcLineWithId(proc, "1", 6000);
                        if (initLine == null)
                        {
                            fallback.ErrorCode = "ACP_TIMEOUT";
                            fallback.ErrorMessage = "Antigravity CLI không phản hồi khởi tạo ACP.";
                            return fallback;
                        }

                        if (clearActiveSessionFirst)
                        {
                            proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"logout\",\"params\":{}}");
                            proc.StandardInput.Flush();
                            string logoutLine = ReadJsonRpcLineWithId(proc, "10", 5000);
                            if (logoutLine != null && logoutLine.Contains("-32601"))
                            {
                                proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":11,\"method\":\"auth/logout\",\"params\":{}}");
                                proc.StandardInput.Flush();
                                ReadJsonRpcLineWithId(proc, "11", 5000);
                            }
                        }

                        proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"authenticate\",\"params\":{\"methodId\":\"oauth-personal\"}}");
                        proc.StandardInput.Flush();
                        string authLine = ReadJsonRpcLineWithId(proc, "2", Math.Max(30, timeoutSeconds) * 1000);
                        if (authLine == null)
                        {
                            fallback.ErrorCode = "AUTH_TIMEOUT";
                            fallback.ErrorMessage = "Hết thời gian chờ hoàn tất đăng nhập Google trên trình duyệt.";
                            return fallback;
                        }

                        string cwdJson = Json.Serialize(tempDir);
                        proc.StandardInput.WriteLine("{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"session/new\",\"params\":{\"cwd\":" + cwdJson + ",\"mcpServers\":[]}}");
                        proc.StandardInput.Flush();
                        authOrSessionLine = ReadJsonRpcLineWithId(proc, "3", 12000) ?? authLine;
                    }
                    finally
                    {
                        KillProcessTreeSafe(proc);
                    }
                }

                string logContent = File.Exists(logPath) ? File.ReadAllText(logPath, Encoding.UTF8) : string.Empty;
                return ParseAcpSessionAndLog(authOrSessionLine, logContent);
            }
            catch (Exception ex)
            {
                fallback.ErrorCode = "AUTH_ERROR";
                fallback.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return fallback;
            }
            finally
            {
                SecurityHelper.BestEffortDeleteDirectory(tempDir);
            }
        }

        public static AgyQueryOutcome QueryOsKeyringUsageAndCredits(
            string agyPath,
            bool enableCreditsQuery,
            bool disableCreditsQuery,
            CancellationToken cancelToken)
        {
            if (cancelToken.IsCancellationRequested)
            {
                return new AgyQueryOutcome { Success = false, ConnectionStatus = "error", ErrorCode = "CANCELED", ErrorMessage = "Đã hủy đồng bộ." };
            }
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

            string nowIso = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ");
            var usageRes = RunProcess(agyPath, "usage --json", null, null, false, 20000);
            if (usageRes.ExitCode != 0)
            {
                return ClassifyCliFailure(usageRes.Stderr, usageRes.Stdout, false);
            }
            string creditsOut = null;
            if (enableCreditsQuery && !disableCreditsQuery)
            {
                var creditsRes = RunProcess(agyPath, "-p /credits --output-format json --print-timeout 10s", null, null, false, 15000);
                if (creditsRes.ExitCode == 0) creditsOut = creditsRes.Stdout;
            }
            return ParseUsageAndCredits(usageRes.Stdout, creditsOut, nowIso, false);
        }

        public static void ReconcileOsKeyringSync(
            CompanionConfig config,
            AcpProbeResult acpProbe,
            AgyQueryOutcome usageOutcome,
            string nowIso,
            out List<SyncAccountReportDto> reports,
            out bool shouldDisconnectUnlinkedPlaceholder)
        {
            reports = new List<SyncAccountReportDto>();
            shouldDisconnectUnlinkedPlaceholder = false;
            if (config == null) return;
            if (config.Accounts == null) config.Accounts = new List<LocalAccountProfile>();

            string observedEmail = acpProbe != null && !string.IsNullOrEmpty(acpProbe.Email)
                ? acpProbe.Email.Trim().ToLowerInvariant()
                : string.Empty;
            bool authMissing = (acpProbe != null && acpProbe.ErrorCode == "AUTH_REQUIRED") ||
                (usageOutcome != null && usageOutcome.ErrorCode == "AUTH_REQUIRED");

            if (authMissing || usageOutcome == null || !usageOutcome.Success)
            {
                string errCode = authMissing ? "AUTH_REQUIRED" : (usageOutcome != null && !string.IsNullOrEmpty(usageOutcome.ErrorCode) ? usageOutcome.ErrorCode : "AGY_CLI_FAILED");
                string errMsg = authMissing ? "Phiên Antigravity CLI đã hết hạn hoặc chưa đăng nhập." : (usageOutcome != null ? usageOutcome.ErrorMessage : "Không đọc được hạn mức từ Antigravity CLI.");
                string nextStatus = authMissing ? "needs_reauth" : "error";

                foreach (var acc in config.Accounts)
                {
                    if (acc.DeletedOnCloud || !acc.UseOsKeyring) continue;
                    acc.LastStatus = nextStatus;
                    acc.LastError = errMsg ?? string.Empty;
                    reports.Add(new SyncAccountReportDto
                    {
                        externalIdentityKey = acc.ExternalIdentityKey,
                        previousExternalIdentityKey = string.IsNullOrEmpty(acc.LegacyExternalIdentityKey) ? null : acc.LegacyExternalIdentityKey,
                        displayName = string.IsNullOrEmpty(acc.DisplayName) ? "Tài khoản Google" : acc.DisplayName,
                        email = acc.ShareEmailToCloud ? ConfigStore.GetDecryptedBoundEmail(acc) : null,
                        shareEmailToCloud = acc.ShareEmailToCloud,
                        inferredPlanTier = string.IsNullOrEmpty(acc.PlanTier) ? "unknown" : acc.PlanTier,
                        planSource = string.IsNullOrEmpty(acc.PlanSource) ? "unknown" : acc.PlanSource,
                        connectionStatus = nextStatus,
                        errorCode = errCode,
                        errorMessage = errMsg,
                        quotas = new List<SyncQuotaItemDto>()
                    });
                }
                return;
            }

            string resolvedPlanTier = (acpProbe != null && !string.IsNullOrEmpty(acpProbe.PlanTier) && acpProbe.PlanTier != "unknown")
                ? acpProbe.PlanTier
                : usageOutcome.InferredPlanTier;
            string resolvedPlanSource = (acpProbe != null && acpProbe.PlanSource == "provider_verified" && acpProbe.PlanTier != "unknown")
                ? "provider_verified"
                : "inferred";

            if (string.IsNullOrEmpty(observedEmail))
            {
                // Identity protection: NEVER attribute an unknown CLI session's quota to any Gmail profile.
                foreach (var acc in config.Accounts)
                {
                    if (acc.DeletedOnCloud || !acc.UseOsKeyring) continue;
                    acc.LastStatus = "needs_reauth";
                    acc.LastError = "Không xác định được email đang đăng nhập trong CLI nên tạm ngưng ghi quota cho tài khoản này.";
                    reports.Add(new SyncAccountReportDto
                    {
                        externalIdentityKey = acc.ExternalIdentityKey,
                        previousExternalIdentityKey = string.IsNullOrEmpty(acc.LegacyExternalIdentityKey) ? null : acc.LegacyExternalIdentityKey,
                        displayName = acc.DisplayName,
                        email = acc.ShareEmailToCloud ? ConfigStore.GetDecryptedBoundEmail(acc) : null,
                        shareEmailToCloud = acc.ShareEmailToCloud,
                        inferredPlanTier = string.IsNullOrEmpty(acc.PlanTier) ? "unknown" : acc.PlanTier,
                        planSource = string.IsNullOrEmpty(acc.PlanSource) ? "unknown" : acc.PlanSource,
                        connectionStatus = "needs_reauth",
                        errorCode = "IDENTITY_UNKNOWN",
                        errorMessage = acc.LastError,
                        quotas = new List<SyncQuotaItemDto>()
                    });
                }

                reports.Add(new SyncAccountReportDto
                {
                    externalIdentityKey = "acp:unlinked-cli-session",
                    displayName = "Phiên Antigravity hiện tại (chưa liên kết)",
                    email = null,
                    shareEmailToCloud = false,
                    inferredPlanTier = resolvedPlanTier,
                    planSource = resolvedPlanSource,
                    connectionStatus = "unlinked_cli",
                    quotas = usageOutcome.Quotas
                });
                return;
            }

            shouldDisconnectUnlinkedPlaceholder = true;
            string deterministicKey = ConfigStore.ComputeDeterministicIdentityKey(config, observedEmail);
            LocalAccountProfile matched = null;

            foreach (var acc in config.Accounts)
            {
                if (!acc.UseOsKeyring) continue;
                string accEmail = ConfigStore.GetDecryptedBoundEmail(acc);
                if ((!string.IsNullOrEmpty(accEmail) && string.Equals(accEmail, observedEmail, StringComparison.OrdinalIgnoreCase)) ||
                    string.Equals(acc.ExternalIdentityKey, deterministicKey, StringComparison.Ordinal))
                {
                    matched = acc;
                    break;
                }
            }

            // Migrate an unbound legacy os-keyring-default profile once the active Gmail is confirmed
            if (matched == null)
            {
                foreach (var acc in config.Accounts)
                {
                    if (acc.UseOsKeyring && !acc.DeletedOnCloud && string.IsNullOrEmpty(ConfigStore.GetDecryptedBoundEmail(acc)))
                    {
                        matched = acc;
                        matched.LegacyExternalIdentityKey = acc.ExternalIdentityKey;
                        matched.ExternalIdentityKey = deterministicKey;
                        break;
                    }
                }
            }

            if (matched == null)
            {
                matched = new LocalAccountProfile
                {
                    ProfileId = "keyring-" + Guid.NewGuid().ToString("N").Substring(0, 12),
                    ExternalIdentityKey = deterministicKey,
                    DisplayName = observedEmail,
                    UseOsKeyring = true,
                    ShareEmailToCloud = true,
                    IdentitySource = "acp_oauth_session",
                    IdentityVerificationState = "cli_provided"
                };
                config.Accounts.Add(matched);
            }

            if (!matched.DeletedOnCloud)
            {
                matched.ShareEmailToCloud = true;
                if (string.IsNullOrEmpty(matched.DisplayName) || matched.DisplayName == "Tài khoản Antigravity mặc định")
                {
                    matched.DisplayName = observedEmail;
                }
                ConfigStore.SetBoundEmail(matched, observedEmail);
                matched.IdentitySource = "acp_oauth_session";
                matched.IdentityVerificationState = "cli_provided";
                matched.PlanTier = resolvedPlanTier;
                matched.PlanSource = resolvedPlanSource;
                matched.LastStatus = "connected";
                matched.LastError = string.Empty;
                matched.LastSyncAtUtc = nowIso;

                reports.Add(new SyncAccountReportDto
                {
                    externalIdentityKey = matched.ExternalIdentityKey,
                    previousExternalIdentityKey = string.IsNullOrEmpty(matched.LegacyExternalIdentityKey) ? null : matched.LegacyExternalIdentityKey,
                    displayName = matched.DisplayName,
                    email = observedEmail,
                    shareEmailToCloud = true,
                    inferredPlanTier = resolvedPlanTier,
                    planSource = resolvedPlanSource,
                    connectionStatus = "connected",
                    quotas = usageOutcome.Quotas
                });
            }

            // Protect every other Gmail-bound profile from receiving quotas of the newly switched account
            foreach (var acc in config.Accounts)
            {
                if (acc.DeletedOnCloud || !acc.UseOsKeyring || ReferenceEquals(acc, matched)) continue;
                string otherEmail = ConfigStore.GetDecryptedBoundEmail(acc);
                acc.LastStatus = "switched_away";
                acc.LastError = "Antigravity CLI đang đăng nhập " + observedEmail + ". Nhấn Kết nối lại để chuyển về tài khoản này.";
                reports.Add(new SyncAccountReportDto
                {
                    externalIdentityKey = acc.ExternalIdentityKey,
                    previousExternalIdentityKey = string.IsNullOrEmpty(acc.LegacyExternalIdentityKey) ? null : acc.LegacyExternalIdentityKey,
                    displayName = string.IsNullOrEmpty(acc.DisplayName) ? otherEmail : acc.DisplayName,
                    email = acc.ShareEmailToCloud && !string.IsNullOrEmpty(otherEmail) ? otherEmail : null,
                    shareEmailToCloud = acc.ShareEmailToCloud,
                    inferredPlanTier = string.IsNullOrEmpty(acc.PlanTier) ? "unknown" : acc.PlanTier,
                    planSource = string.IsNullOrEmpty(acc.PlanSource) ? "unknown" : acc.PlanSource,
                    connectionStatus = "switched_away",
                    errorCode = "CLI_ACTIVE_ACCOUNT_CHANGED",
                    errorMessage = acc.LastError,
                    quotas = new List<SyncQuotaItemDto>()
                });
            }
        }

        public static AccountIdentityInfo ExtractIdentityFromTokenAndLog(byte[] rawTokenBytes, string logPath)
        {
            var info = new AccountIdentityInfo();

            if (rawTokenBytes != null && rawTokenBytes.Length > 0)
            {
                try
                {
                    string txt = Encoding.UTF8.GetString(rawTokenBytes).Trim();
                    if (txt.StartsWith("{"))
                    {
                        var dict = Json.DeserializeObject(txt) as Dictionary<string, object>;
                        if (dict != null)
                        {
                            string idToken = GetString(dict, "id_token");
                            if (!string.IsNullOrEmpty(idToken))
                            {
                                string[] parts = idToken.Split('.');
                                if (parts.Length >= 2)
                                {
                                    string claimsJson = Encoding.UTF8.GetString(SecurityHelper.Base64UrlDecode(parts[1]));
                                    var claims = Json.DeserializeObject(claimsJson) as Dictionary<string, object>;
                                    if (claims != null)
                                    {
                                        string sub = GetString(claims, "sub");
                                        string mail = GetString(claims, "email").Trim().ToLowerInvariant();
                                        if (!string.IsNullOrEmpty(sub) || !string.IsNullOrEmpty(mail))
                                        {
                                            // Decoding JWT payload without JWKS signature, iss, aud, and exp verification is NEVER cryptographically verified.
                                            info.SubjectId = sub;
                                            info.Email = mail;
                                            info.Source = "id_token_jwt_unverified";
                                            info.VerificationLevel = IdentityVerificationLevel.Unverified;
                                            return info;
                                        }
                                    }
                                }
                            }

                            string topSub = GetString(dict, "sub");
                            if (string.IsNullOrEmpty(topSub)) topSub = GetString(dict, "account_id");
                            string topMail = GetString(dict, "email").Trim().ToLowerInvariant();
                            if (!string.IsNullOrEmpty(topSub) || !string.IsNullOrEmpty(topMail))
                            {
                                info.SubjectId = topSub;
                                info.Email = topMail;
                                info.Source = "token_json_unverified";
                                info.VerificationLevel = IdentityVerificationLevel.Unverified;
                                return info;
                            }
                        }
                    }
                }
                catch { }
            }

            string logEmail = ExtractEmailFromLog(logPath);
            if (!string.IsNullOrEmpty(logEmail))
            {
                info.Email = logEmail;
                info.Source = "cli_log_unverified";
                info.VerificationLevel = IdentityVerificationLevel.Unverified;
            }
            return info;
        }

        public static IdentityMatchResult CheckIdentityMatch(LocalAccountProfile profile, AccountIdentityInfo observed, out string detailReason)
        {
            detailReason = string.Empty;
            if (profile == null || observed == null)
            {
                detailReason = "Thiếu hồ sơ hoặc dữ liệu định danh để đối chiếu.";
                return IdentityMatchResult.Unknown;
            }

            string expectedSub = !string.IsNullOrEmpty(profile.BoundSubjectId)
                ? profile.BoundSubjectId.Trim()
                : (profile.VerifiedSubjectId ?? string.Empty).Trim();
            string expectedEmail = ConfigStore.GetDecryptedBoundEmail(profile).Trim();
            string observedSub = (observed.SubjectId ?? string.Empty).Trim();
            string observedEmail = (observed.Email ?? string.Empty).Trim();

            if (string.IsNullOrEmpty(expectedSub) && string.IsNullOrEmpty(expectedEmail))
            {
                detailReason = "Hồ sơ hiện tại chưa có định danh gắn kết để đối chiếu.";
                return IdentityMatchResult.Unknown;
            }

            if (string.IsNullOrEmpty(observedSub) && string.IsNullOrEmpty(observedEmail))
            {
                detailReason = "Phiên hiện tại không cung cấp dữ liệu định danh để đối chiếu.";
                return IdentityMatchResult.Unknown;
            }

            if (!string.IsNullOrEmpty(expectedSub))
            {
                if (!string.IsNullOrEmpty(observedSub))
                {
                    if (!string.Equals(expectedSub, observedSub, StringComparison.Ordinal))
                    {
                        detailReason = "Mã định danh Google (subject) của phiên hiện tại khác với hồ sơ ban đầu.";
                        return IdentityMatchResult.Mismatch;
                    }
                    if (!string.IsNullOrEmpty(expectedEmail) &&
                        !string.IsNullOrEmpty(observedEmail) &&
                        !string.Equals(expectedEmail, observedEmail, StringComparison.OrdinalIgnoreCase) &&
                        observed.VerificationLevel != IdentityVerificationLevel.CryptographicallyVerified)
                    {
                        detailReason = "Địa chỉ email thay đổi trong khi JWT subject chưa được xác minh bằng mật mã.";
                        return IdentityMatchResult.Mismatch;
                    }
                    return IdentityMatchResult.Match;
                }

                if (!string.IsNullOrEmpty(expectedEmail) &&
                    !string.IsNullOrEmpty(observedEmail) &&
                    !string.Equals(expectedEmail, observedEmail, StringComparison.OrdinalIgnoreCase))
                {
                    detailReason = "Địa chỉ email vừa quan sát khác với hồ sơ ban đầu.";
                    return IdentityMatchResult.Mismatch;
                }

                detailReason = "Thiếu mã subject ở phiên hiện tại nên không thể tự động xác nhận khớp hồ sơ.";
                return IdentityMatchResult.Unknown;
            }

            if (string.IsNullOrEmpty(observedEmail))
            {
                detailReason = "Thiếu địa chỉ email ở phiên hiện tại nên không thể đối chiếu với hồ sơ.";
                return IdentityMatchResult.Unknown;
            }

            if (!string.Equals(expectedEmail, observedEmail, StringComparison.OrdinalIgnoreCase))
            {
                detailReason = "Địa chỉ email vừa quan sát khác với hồ sơ đang gắn kết.";
                return IdentityMatchResult.Mismatch;
            }

            return IdentityMatchResult.Match;
        }

        public static bool EvaluateReauthCommitPolicy(
            LocalAccountProfile targetProfile,
            AccountIdentityInfo stagedIdentity,
            IEnumerable<LocalAccountProfile> allProfiles,
            out IdentityMatchResult matchResult,
            out LocalAccountProfile duplicateOther,
            out bool requiresUserConfirmation,
            out string reason)
        {
            duplicateOther = null;
            requiresUserConfirmation = true;
            matchResult = CheckIdentityMatch(targetProfile, stagedIdentity, out reason);

            if (matchResult == IdentityMatchResult.Mismatch)
            {
                duplicateOther = FindDuplicateProfile(allProfiles, stagedIdentity, targetProfile != null ? targetProfile.ProfileId : null);
                return false;
            }

            if (matchResult == IdentityMatchResult.Unknown)
            {
                if (string.IsNullOrEmpty(reason))
                {
                    reason = "Không đủ dữ liệu định danh để đối chiếu tự động.";
                }
                requiresUserConfirmation = true;
                return false;
            }

            if (stagedIdentity == null || stagedIdentity.VerificationLevel != IdentityVerificationLevel.CryptographicallyVerified)
            {
                reason = "Dữ liệu định danh chỉ mới đọc từ CLI chưa qua xác minh chữ ký mật mã (issuer/JWKS).";
                requiresUserConfirmation = true;
                return true;
            }

            requiresUserConfirmation = false;
            return true;
        }

        public static LocalAccountProfile FindDuplicateProfile(
            IEnumerable<LocalAccountProfile> accounts,
            AccountIdentityInfo observed,
            string excludeProfileId)
        {
            if (accounts == null || observed == null) return null;
            foreach (var acc in accounts)
            {
                if (acc == null || acc.DeletedOnCloud) continue;
                if (!string.IsNullOrEmpty(excludeProfileId) && acc.ProfileId == excludeProfileId) continue;

                string existingSub = !string.IsNullOrEmpty(acc.BoundSubjectId)
                    ? acc.BoundSubjectId.Trim()
                    : (acc.VerifiedSubjectId ?? string.Empty).Trim();
                if (!string.IsNullOrEmpty(existingSub) &&
                    !string.IsNullOrEmpty(observed.SubjectId) &&
                    string.Equals(existingSub, observed.SubjectId, StringComparison.Ordinal))
                {
                    return acc;
                }

                string existingEmail = ConfigStore.GetDecryptedBoundEmail(acc);
                if (!string.IsNullOrEmpty(existingEmail) &&
                    !string.IsNullOrEmpty(observed.Email) &&
                    string.Equals(existingEmail.Trim(), observed.Email.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return acc;
                }
            }
            return null;
        }

        public static AgyQueryOutcome QueryProfile(
            string agyPath,
            LocalAccountProfile profile,
            bool enableCreditsQuery,
            bool disableCreditsQuery,
            bool experimentalMultiProfileEnabled,
            CancellationToken cancelToken)
        {
            if (cancelToken.IsCancellationRequested)
            {
                return new AgyQueryOutcome { Success = false, ConnectionStatus = "error", ErrorCode = "CANCELED", ErrorMessage = "Đã hủy đồng bộ." };
            }

            return WithProfileExecutionLock(profile.ProfileId, () =>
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

                bool redactEmails = !profile.ShareEmailToCloud;

                if (profile.UseOsKeyring)
                {
                    var usageRes = RunProcess(agyPath, "usage --json", null, null, false, 20000);
                    if (usageRes.ExitCode != 0)
                    {
                        return ClassifyCliFailure(usageRes.Stderr, usageRes.Stdout, redactEmails);
                    }
                    string creditsOut = null;
                    if (enableCreditsQuery && !disableCreditsQuery)
                    {
                        var creditsRes = RunProcess(agyPath, "-p /credits --output-format json --print-timeout 10s", null, null, false, 15000);
                        if (creditsRes.ExitCode == 0) creditsOut = creditsRes.Stdout;
                    }
                    return ParseUsageAndCredits(usageRes.Stdout, creditsOut, nowIso, redactEmails);
                }

                if (!experimentalMultiProfileEnabled)
                {
                    return new AgyQueryOutcome
                    {
                        Success = false,
                        ConnectionStatus = "offline",
                        ErrorCode = "EXPERIMENTAL_MODE_DISABLED",
                        ErrorMessage = "Chế độ đa hồ sơ dùng file token đang tắt theo mặc định an toàn. Dùng OS Keyring chính thức hoặc nhập snapshot thủ công trên web."
                    };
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

                string tempHome = Path.Combine(SecurityHelper.RuntimeRootDir, "ac-run-" + Guid.NewGuid().ToString("N"));
                string runtimeTokenPath = null;
                byte[] tokenPlain = null;
                try
                {
                    SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.RuntimeRootDir, false);
                    SecurityHelper.EnsureSecureDirectoryStrict(tempHome, true);
                    File.WriteAllText(Path.Combine(tempHome, ".pid"), Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8);

                    string cliDir = Path.Combine(tempHome, ".gemini", "antigravity-cli");
                    SecurityHelper.EnsureSecureDirectoryStrict(cliDir, true);
                    string cliLogPath = Path.Combine(cliDir, "cli.log");

                    tokenPlain = SecurityHelper.UnprotectBytes(File.ReadAllBytes(tokenDpapiPath));
                    string beforeHash = SecurityHelper.ComputeSha256Hex(Convert.ToBase64String(tokenPlain));

                    var preIdentity = ExtractIdentityFromTokenAndLog(tokenPlain, null);
                    string matchReason;
                    var preMatch = CheckIdentityMatch(profile, preIdentity, out matchReason);
                    if (preMatch == IdentityMatchResult.Mismatch)
                    {
                        return new AgyQueryOutcome
                        {
                            Success = false,
                            ConnectionStatus = "needs_reauth",
                            ErrorCode = "IDENTITY_MISMATCH",
                            ErrorMessage = matchReason,
                            ObservedIdentity = preIdentity
                        };
                    }
                    if (preMatch == IdentityMatchResult.Unknown &&
                        profile.IdentityVerificationState != "user_confirmed")
                    {
                        return new AgyQueryOutcome
                        {
                            Success = false,
                            ConnectionStatus = "needs_reauth",
                            ErrorCode = "IDENTITY_UNKNOWN",
                            ErrorMessage = matchReason,
                            ObservedIdentity = preIdentity
                        };
                    }

                    runtimeTokenPath = Path.Combine(cliDir, "antigravity-oauth-token");
                    using (var fs = new FileStream(runtimeTokenPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                    {
                        fs.Write(tokenPlain, 0, tokenPlain.Length);
                        fs.Flush(true);
                    }
                    Array.Clear(tokenPlain, 0, tokenPlain.Length);
                    tokenPlain = null;

                    string quotedLog = "--log-file \"" + cliLogPath + "\"";
                    var usageRes = RunProcess(agyPath, "usage --json " + quotedLog, tempHome, cliLogPath, true, 20000);
                    string creditsOut = null;
                    if (usageRes.ExitCode == 0 && enableCreditsQuery && !disableCreditsQuery)
                    {
                        var creditsRes = RunProcess(agyPath, "-p /credits --output-format json --print-timeout 10s " + quotedLog, tempHome, cliLogPath, true, 15000);
                        if (creditsRes.ExitCode == 0) creditsOut = creditsRes.Stdout;
                    }

                    byte[] updatedBytes = null;
                    AccountIdentityInfo observed = preIdentity;
                    try
                    {
                        if (File.Exists(runtimeTokenPath))
                        {
                            updatedBytes = File.ReadAllBytes(runtimeTokenPath);
                            try { File.Delete(runtimeTokenPath); } catch { }
                            observed = ExtractIdentityFromTokenAndLog(updatedBytes, cliLogPath);

                            var postMatch = CheckIdentityMatch(profile, observed, out matchReason);
                            if (postMatch == IdentityMatchResult.Mismatch)
                            {
                                return new AgyQueryOutcome
                                {
                                    Success = false,
                                    ConnectionStatus = "needs_reauth",
                                    ErrorCode = "IDENTITY_MISMATCH",
                                    ErrorMessage = matchReason,
                                    ObservedIdentity = observed
                                };
                            }
                            if (postMatch == IdentityMatchResult.Unknown &&
                                profile.IdentityVerificationState != "user_confirmed")
                            {
                                return new AgyQueryOutcome
                                {
                                    Success = false,
                                    ConnectionStatus = "needs_reauth",
                                    ErrorCode = "IDENTITY_UNKNOWN",
                                    ErrorMessage = matchReason,
                                    ObservedIdentity = observed
                                };
                            }

                            string afterHash = updatedBytes.Length > 0 ? SecurityHelper.ComputeSha256Hex(Convert.ToBase64String(updatedBytes)) : string.Empty;
                            if (updatedBytes.Length > 0 && afterHash != beforeHash)
                            {
                                SecurityHelper.AtomicWriteProtectedBytes(tokenDpapiPath, updatedBytes);
                                updatedBytes = null;
                            }
                        }
                        else
                        {
                            observed = ExtractIdentityFromTokenAndLog(null, cliLogPath);
                        }
                    }
                    finally
                    {
                        if (updatedBytes != null) Array.Clear(updatedBytes, 0, updatedBytes.Length);
                    }

                    if (usageRes.ExitCode != 0)
                    {
                        var fail = ClassifyCliFailure(usageRes.Stderr, usageRes.Stdout, redactEmails);
                        fail.ObservedIdentity = observed;
                        return fail;
                    }

                    var parsed = ParseUsageAndCredits(usageRes.Stdout, creditsOut, nowIso, redactEmails);
                    parsed.ObservedIdentity = observed;
                    return parsed;
                }
                catch (Exception ex)
                {
                    bool aclErr = ex.Message != null && ex.Message.Contains("ACL_ENFORCEMENT_FAILED");
                    return new AgyQueryOutcome
                    {
                        Success = false,
                        ConnectionStatus = "error",
                        ErrorCode = aclErr ? "ACL_ENFORCEMENT_FAILED" : "PROFILE_QUERY_FAILED",
                        ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true)
                    };
                }
                finally
                {
                    if (tokenPlain != null) Array.Clear(tokenPlain, 0, tokenPlain.Length);
                    if (!string.IsNullOrEmpty(runtimeTokenPath) && File.Exists(runtimeTokenPath))
                    {
                        try { File.Delete(runtimeTokenPath); } catch { }
                    }
                    SecurityHelper.BestEffortDeleteDirectory(tempHome);
                }
            });
        }

        public static StagingAuthResult LaunchInteractiveAuthStaging(string agyPath, bool useOsKeyring, int timeoutMinutes = 5)
        {
            var result = new StagingAuthResult();
            if (string.IsNullOrEmpty(agyPath) || !File.Exists(agyPath))
            {
                result.ErrorMessage = "Không tìm thấy agy.exe trên máy.";
                return result;
            }

            if (useOsKeyring)
            {
                try
                {
                    var p = new ProcessStartInfo { FileName = agyPath, UseShellExecute = true };
                    using (var proc = Process.Start(p))
                    {
                        if (proc != null) proc.WaitForExit();
                    }
                    result.Success = true;
                    return result;
                }
                catch (Exception ex)
                {
                    result.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true);
                    return result;
                }
            }

            string tempHome = Path.Combine(SecurityHelper.RuntimeRootDir, "ac-auth-" + Guid.NewGuid().ToString("N"));
            try
            {
                SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.RuntimeRootDir, false);
                SecurityHelper.EnsureSecureDirectoryStrict(tempHome, true);
                File.WriteAllText(Path.Combine(tempHome, ".pid"), Process.GetCurrentProcess().Id.ToString(), Encoding.UTF8);

                string cliDir = Path.Combine(tempHome, ".gemini", "antigravity-cli");
                SecurityHelper.EnsureSecureDirectoryStrict(cliDir, true);
                string tokenPath = Path.Combine(cliDir, "antigravity-oauth-token");
                string cliLogPath = Path.Combine(cliDir, "cli.log");

                var psi = new ProcessStartInfo
                {
                    FileName = agyPath,
                    Arguments = "--log-file \"" + cliLogPath + "\"",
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

                bool sawToken = false;
                using (var proc = Process.Start(psi))
                {
                    if (proc == null)
                    {
                        result.ErrorMessage = "Không khởi động được tiến trình agy.exe.";
                        return result;
                    }

                    var deadline = DateTime.UtcNow.AddMinutes(Math.Max(1, timeoutMinutes));
                    while (!proc.HasExited && DateTime.UtcNow < deadline)
                    {
                        if (File.Exists(tokenPath) && new FileInfo(tokenPath).Length > 40)
                        {
                            sawToken = true;
                            Thread.Sleep(1500);
                            KillProcessTreeSafe(proc);
                            break;
                        }
                        Thread.Sleep(400);
                    }

                    if (!sawToken && !proc.HasExited)
                    {
                        result.TimedOut = true;
                        KillProcessTreeSafe(proc);
                    }
                    else if (!sawToken && proc.HasExited && (!File.Exists(tokenPath) || new FileInfo(tokenPath).Length == 0))
                    {
                        result.Canceled = true;
                    }
                }

                if (!File.Exists(tokenPath) || new FileInfo(tokenPath).Length == 0)
                {
                    result.ErrorMessage = result.TimedOut
                        ? "Quá thời gian chờ đăng nhập Google Antigravity CLI."
                        : "Đăng nhập Google đã bị hủy hoặc chưa hoàn tất.";
                    return result;
                }

                byte[] plain = File.ReadAllBytes(tokenPath);
                try
                {
                    result.Identity = ExtractIdentityFromTokenAndLog(plain, cliLogPath);
                    result.ProtectedTokenBytes = SecurityHelper.ProtectBytes(plain);
                    result.Success = true;
                    return result;
                }
                finally
                {
                    Array.Clear(plain, 0, plain.Length);
                }
            }
            catch (Exception ex)
            {
                result.ErrorMessage = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return result;
            }
            finally
            {
                SecurityHelper.BestEffortDeleteDirectory(tempHome);
            }
        }

        public static void CommitStagedToken(string profileId, byte[] protectedTokenBytes)
        {
            WithProfileExecutionLock(profileId, () =>
            {
                string dpapiDest = GetProfileTokenPath(profileId);
                SecurityHelper.AtomicWritePreEncryptedBytes(dpapiDest, protectedTokenBytes);
                return true;
            });
        }

        public static string GetProfileTokenPath(string profileId)
        {
            return Path.Combine(SecurityHelper.ProfilesDir, profileId, "token.dpapi");
        }

        public static void DeleteProfileData(string profileId)
        {
            WithProfileExecutionLock(profileId, () =>
            {
                string dir = Path.Combine(SecurityHelper.ProfilesDir, profileId);
                SecurityHelper.BestEffortDeleteDirectory(dir);
                return true;
            });
        }

        private static string ExtractEmailFromLog(string logPath)
        {
            try
            {
                if (string.IsNullOrEmpty(logPath) || !File.Exists(logPath)) return string.Empty;
                string txt = File.ReadAllText(logPath, Encoding.UTF8);
                var m = Regex.Match(txt, @"email=([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})");
                return m.Success ? m.Groups[1].Value.ToLowerInvariant() : string.Empty;
            }
            catch
            {
                return string.Empty;
            }
        }

        private static AgyQueryOutcome ClassifyCliFailure(string stderr, string stdout, bool redactEmails)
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
            else if (combined.Contains("timed out") || combined.Contains("timeout") || combined.Contains("dial tcp") || combined.Contains("network"))
            {
                code = "NETWORK_ERROR";
            }
            string safeDetail = SecurityHelper.RedactSensitiveText((stderr ?? string.Empty).Trim(), redactEmails);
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
            if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return string.Empty;
            return Convert.ToString(dict[key]) ?? string.Empty;
        }

        private static void KillProcessTreeSafe(Process proc)
        {
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    int pid = proc.Id;
                    try { proc.Kill(); } catch { }
                    if (!proc.WaitForExit(1500))
                    {
                        try
                        {
                            var tk = Process.Start(new ProcessStartInfo
                            {
                                FileName = "taskkill.exe",
                                Arguments = "/PID " + pid + " /T /F",
                                UseShellExecute = false,
                                CreateNoWindow = true
                            });
                            if (tk != null) tk.WaitForExit(2000);
                        }
                        catch { }
                        try { proc.WaitForExit(2000); } catch { }
                    }
                }
            }
            catch { }
        }

        private sealed class ProcResult
        {
            public int ExitCode;
            public string Stdout;
            public string Stderr;
        }

        private static ProcResult RunProcess(string exePath, string args, string isolatedHome, string logFilePath, bool forceFileStorage, int timeoutMs)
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
                    KillProcessTreeSafe(proc);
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
