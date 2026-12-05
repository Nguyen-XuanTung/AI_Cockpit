using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    internal static class SyncClient
    {
        public const string AgentVersion = "1.0.0";
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

        static SyncClient()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11;
        }

        public static int ComputeBackoffSeconds(int attempt, int baseSec = 10, int maxSec = 300)
        {
            int clamped = Math.Max(0, Math.Min(10, attempt));
            double val = Math.Min(maxSec, baseSec * Math.Pow(2, clamped));
            return (int)Math.Round(val);
        }

        public static bool PairDevice(string apiBaseUrl, string pairCode, string agyVersion, out string deviceId, out string rawToken, out int pollSeconds, out string errorMsg)
        {
            deviceId = string.Empty;
            rawToken = string.Empty;
            pollSeconds = 900;
            errorMsg = string.Empty;

            try
            {
                string url = apiBaseUrl.Trim().TrimEnd('/') + "/api/v1/devices/pair";
                var payload = new Dictionary<string, object>
                {
                    { "pairCode", pairCode.Trim() },
                    { "deviceName", Environment.MachineName },
                    { "platform", "windows" },
                    { "agentVersion", AgentVersion },
                    { "agyCliVersion", string.IsNullOrEmpty(agyVersion) ? null : agyVersion }
                };

                var content = new StringContent(Json.Serialize(payload), Encoding.UTF8, "application/json");
                var resp = Http.PostAsync(url, content).Result;
                string body = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode)
                {
                    errorMsg = ExtractErrorMessage(body, (int)resp.StatusCode);
                    return false;
                }

                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                deviceId = Convert.ToString(dict["deviceId"]);
                rawToken = Convert.ToString(dict["deviceToken"]);
                if (dict.ContainsKey("pollIntervalSeconds"))
                {
                    pollSeconds = Convert.ToInt32(dict["pollIntervalSeconds"]);
                }
                return !string.IsNullOrEmpty(deviceId) && !string.IsNullOrEmpty(rawToken);
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message);
                return false;
            }
        }

        public static bool IngestBatch(CompanionConfig config, string agyVersion, List<SyncAccountReportDto> accounts, out int updatedPollSeconds, out string errorMsg)
        {
            updatedPollSeconds = config.PollIntervalSeconds;
            errorMsg = string.Empty;
            if (string.IsNullOrEmpty(config.DeviceId) || string.IsNullOrEmpty(config.ProtectedDeviceToken))
            {
                errorMsg = "Thiết bị chưa được ghép nối với dashboard.";
                return false;
            }

            try
            {
                string token = SecurityHelper.UnprotectString(config.ProtectedDeviceToken);
                string url = config.ApiBaseUrl.Trim().TrimEnd('/') + "/api/v1/sync/ingest";
                var payload = new Dictionary<string, object>
                {
                    { "agentVersion", AgentVersion },
                    { "agyCliVersion", string.IsNullOrEmpty(agyVersion) ? null : agyVersion },
                    { "syncedAt", DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ") },
                    { "accounts", accounts }
                };

                var req = new HttpRequestMessage(HttpMethod.Post, url);
                req.Headers.Add("Authorization", "Bearer " + token);
                req.Headers.Add("X-Device-Id", config.DeviceId);
                req.Headers.Add("X-Sync-Timestamp", DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString());
                req.Headers.Add("X-Sync-Nonce", Guid.NewGuid().ToString("N"));
                req.Content = new StringContent(Json.Serialize(payload), Encoding.UTF8, "application/json");

                var resp = Http.SendAsync(req).Result;
                string body = resp.Content.ReadAsStringAsync().Result;
                if (!resp.IsSuccessStatusCode)
                {
                    errorMsg = ExtractErrorMessage(body, (int)resp.StatusCode);
                    return false;
                }

                var dict = Json.DeserializeObject(body) as Dictionary<string, object>;
                if (dict != null && dict.ContainsKey("pollIntervalSeconds"))
                {
                    updatedPollSeconds = Convert.ToInt32(dict["pollIntervalSeconds"]);
                }
                return true;
            }
            catch (Exception ex)
            {
                errorMsg = SecurityHelper.RedactSensitiveText(ex.Message);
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
                string token = SecurityHelper.UnprotectString(config.ProtectedDeviceToken);
                string url = config.ApiBaseUrl.Trim().TrimEnd('/') + "/api/v1/devices/self/revoke";
                var req = new HttpRequestMessage(HttpMethod.Post, url);
                req.Headers.Add("Authorization", "Bearer " + token);
                req.Headers.Add("X-Device-Id", config.DeviceId);
                req.Headers.Add("X-Sync-Timestamp", DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString());
                req.Headers.Add("X-Sync-Nonce", Guid.NewGuid().ToString("N"));
                req.Content = new StringContent("{}", Encoding.UTF8, "application/json");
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
                        return SecurityHelper.RedactSensitiveText(Convert.ToString(err["message"]));
                    }
                }
            }
            catch { }
            return "HTTP " + statusCode;
        }
    }
}
