using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    internal static class SyncClient
    {
        public const string AgentVersion = "1.1.0";
        public const string ProductionApiHost = "ai-cockpit.hanpath.workers.dev";
        public const string ProductionApiUrl = "https://ai-cockpit.hanpath.workers.dev";

        private static readonly HttpClient Http;
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
        private static readonly Regex PairCodeRegex = new Regex(@"^WIN[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{10}$", RegexOptions.Compiled);

        static SyncClient()
        {
            // Enforce TLS 1.2+ only (include TLS 1.3 value 12288 if OS supports it; never allow TLS 1.0/1.1)
            try
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;
            }
            catch
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            }
            var handler = new HttpClientHandler
            {
                AllowAutoRedirect = false
            };
            Http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(20) };
        }

        public static int ComputeBackoffSeconds(int attempt, int baseSec = 10, int maxSec = 300)
        {
            int clamped = Math.Max(0, Math.Min(10, attempt));
            double val = Math.Min(maxSec, baseSec * Math.Pow(2, clamped));
            return (int)Math.Round(val);
        }

        public static bool ValidateApiBaseUrl(
            string rawUrl,
            bool allowLocalhostHttp,
            out Uri normalizedUri,
            out bool isCustomHost,
            out string errorMsg)
        {
            normalizedUri = null;
            isCustomHost = false;
            errorMsg = string.Empty;

            if (string.IsNullOrWhiteSpace(rawUrl))
            {
                errorMsg = "URL máy chủ không được để trống.";
                return false;
            }

            Uri uri;
            if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out uri))
            {
                errorMsg = "URL máy chủ không đúng định dạng.";
                return false;
            }

            if (!string.IsNullOrEmpty(uri.UserInfo))
            {
                errorMsg = "Không cho phép thông tin đăng nhập (userinfo) trong URL.";
                return false;
            }

            if (!string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment))
            {
                errorMsg = "URL máy chủ không được chứa query string hoặc fragment.";
                return false;
            }

            if (uri.AbsolutePath != "/" && !string.IsNullOrEmpty(uri.AbsolutePath.TrimEnd('/')))
            {
                errorMsg = "URL máy chủ phải là domain gốc (ví dụ: https://ai-cockpit.hanpath.workers.dev).";
                return false;
            }

            string host = (uri.Host ?? string.Empty).ToLowerInvariant();
            bool isLoopback = host == "localhost" || host == "127.0.0.1";

            if (string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase))
            {
                // Valid TLS origin
            }
            else if (string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase))
            {
                if (!allowLocalhostHttp || !isLoopback)
                {
                    errorMsg = "Bắt buộc sử dụng HTTPS cho kết nối tới máy chủ (HTTP chỉ dành cho localhost khi bật --allow-local-http).";
                    return false;
                }
            }
            else
            {
                errorMsg = "Scheme URL phải là HTTPS.";
                return false;
            }

            normalizedUri = new Uri(uri.GetLeftPart(UriPartial.Authority));
            isCustomHost = !string.Equals(host, ProductionApiHost, StringComparison.OrdinalIgnoreCase);
            return true;
        }

        public static string NormalizePairCode(string rawCode)
        {
            if (string.IsNullOrWhiteSpace(rawCode)) return string.Empty;
            return Regex.Replace(rawCode.ToUpperInvariant(), @"[^A-Z0-9]", string.Empty);
        }

        public static bool IsValidPairCode(string rawCode)
        {
            return PairCodeRegex.IsMatch(NormalizePairCode(rawCode));
        }

        public static string BuildCanonicalMessage(string method, string path, string timestampSec, string nonce, string rawBody)
        {
            string bodyHashHex = SecurityHelper.ComputeSha256Hex(rawBody ?? string.Empty);
            return "v1\n" + method.ToUpperInvariant() + "\n" + path + "\n" + timestampSec + "\n" + nonce + "\n" + bodyHashHex;
        }

        private static HttpRequestMessage BuildSignedDeviceRequest(CompanionConfig config, string method, string path, string rawBody)
        {
            Uri baseUri;
            bool isCustom;
            string urlErr;
            if (!ValidateApiBaseUrl(config.ApiBaseUrl, config.AllowLocalhostHttp, out baseUri, out isCustom, out urlErr))
            {
                throw new InvalidOperationException(urlErr);
            }

            string token = SecurityHelper.UnprotectString(config.ProtectedDeviceToken);
            string url = baseUri.AbsoluteUri.TrimEnd('/') + path;
            string tsSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString();
            string nonce = Guid.NewGuid().ToString("N");

            var req = new HttpRequestMessage(new HttpMethod(method), url);
            req.Headers.Add("Authorization", "Bearer " + token);
            req.Headers.Add("X-Device-Id", config.DeviceId);
            req.Headers.Add("X-Sync-Timestamp", tsSec);
            req.Headers.Add("X-Sync-Nonce", nonce);

            if (!string.IsNullOrEmpty(config.ProtectedSigningKey))
            {
                string canonical = BuildCanonicalMessage(method, path, tsSec, nonce, rawBody);
                string sig = SecurityHelper.SignP256Canonical(config.ProtectedSigningKey, canonical);
                req.Headers.Add("X-Sync-Signature", sig);
            }

            req.Content = new StringContent(rawBody ?? string.Empty, Encoding.UTF8, "application/json");
            return req;
        }

        public static bool PairDevice(
            string apiBaseUrl,
            bool allowLocalhostHttp,
            string pairCode,
            string agyVersion,
            out string normalizedBaseUrl,
            out string deviceId,
            out string rawToken,
            out string protectedSigningKey,
            out Dictionary<string, string> publicKeyJwk,
            out int pollSeconds,
            out string errorMsg)
        {
            normalizedBaseUrl = string.Empty;
            deviceId = string.Empty;
            rawToken = string.Empty;
            protectedSigningKey = string.Empty;
            publicKeyJwk = null;
            pollSeconds = 900;
            errorMsg = string.Empty;

            Uri baseUri;
            bool isCustom;
            if (!ValidateApiBaseUrl(apiBaseUrl, allowLocalhostHttp, out baseUri, out isCustom, out errorMsg))
            {
                return false;
            }
            normalizedBaseUrl = baseUri.AbsoluteUri.TrimEnd('/');

            string normalizedCode = NormalizePairCode(pairCode);
            if (!PairCodeRegex.IsMatch(normalizedCode))
            {
                errorMsg = "Mã ghép nối không đúng định dạng WIN-XXXXX-XXXXX.";
                return false;
            }

            try
            {
                SecurityHelper.GenerateP256KeyPair(out protectedSigningKey, out publicKeyJwk);
                string formattedCode = "WIN-" + normalizedCode.Substring(3, 5) + "-" + normalizedCode.Substring(8, 5);
                string url = normalizedBaseUrl + "/api/v1/devices/pair";

                var payload = new Dictionary<string, object>
                {
                    { "pairCode", formattedCode },
                    { "deviceName", Environment.MachineName },
                    { "platform", "windows" },
                    { "agentVersion", AgentVersion },
                    { "agyCliVersion", string.IsNullOrEmpty(agyVersion) ? null : agyVersion },
                    { "publicKeyJwk", publicKeyJwk }
                };

                var content = new StringContent(Json.Serialize(payload), Encoding.UTF8, "application/json");
                var resp = Http.PostAsync(url, content).Result;
                if ((int)resp.StatusCode >= 300 && (int)resp.StatusCode < 400)
                {
                    errorMsg = "Máy chủ trả về chuyển hướng (redirect) không hợp lệ.";
                    return false;
                }
                string body = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode)
                {
                    errorMsg = ExtractErrorMessage(body, (int)resp.StatusCode);
                    return false;
                }

                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                deviceId = dict != null && dict.ContainsKey("deviceId") ? Convert.ToString(dict["deviceId"]) : string.Empty;
                rawToken = dict != null && dict.ContainsKey("deviceToken") ? Convert.ToString(dict["deviceToken"]) : string.Empty;
                if (dict != null && dict.ContainsKey("pollIntervalSeconds"))
                {
                    pollSeconds = Convert.ToInt32(dict["pollIntervalSeconds"]);
                }
                return !string.IsNullOrEmpty(deviceId) && !string.IsNullOrEmpty(rawToken);
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return false;
            }
        }

        public static bool IngestBatch(
            CompanionConfig config,
            string agyVersion,
            List<SyncAccountReportDto> accounts,
            out SyncIngestResponseDto responseDto,
            out string errorMsg)
        {
            responseDto = new SyncIngestResponseDto { PollIntervalSeconds = config.PollIntervalSeconds };
            errorMsg = string.Empty;
            if (string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken))
            {
                errorMsg = "Thiết bị chưa được ghép nối với dashboard.";
                return false;
            }

            try
            {
                var payload = new Dictionary<string, object>
                {
                    { "agentVersion", AgentVersion },
                    { "agyCliVersion", string.IsNullOrEmpty(agyVersion) ? null : agyVersion },
                    { "syncedAt", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ") },
                    { "accounts", accounts }
                };

                string rawBody = Json.Serialize(payload);
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/sync/ingest", rawBody);
                var resp = Http.SendAsync(req).Result;
                if ((int)resp.StatusCode >= 300 && (int)resp.StatusCode < 400)
                {
                    errorMsg = "Chặn chuyển hướng HTTP/TLS không hợp lệ.";
                    return false;
                }
                string body = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode)
                {
                    errorMsg = ExtractErrorMessage(body, (int)resp.StatusCode);
                    return false;
                }

                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                if (dict != null)
                {
                    if (dict.ContainsKey("paused") && dict["paused"] != null)
                    {
                        responseDto.Paused = Convert.ToBoolean(dict["paused"]);
                    }
                    if (dict.ContainsKey("pollIntervalSeconds") && dict["pollIntervalSeconds"] != null)
                    {
                        responseDto.PollIntervalSeconds = Convert.ToInt32(dict["pollIntervalSeconds"]);
                    }
                    if (dict.ContainsKey("deletedIdentityKeys") && dict["deletedIdentityKeys"] is object[])
                    {
                        foreach (var item in (object[])dict["deletedIdentityKeys"])
                        {
                            string k = Convert.ToString(item);
                            if (!string.IsNullOrEmpty(k)) responseDto.DeletedIdentityKeys.Add(k);
                        }
                    }
                    if (dict.ContainsKey("accountMetadata") && dict["accountMetadata"] is object[])
                    {
                        foreach (var item in (object[])dict["accountMetadata"])
                        {
                            var m = item as Dictionary<string, object>;
                            if (m == null) continue;
                            responseDto.AccountMetadata.Add(new CloudAccountMetadataDto
                            {
                                accountId = m.ContainsKey("accountId") ? Convert.ToString(m["accountId"]) : string.Empty,
                                externalIdentityKey = m.ContainsKey("externalIdentityKey") ? Convert.ToString(m["externalIdentityKey"]) : string.Empty,
                                displayName = m.ContainsKey("displayName") ? Convert.ToString(m["displayName"]) : string.Empty,
                                shareEmailToCloud = m.ContainsKey("shareEmailToCloud") && m["shareEmailToCloud"] != null && Convert.ToBoolean(m["shareEmailToCloud"]),
                                planTier = m.ContainsKey("planTier") ? Convert.ToString(m["planTier"]) : "unknown",
                                planSource = m.ContainsKey("planSource") ? Convert.ToString(m["planSource"]) : "unknown"
                            });
                        }
                    }
                }
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return false;
            }
        }

        public static bool PollPendingCommand(CompanionConfig config, out PendingCompanionCommandDto command)
        {
            command = null;
            if (config == null || string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken))
            {
                return false;
            }
            try
            {
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/sync/poll-commands", "{}");
                var resp = Http.SendAsync(req).Result;
                if (!resp.IsSuccessStatusCode) return false;
                string body = resp.Content.ReadAsStringAsync().Result;
                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                if (dict == null || !dict.ContainsKey("command") || dict["command"] == null) return true;
                var cmdObj = dict["command"] as Dictionary<string, object>;
                if (cmdObj == null) return true;

                command = new PendingCompanionCommandDto
                {
                    id = cmdObj.ContainsKey("id") ? Convert.ToString(cmdObj["id"]) : string.Empty,
                    commandType = cmdObj.ContainsKey("commandType") ? Convert.ToString(cmdObj["commandType"]) : string.Empty,
                    targetAccountId = cmdObj.ContainsKey("targetAccountId") ? Convert.ToString(cmdObj["targetAccountId"]) : string.Empty,
                    targetIdentityKey = cmdObj.ContainsKey("targetIdentityKey") ? Convert.ToString(cmdObj["targetIdentityKey"]) : string.Empty,
                    targetEmail = cmdObj.ContainsKey("targetEmail") ? Convert.ToString(cmdObj["targetEmail"]) : string.Empty
                };
                return true;
            }
            catch
            {
                return false;
            }
        }

        public static bool UpdateCommandStatus(
            CompanionConfig config,
            string commandId,
            string status,
            string statusMessage,
            string resultEmail,
            string resultPlanTier,
            string resultIdentityKey,
            string errorCode)
        {
            if (config == null || string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken) || string.IsNullOrEmpty(commandId))
            {
                return false;
            }
            try
            {
                var payload = new Dictionary<string, object>
                {
                    { "commandId", commandId },
                    { "status", status },
                    { "statusMessage", statusMessage ?? string.Empty },
                    { "resultEmail", string.IsNullOrEmpty(resultEmail) ? null : resultEmail },
                    { "resultPlanTier", string.IsNullOrEmpty(resultPlanTier) ? null : resultPlanTier },
                    { "resultIdentityKey", string.IsNullOrEmpty(resultIdentityKey) ? null : resultIdentityKey },
                    { "errorCode", string.IsNullOrEmpty(errorCode) ? null : errorCode }
                };
                string rawBody = Json.Serialize(payload);
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/sync/command-status", rawBody);
                var resp = Http.SendAsync(req).Result;
                return resp.IsSuccessStatusCode;
            }
            catch
            {
                return false;
            }
        }

        public static bool DisconnectAccounts(CompanionConfig config, List<string> externalIdentityKeys)
        {
            if (string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken)) return false;
            if (externalIdentityKeys == null || externalIdentityKeys.Count == 0) return true;
            try
            {
                string rawBody = Json.Serialize(new Dictionary<string, object> { { "externalIdentityKeys", externalIdentityKeys } });
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/sync/disconnect", rawBody);
                var resp = Http.SendAsync(req).Result;
                return resp.IsSuccessStatusCode;
            }
            catch
            {
                return false;
            }
        }

        public static bool RotateDeviceToken(CompanionConfig config, out string newProtectedToken, out string newProtectedSigningKey, out Dictionary<string, string> newPublicJwk, out string errorMsg)
        {
            newProtectedToken = string.Empty;
            newProtectedSigningKey = string.Empty;
            newPublicJwk = null;
            errorMsg = string.Empty;

            if (string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken))
            {
                errorMsg = "Thiết bị chưa ghép nối.";
                return false;
            }

            try
            {
                SecurityHelper.GenerateP256KeyPair(out newProtectedSigningKey, out newPublicJwk);
                string rawBody = Json.Serialize(new Dictionary<string, object> { { "publicKeyJwk", newPublicJwk } });
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/devices/self/rotate-token", rawBody);
                var resp = Http.SendAsync(req).Result;
                string body = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode)
                {
                    errorMsg = ExtractErrorMessage(body, (int)resp.StatusCode);
                    return false;
                }
                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                string rawNew = dict != null && dict.ContainsKey("deviceToken") ? Convert.ToString(dict["deviceToken"]) : string.Empty;
                if (string.IsNullOrEmpty(rawNew))
                {
                    errorMsg = "Phản hồi xoay vòng token thiếu dữ liệu.";
                    return false;
                }
                newProtectedToken = SecurityHelper.ProtectString(rawNew);
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message, true);
                return false;
            }
        }

        public static bool SelfRevoke(CompanionConfig config)
        {
            if (string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken))
            {
                return true;
            }
            try
            {
                var req = BuildSignedDeviceRequest(config, "POST", "/api/v1/devices/self/revoke", "{}");
                var resp = Http.SendAsync(req).Result;
                return resp.IsSuccessStatusCode;
            }
            catch
            {
                return false;
            }
        }

        private static string ExtractErrorMessage(string body, int statusCode)
        {
            try
            {
                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                if (dict != null && dict.ContainsKey("error"))
                {
                    var err = dict["error"] as Dictionary<string, object>;
                    if (err != null && err.ContainsKey("message"))
                    {
                        return SecurityHelper.RedactSensitiveText(Convert.ToString(err["message"]), true);
                    }
                }
            }
            catch { }
            return "HTTP " + statusCode;
        }
    }
}
