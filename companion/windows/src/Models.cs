using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace AICockpitCompanion
{
    public class CompanionConfig
    {
        public string ApiBaseUrl { get; set; }
        public string DeviceId { get; set; }
        public string ProtectedDeviceToken { get; set; }
        public string ProtectedSigningKey { get; set; }
        public Dictionary<string, string> PublicKeyJwk { get; set; }
        public string ProtectedIdentitySalt { get; set; }
        public int PollIntervalSeconds { get; set; }
        public bool Paused { get; set; }
        public bool DisableCreditsQuery { get; set; }
        public bool EnableCreditsQuery { get; set; }
        public bool ExperimentalMultiProfileEnabled { get; set; }
        public bool AllowLocalhostHttp { get; set; }
        public string AgyPathOverride { get; set; }
        public string LastSyncAtUtc { get; set; }
        public string LastSyncError { get; set; }
        public List<LocalAccountProfile> Accounts { get; set; }

        public CompanionConfig()
        {
            ApiBaseUrl = "https://ai-cockpit.hanpath.workers.dev";
            DeviceId = string.Empty;
            ProtectedDeviceToken = string.Empty;
            ProtectedSigningKey = string.Empty;
            PublicKeyJwk = null;
            ProtectedIdentitySalt = string.Empty;
            PollIntervalSeconds = 900;
            Paused = false;
            DisableCreditsQuery = false;
            EnableCreditsQuery = true;
            ExperimentalMultiProfileEnabled = false;
            AllowLocalhostHttp = false;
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
        public string LegacyExternalIdentityKey { get; set; }
        public string BoundSubjectId { get; set; }
        public string VerifiedSubjectId { get; set; }
        public string ProtectedBoundEmail { get; set; }
        public string IdentitySource { get; set; }
        public string IdentityVerificationState { get; set; }
        public string DisplayName { get; set; }
        public string PlanTier { get; set; }
        public string PlanSource { get; set; }
        public bool UseOsKeyring { get; set; }
        public bool ShareEmailToCloud { get; set; }
        public bool DeletedOnCloud { get; set; }
        public string EmailHint { get; set; }
        public string LastStatus { get; set; }
        public string LastSyncAtUtc { get; set; }
        public string LastError { get; set; }
        public string LastSummaryText { get; set; }

        public LocalAccountProfile()
        {
            ProfileId = string.Empty;
            ExternalIdentityKey = string.Empty;
            LegacyExternalIdentityKey = string.Empty;
            BoundSubjectId = string.Empty;
            VerifiedSubjectId = string.Empty;
            ProtectedBoundEmail = string.Empty;
            IdentitySource = "none";
            IdentityVerificationState = "none";
            DisplayName = string.Empty;
            PlanTier = "unknown";
            PlanSource = "unknown";
            UseOsKeyring = false;
            ShareEmailToCloud = false;
            DeletedOnCloud = false;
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
        public string previousExternalIdentityKey { get; set; }
        public string displayName { get; set; }
        public string email { get; set; }
        public bool shareEmailToCloud { get; set; }
        public string inferredPlanTier { get; set; }
        public string planSource { get; set; }
        public string connectionStatus { get; set; }
        public string errorCode { get; set; }
        public string errorMessage { get; set; }
        public List<SyncQuotaItemDto> quotas { get; set; }

        public SyncAccountReportDto()
        {
            planSource = "unknown";
            quotas = new List<SyncQuotaItemDto>();
        }
    }

    public class PendingCompanionCommandDto
    {
        public string id { get; set; }
        public string commandType { get; set; }
        public string targetAccountId { get; set; }
        public string targetIdentityKey { get; set; }
        public string targetEmail { get; set; }
    }

    public class CloudAccountMetadataDto
    {
        public string accountId { get; set; }
        public string externalIdentityKey { get; set; }
        public string displayName { get; set; }
        public bool shareEmailToCloud { get; set; }
        public string planTier { get; set; }
        public string planSource { get; set; }
    }

    public class SyncIngestResponseDto
    {
        public bool Paused { get; set; }
        public int PollIntervalSeconds { get; set; }
        public List<string> DeletedIdentityKeys { get; set; }
        public List<CloudAccountMetadataDto> AccountMetadata { get; set; }

        public SyncIngestResponseDto()
        {
            DeletedIdentityKeys = new List<string>();
            AccountMetadata = new List<CloudAccountMetadataDto>();
        }
    }

    internal static class ConfigStore
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
        private static readonly object InProcLock = new object();

        public static string ConfigFilePath
        {
            get { return Path.Combine(SecurityHelper.AppDataDir, "config.json"); }
        }

        public static string GenerateOpaqueExternalKey()
        {
            return "acp:" + Guid.NewGuid().ToString("N");
        }

        public static string ComputeDeterministicIdentityKey(CompanionConfig cfg, string email)
        {
            string normEmail = (email ?? string.Empty).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(normEmail)) return GenerateOpaqueExternalKey();

            string salt = string.Empty;
            if (cfg != null && !string.IsNullOrEmpty(cfg.ProtectedIdentitySalt))
            {
                try { salt = SecurityHelper.UnprotectString(cfg.ProtectedIdentitySalt); } catch { }
            }
            if (string.IsNullOrEmpty(salt) && cfg != null && !string.IsNullOrEmpty(cfg.DeviceId))
            {
                salt = cfg.DeviceId;
            }
            if (string.IsNullOrEmpty(salt))
            {
                salt = Environment.MachineName ?? "ai-cockpit";
            }
            return "acp:g-" + SecurityHelper.ComputeSha256Hex(salt + ":" + normEmail).Substring(0, 24);
        }

        public static string GetDecryptedBoundEmail(LocalAccountProfile profile)
        {
            if (profile == null) return string.Empty;
            if (!string.IsNullOrEmpty(profile.ProtectedBoundEmail))
            {
                try { return SecurityHelper.UnprotectString(profile.ProtectedBoundEmail); } catch { }
            }
            return profile.EmailHint ?? string.Empty;
        }

        public static void SetBoundEmail(LocalAccountProfile profile, string email)
        {
            if (profile == null) return;
            string normalized = (email ?? string.Empty).Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(normalized))
            {
                profile.ProtectedBoundEmail = string.Empty;
                profile.EmailHint = string.Empty;
                return;
            }
            profile.ProtectedBoundEmail = SecurityHelper.ProtectString(normalized);
            profile.EmailHint = profile.ShareEmailToCloud ? normalized : string.Empty;
        }

        private static T WithCrossProcessMutex<T>(Func<T> action)
        {
            lock (InProcLock)
            {
                string lockName = @"Local\AICockpitConfigLock_" + SecurityHelper.ComputeSha256Hex(ConfigFilePath).Substring(0, 12);
                using (var mutex = new Mutex(false, lockName))
                {
                    bool acquired = false;
                    try
                    {
                        try
                        {
                            acquired = mutex.WaitOne(TimeSpan.FromSeconds(10), false);
                        }
                        catch (AbandonedMutexException)
                        {
                            acquired = true;
                        }
                        if (!acquired)
                        {
                            throw new TimeoutException("Không thể khóa cấu hình đồng bộ do tiến trình khác đang ghi.");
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

        public static CompanionConfig Load()
        {
            return WithCrossProcessMutex(() =>
            {
                try
                {
                    if (!File.Exists(ConfigFilePath))
                    {
                        var fresh = new CompanionConfig();
                        byte[] salt = new byte[16];
                        using (var rng = new System.Security.Cryptography.RNGCryptoServiceProvider())
                        {
                            rng.GetBytes(salt);
                        }
                        fresh.ProtectedIdentitySalt = SecurityHelper.ProtectString(Convert.ToBase64String(salt));
                        SaveUnlocked(fresh);
                        return fresh;
                    }

                    string raw = File.ReadAllText(ConfigFilePath, Encoding.UTF8);
                    var cfg = Json.Deserialize<CompanionConfig>(raw);
                    if (cfg == null) cfg = new CompanionConfig();
                    if (cfg.Accounts == null) cfg.Accounts = new List<LocalAccountProfile>();

                    bool migrated = MigrateLegacyConfigInPlace(cfg);
                    if (migrated)
                    {
                        SaveUnlocked(cfg);
                    }
                    return cfg;
                }
                catch (Exception ex)
                {
                    SecurityHelper.Log("WARN", "Load config failed, creating fallback: " + ex.Message);
                    return new CompanionConfig();
                }
            });
        }

        private static bool MigrateLegacyConfigInPlace(CompanionConfig cfg)
        {
            bool changed = false;
            if (string.IsNullOrEmpty(cfg.ProtectedIdentitySalt))
            {
                byte[] salt = new byte[16];
                using (var rng = new System.Security.Cryptography.RNGCryptoServiceProvider())
                {
                    rng.GetBytes(salt);
                }
                cfg.ProtectedIdentitySalt = SecurityHelper.ProtectString(Convert.ToBase64String(salt));
                changed = true;
            }

            foreach (var acc in cfg.Accounts)
            {
                if (!string.IsNullOrEmpty(acc.VerifiedSubjectId) && string.IsNullOrEmpty(acc.BoundSubjectId))
                {
                    acc.BoundSubjectId = acc.VerifiedSubjectId;
                    acc.VerifiedSubjectId = string.Empty;
                    changed = true;
                }
                if (acc.IdentitySource == "id_token_jwt")
                {
                    acc.IdentitySource = "id_token_jwt_unverified";
                    acc.IdentityVerificationState = "unverified";
                    changed = true;
                }
                else if (acc.IdentitySource == "token_json")
                {
                    acc.IdentitySource = "token_json_unverified";
                    acc.IdentityVerificationState = "unverified";
                    changed = true;
                }
                if (string.IsNullOrEmpty(acc.IdentityVerificationState) ||
                    (acc.IdentityVerificationState == "none" && acc.IdentitySource != "none"))
                {
                    acc.IdentityVerificationState = (acc.IdentitySource == "none") ? "none" : "unverified";
                    changed = true;
                }
                if (!string.IsNullOrEmpty(acc.EmailHint) && string.IsNullOrEmpty(acc.ProtectedBoundEmail))
                {
                    acc.ProtectedBoundEmail = SecurityHelper.ProtectString(acc.EmailHint.Trim().ToLowerInvariant());
                    if (!acc.ShareEmailToCloud)
                    {
                        acc.EmailHint = string.Empty;
                    }
                    changed = true;
                }

                // Never retain plaintext email inside ExternalIdentityKey (P0 email privacy migration)
                bool hasLegacyEmailKey =
                    !string.IsNullOrEmpty(acc.ExternalIdentityKey) &&
                    (acc.ExternalIdentityKey.Contains("@") || acc.ExternalIdentityKey.StartsWith("agy-email:", StringComparison.OrdinalIgnoreCase));

                if (hasLegacyEmailKey)
                {
                    if (string.IsNullOrEmpty(acc.LegacyExternalIdentityKey))
                    {
                        acc.LegacyExternalIdentityKey = acc.ExternalIdentityKey;
                    }
                    acc.ExternalIdentityKey = GenerateOpaqueExternalKey();
                    changed = true;
                }
                else if (acc.ExternalIdentityKey == "agy:os-keyring-default")
                {
                    acc.LegacyExternalIdentityKey = "agy:os-keyring-default";
                    acc.ExternalIdentityKey = "acp:os-keyring-default";
                    changed = true;
                }
                else if (string.IsNullOrEmpty(acc.ExternalIdentityKey))
                {
                    acc.ExternalIdentityKey = GenerateOpaqueExternalKey();
                    changed = true;
                }
            }
            return changed;
        }

        public static void Save(CompanionConfig config)
        {
            WithCrossProcessMutex(() =>
            {
                SaveUnlocked(config);
                return true;
            });
        }

        private static void SaveUnlocked(CompanionConfig config)
        {
            SecurityHelper.EnsureSecureDirectoryStrict(SecurityHelper.AppDataDir, false);
            string raw = Json.Serialize(config);
            string tmp = ConfigFilePath + ".tmp." + Guid.NewGuid().ToString("N");
            try
            {
                byte[] utf8 = Encoding.UTF8.GetBytes(raw);
                using (var fs = new FileStream(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                {
                    fs.Write(utf8, 0, utf8.Length);
                    fs.Flush(true);
                }
                if (File.Exists(ConfigFilePath))
                {
                    File.Replace(tmp, ConfigFilePath, null, true);
                }
                else
                {
                    File.Move(tmp, ConfigFilePath);
                }
            }
            finally
            {
                if (File.Exists(tmp))
                {
                    try { File.Delete(tmp); } catch { }
                }
            }
        }
    }
}
