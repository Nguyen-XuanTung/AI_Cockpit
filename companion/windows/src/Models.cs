using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    public class CompanionConfig
    {
        public string ApiBaseUrl { get; set; }
        public string DeviceId { get; set; }
        public string ProtectedDeviceToken { get; set; }
        public int PollIntervalSeconds { get; set; }
        public bool Paused { get; set; }
        public string AgyPathOverride { get; set; }
        public string LastSyncAtUtc { get; set; }
        public string LastSyncError { get; set; }
        public List<LocalAccountProfile> Accounts { get; set; }

        public CompanionConfig()
        {
            ApiBaseUrl = "https://ai-cockpit.hanpath.workers.dev";
            DeviceId = string.Empty;
            ProtectedDeviceToken = string.Empty;
            PollIntervalSeconds = 900;
            Paused = false;
            AgyPathOverride = string.Empty;
            LastSyncAtUtc = string.Empty;
            LastSyncError = string.Empty;
            Accounts = new List<LocalAccountProfile>();
        }
    }

    public class LocalAccountProfile
    {
        public string ProfileId { get; set; }
        public string ExternalIdentityKey { get; set; }
        public string DisplayName { get; set; }
        public string PlanTier { get; set; }
        public bool UseOsKeyring { get; set; }
        public bool ShareEmailToCloud { get; set; }
        public string EmailHint { get; set; }
        public string LastStatus { get; set; }
        public string LastSyncAtUtc { get; set; }
        public string LastError { get; set; }
        public string LastSummaryText { get; set; }

        public LocalAccountProfile()
        {
            ProfileId = string.Empty;
            ExternalIdentityKey = string.Empty;
            DisplayName = string.Empty;
            PlanTier = "unknown";
            UseOsKeyring = false;
            ShareEmailToCloud = false;
            EmailHint = string.Empty;
            LastStatus = "pending";
            LastSyncAtUtc = string.Empty;
            LastError = string.Empty;
            LastSummaryText = string.Empty;
        }
    }

    public class SyncQuotaItemDto
    {
        public string providerId { get; set; }
        public string quotaCategory { get; set; }
        public string groupKey { get; set; }
        public string groupName { get; set; }
        public string bucketId { get; set; }
        public string bucketName { get; set; }
        public string windowType { get; set; }
        public List<string> modelNames { get; set; }
        public double? remainingPercent { get; set; }
        public double? remainingAmount { get; set; }
        public double? totalAmount { get; set; }
        public string unit { get; set; }
        public string resetAtUtc { get; set; }
        public string availabilityStatus { get; set; }
        public string dataSource { get; set; }
        public string fetchedAt { get; set; }
        public string rawDescription { get; set; }

        public SyncQuotaItemDto()
        {
            modelNames = new List<string>();
        }
    }

    public class SyncAccountReportDto
    {
        public string externalIdentityKey { get; set; }
        public string displayName { get; set; }
        public string email { get; set; }
        public bool shareEmailToCloud { get; set; }
        public string inferredPlanTier { get; set; }
        public string connectionStatus { get; set; }
        public string errorCode { get; set; }
        public string errorMessage { get; set; }
        public List<SyncQuotaItemDto> quotas { get; set; }

        public SyncAccountReportDto()
        {
            quotas = new List<SyncQuotaItemDto>();
        }
    }

    internal static class ConfigStore
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };

        public static string ConfigFilePath
        {
            get { return Path.Combine(SecurityHelper.AppDataDir, "config.json"); }
        }

        public static CompanionConfig Load()
        {
            try
            {
                if (!File.Exists(ConfigFilePath))
                {
                    var fresh = new CompanionConfig();
                    fresh.Accounts.Add(new LocalAccountProfile
                    {
                        ProfileId = "os-keyring-default",
                        ExternalIdentityKey = "agy:os-keyring-default",
                        DisplayName = "Tài khoản Antigravity mặc định",
                        PlanTier = "unknown",
                        UseOsKeyring = true,
                        ShareEmailToCloud = false,
                        LastStatus = "pending"
                    });
                    Save(fresh);
                    return fresh;
                }
                string raw = File.ReadAllText(ConfigFilePath, Encoding.UTF8);
                var cfg = Json.Deserialize<CompanionConfig>(raw);
                if (cfg == null) cfg = new CompanionConfig();
                if (cfg.Accounts == null) cfg.Accounts = new List<LocalAccountProfile>();
                return cfg;
            }
            catch (Exception ex)
            {
                SecurityHelper.Log("WARN", "Load config failed, creating fallback: " + ex.Message);
                return new CompanionConfig();
            }
        }

        public static void Save(CompanionConfig config)
        {
            SecurityHelper.EnsureSecureDirectory(SecurityHelper.AppDataDir);
            string raw = Json.Serialize(config);
            string tmp = ConfigFilePath + ".tmp";
            File.WriteAllText(tmp, raw, Encoding.UTF8);
            if (File.Exists(ConfigFilePath))
            {
                File.Replace(tmp, ConfigFilePath, null);
            }
            else
            {
                File.Move(tmp, ConfigFilePath);
            }
        }
    }
}
