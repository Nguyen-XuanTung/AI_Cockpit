using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Principal;
using System.Text;
using System.Threading;

namespace AICockpitCompanion
{
    internal static class SelfTest
    {
        public static int Run()
        {
            string testSandboxRoot = Path.Combine(Path.GetTempPath(), "ac-selftest-" + Guid.NewGuid().ToString("N"));
            SecurityHelper.AppDataDirOverrideForTests = testSandboxRoot;
            try
            {
                // 1. Strict NTFS ACL enforcement & verification
                string secDir = Path.Combine(testSandboxRoot, "strict-dir");
                SecurityHelper.EnsureSecureDirectoryStrict(secDir, true);
                var sid = WindowsIdentity.GetCurrent().User;
                if (!SecurityHelper.VerifyUserOnlyDirectoryAcl(secDir, sid))
                {
                    Console.Error.WriteLine("FAIL: Strict ACL verification returned false");
                    return 1;
                }

                // 2. DPAPI roundtrip + atomic token write/replace
                string sample = "sample-opaque-payload-for-dpapi-roundtrip";
                string protectedStr = SecurityHelper.ProtectString(sample);
                string unprotected = SecurityHelper.UnprotectString(protectedStr);
                if (unprotected != sample || protectedStr == sample)
                {
                    Console.Error.WriteLine("FAIL: DPAPI roundtrip mismatch");
                    return 1;
                }
                string atomicTarget = Path.Combine(testSandboxRoot, "profiles", "p1", "token.dpapi");
                SecurityHelper.AtomicWriteProtectedBytes(atomicTarget, Encoding.UTF8.GetBytes("{\"refresh_token\":\"1//fixture\"}"));
                SecurityHelper.AtomicWriteProtectedBytes(atomicTarget, Encoding.UTF8.GetBytes("{\"refresh_token\":\"1//fixture-v2\"}"));
                string updatedPlain = Encoding.UTF8.GetString(SecurityHelper.UnprotectBytes(File.ReadAllBytes(atomicTarget)));
                if (!updatedPlain.Contains("fixture-v2"))
                {
                    Console.Error.WriteLine("FAIL: Atomic DPAPI replace mismatch");
                    return 1;
                }

                // 3. Orphan runtime directory crash recovery (stale .pid + leftover plaintext fixture)
                string orphanDir = Path.Combine(SecurityHelper.RuntimeRootDir, "ac-run-crashed-fixture");
                Directory.CreateDirectory(orphanDir);
                File.WriteAllText(Path.Combine(orphanDir, ".pid"), "99999999");
                File.WriteAllText(Path.Combine(orphanDir, "antigravity-oauth-token"), "synthetic-leftover-fixture");
                int cleaned = SecurityHelper.CleanupOrphanRuntimeDirectories();
                if (cleaned < 1 || Directory.Exists(orphanDir))
                {
                    Console.Error.WriteLine("FAIL: Crash recovery did not remove orphaned runtime dir");
                    return 1;
                }

                // 4. Secret + email redaction in logs
                string rawLog = "Error token=ya29.fake_access_token refresh=1//fake_refresh Bearer acd_1234567890abcdef email=member@example.invalid WIN-ABCDE-23456";
                string redacted = SecurityHelper.RedactSensitiveText(rawLog, true);
                if (redacted.Contains("ya29.") || redacted.Contains("1//") || redacted.Contains("acd_123456") || redacted.Contains("member@example.invalid") || redacted.Contains("WIN-ABCDE"))
                {
                    Console.Error.WriteLine("FAIL: Log redaction missed secret or email");
                    return 1;
                }

                // 5. Audit #2 Regression: Unverified JWT MUST NOT be marked CryptographicallyVerified; 3-state Match/Mismatch/Unknown
                string fakeJwtHeader = SecurityHelper.Base64UrlEncode(Encoding.UTF8.GetBytes("{\"alg\":\"RS256\"}"));
                string fakeJwtPayloadA = SecurityHelper.Base64UrlEncode(Encoding.UTF8.GetBytes("{\"sub\":\"10001\",\"email\":\"alpha@example.invalid\"}"));
                string fakeJwtPayloadB = SecurityHelper.Base64UrlEncode(Encoding.UTF8.GetBytes("{\"sub\":\"20002\",\"email\":\"beta@example.invalid\"}"));
                string fakeJwtPayloadNoSub = SecurityHelper.Base64UrlEncode(Encoding.UTF8.GetBytes("{\"email\":\"alpha@example.invalid\"}"));
                string fakeJwtPayloadRenamedA = SecurityHelper.Base64UrlEncode(Encoding.UTF8.GetBytes("{\"sub\":\"10001\",\"email\":\"alpha-renamed@example.invalid\"}"));

                byte[] tokenA = Encoding.UTF8.GetBytes("{\"id_token\":\"" + fakeJwtHeader + "." + fakeJwtPayloadA + ".sig\"}");
                byte[] tokenB = Encoding.UTF8.GetBytes("{\"id_token\":\"" + fakeJwtHeader + "." + fakeJwtPayloadB + ".sig\"}");
                byte[] tokenNoSub = Encoding.UTF8.GetBytes("{\"id_token\":\"" + fakeJwtHeader + "." + fakeJwtPayloadNoSub + ".sig\"}");
                byte[] tokenRenamedA = Encoding.UTF8.GetBytes("{\"id_token\":\"" + fakeJwtHeader + "." + fakeJwtPayloadRenamedA + ".sig\"}");
                byte[] tokenNoIdentity = Encoding.UTF8.GetBytes("{\"access_token\":\"ya29.opaque_only\"}");

                var idA = AgyRunner.ExtractIdentityFromTokenAndLog(tokenA, null);
                var idB = AgyRunner.ExtractIdentityFromTokenAndLog(tokenB, null);
                var idNoSub = AgyRunner.ExtractIdentityFromTokenAndLog(tokenNoSub, null);
                var idRenamedA = AgyRunner.ExtractIdentityFromTokenAndLog(tokenRenamedA, null);
                var idEmpty = AgyRunner.ExtractIdentityFromTokenAndLog(tokenNoIdentity, null);

                if (idA.VerificationLevel != IdentityVerificationLevel.Unverified ||
                    idA.Source != "id_token_jwt_unverified" ||
                    idA.SubjectId != "10001")
                {
                    Console.Error.WriteLine("FAIL: Base64-decoded JWT without signature check must be Unverified");
                    return 1;
                }
                if (idEmpty.VerificationLevel != IdentityVerificationLevel.None || idEmpty.Source != "none")
                {
                    Console.Error.WriteLine("FAIL: Empty identity extraction state mismatch");
                    return 1;
                }

                var profileA = new LocalAccountProfile
                {
                    ProfileId = "pA",
                    ExternalIdentityKey = ConfigStore.GenerateOpaqueExternalKey(),
                    DisplayName = "Account A",
                    BoundSubjectId = idA.SubjectId,
                    IdentityVerificationState = "unverified",
                    ShareEmailToCloud = false
                };
                ConfigStore.SetBoundEmail(profileA, idA.Email);

                var profileEmpty = new LocalAccountProfile
                {
                    ProfileId = "pEmpty",
                    ExternalIdentityKey = ConfigStore.GenerateOpaqueExternalKey(),
                    DisplayName = "Empty Bound"
                };

                string detailReason;
                // 5a. Wrong sub/email -> Mismatch
                if (AgyRunner.CheckIdentityMatch(profileA, idB, out detailReason) != IdentityMatchResult.Mismatch)
                {
                    Console.Error.WriteLine("FAIL: Wrong Gmail/sub must return Mismatch");
                    return 1;
                }
                // 5b. Missing observed subject when expectedSub is bound -> Unknown (NEVER Match!)
                if (AgyRunner.CheckIdentityMatch(profileA, idNoSub, out detailReason) != IdentityMatchResult.Unknown)
                {
                    Console.Error.WriteLine("FAIL: Missing subject when BoundSubjectId exists must return Unknown");
                    return 1;
                }
                // 5c. Missing observed identity completely -> Unknown (NEVER Match!)
                if (AgyRunner.CheckIdentityMatch(profileA, idEmpty, out detailReason) != IdentityMatchResult.Unknown)
                {
                    Console.Error.WriteLine("FAIL: Missing observed identity must return Unknown");
                    return 1;
                }
                // 5d. Profile with no bound identity -> Unknown (NEVER Match!)
                if (AgyRunner.CheckIdentityMatch(profileEmpty, idA, out detailReason) != IdentityMatchResult.Unknown)
                {
                    Console.Error.WriteLine("FAIL: Unbound profile check must return Unknown");
                    return 1;
                }
                // 5e. Unverified email change on same sub -> Mismatch (since JWT is not CryptographicallyVerified)
                if (AgyRunner.CheckIdentityMatch(profileA, idRenamedA, out detailReason) != IdentityMatchResult.Mismatch)
                {
                    Console.Error.WriteLine("FAIL: Email change without cryptographic JWT verification must return Mismatch");
                    return 1;
                }
                // 5f. Matching email-only profile without observed email -> Unknown
                var profileEmailOnly = new LocalAccountProfile { ProfileId = "pEmail", DisplayName = "Email Only" };
                ConfigStore.SetBoundEmail(profileEmailOnly, "alpha@example.invalid");
                if (AgyRunner.CheckIdentityMatch(profileEmailOnly, idEmpty, out detailReason) != IdentityMatchResult.Unknown)
                {
                    Console.Error.WriteLine("FAIL: Missing email for email-bound profile must return Unknown");
                    return 1;
                }
                // 5g. Matching both sub & email -> Match, and Reauth policy still requires user confirmation because Unverified
                if (AgyRunner.CheckIdentityMatch(profileA, idA, out detailReason) != IdentityMatchResult.Match)
                {
                    Console.Error.WriteLine("FAIL: Exact subject+email match expected Match");
                    return 1;
                }

                // 5h. EvaluateReauthCommitPolicy: wrong account reauth must block overwrite and keep existing DPAPI token intact
                var profileB = new LocalAccountProfile
                {
                    ProfileId = "pB",
                    ExternalIdentityKey = ConfigStore.GenerateOpaqueExternalKey(),
                    DisplayName = "Account B",
                    BoundSubjectId = idB.SubjectId
                };
                IdentityMatchResult polRes;
                LocalAccountProfile polDup;
                bool polConfirm;
                string polReason;
                bool canCommitWrong = AgyRunner.EvaluateReauthCommitPolicy(
                    profileA, idB, new List<LocalAccountProfile> { profileA, profileB },
                    out polRes, out polDup, out polConfirm, out polReason);
                if (canCommitWrong || polRes != IdentityMatchResult.Mismatch || polDup == null || polDup.ProfileId != "pB")
                {
                    Console.Error.WriteLine("FAIL: Wrong-account reauth policy did not block overwrite or locate duplicate");
                    return 1;
                }

                bool canCommitUnknown = AgyRunner.EvaluateReauthCommitPolicy(
                    profileA, idNoSub, new List<LocalAccountProfile> { profileA, profileB },
                    out polRes, out polDup, out polConfirm, out polReason);
                if (canCommitUnknown || polRes != IdentityMatchResult.Unknown || !polConfirm)
                {
                    Console.Error.WriteLine("FAIL: Unknown-identity reauth policy must require user confirmation and block auto-commit");
                    return 1;
                }

                bool canCommitUnverifiedMatch = AgyRunner.EvaluateReauthCommitPolicy(
                    profileA, idA, new List<LocalAccountProfile> { profileA, profileB },
                    out polRes, out polDup, out polConfirm, out polReason);
                if (!canCommitUnverifiedMatch || polRes != IdentityMatchResult.Match || !polConfirm)
                {
                    Console.Error.WriteLine("FAIL: Unverified JWT match must still require user confirmation");
                    return 1;
                }

                // 6. Safe-mode defaults compliance: experimental file-profile mode & /credits query MUST be OFF by default
                var safeDefaultCfg = new CompanionConfig();
                if (safeDefaultCfg.ExperimentalMultiProfileEnabled || safeDefaultCfg.EnableCreditsQuery)
                {
                    Console.Error.WriteLine("FAIL: Safe default flags must start disabled");
                    return 1;
                }
                var nonKeyringProfile = new LocalAccountProfile
                {
                    ProfileId = "p1",
                    UseOsKeyring = false,
                    DisplayName = "Secondary Profile"
                };
                var safeModeOutcome = AgyRunner.QueryProfile("C:\\nonexistent\\agy.exe", nonKeyringProfile, false, false, false, CancellationToken.None);
                // Check when agy.exe exists too by passing CurrentProcess exe path as dummy existing file
                string selfExe = System.Reflection.Assembly.GetExecutingAssembly().Location;
                var safeModeBlockedOutcome = AgyRunner.QueryProfile(selfExe, nonKeyringProfile, false, false, false, CancellationToken.None);
                if (safeModeBlockedOutcome.ErrorCode != "EXPERIMENTAL_MODE_DISABLED" || safeModeBlockedOutcome.ConnectionStatus != "offline")
                {
                    Console.Error.WriteLine("FAIL: Non-OS-keyring profile must not run experimental file storage when disabled");
                    return 1;
                }

                // 7. Email privacy: legacy agy-email: key & VerifiedSubjectId migration
                var legacyCfg = new CompanionConfig();
                legacyCfg.Accounts.Add(new LocalAccountProfile
                {
                    ProfileId = "legacy-p1",
                    ExternalIdentityKey = "agy-email:private-fixture@example.invalid",
                    EmailHint = "private-fixture@example.invalid",
                    VerifiedSubjectId = "legacy-sub-123",
                    IdentitySource = "id_token_jwt",
                    ShareEmailToCloud = false
                });
                ConfigStore.Save(legacyCfg);
                var reloadedCfg = ConfigStore.Load();
                if (reloadedCfg.Accounts[0].ExternalIdentityKey.Contains("@") ||
                    reloadedCfg.Accounts[0].LegacyExternalIdentityKey != "agy-email:private-fixture@example.invalid" ||
                    !string.IsNullOrEmpty(reloadedCfg.Accounts[0].EmailHint) ||
                    reloadedCfg.Accounts[0].BoundSubjectId != "legacy-sub-123" ||
                    reloadedCfg.Accounts[0].IdentitySource != "id_token_jwt_unverified" ||
                    reloadedCfg.Accounts[0].IdentityVerificationState != "unverified" ||
                    ConfigStore.GetDecryptedBoundEmail(reloadedCfg.Accounts[0]) != "private-fixture@example.invalid")
                {
                    Console.Error.WriteLine("FAIL: Legacy email/identity migration failed");
                    return 1;
                }

                // 8. Transport security URL validation
                Uri okUri, customUri, badUri;
                bool isCustom;
                string urlErr;
                if (!SyncClient.ValidateApiBaseUrl("https://ai-cockpit.hanpath.workers.dev", false, out okUri, out isCustom, out urlErr) || isCustom)
                {
                    Console.Error.WriteLine("FAIL: Production HTTPS URL validation failed");
                    return 1;
                }
                if (SyncClient.ValidateApiBaseUrl("http://ai-cockpit.hanpath.workers.dev", true, out badUri, out isCustom, out urlErr))
                {
                    Console.Error.WriteLine("FAIL: Non-localhost HTTP URL should be rejected");
                    return 1;
                }
                if (SyncClient.ValidateApiBaseUrl("https://user:pass@ai-cockpit.hanpath.workers.dev", false, out badUri, out isCustom, out urlErr))
                {
                    Console.Error.WriteLine("FAIL: Userinfo URL should be rejected");
                    return 1;
                }
                if (!SyncClient.ValidateApiBaseUrl("http://127.0.0.1:8788", true, out customUri, out isCustom, out urlErr) || !isCustom)
                {
                    Console.Error.WriteLine("FAIL: Localhost HTTP dev mode validation failed");
                    return 1;
                }

                // 9. ECDSA P-256 key generation + canonical request signing + verification
                string protSigning;
                Dictionary<string, string> pubJwk;
                SecurityHelper.GenerateP256KeyPair(out protSigning, out pubJwk);
                string canonical = SyncClient.BuildCanonicalMessage("POST", "/api/v1/sync/ingest", "1764900000", "nonce1234567890", "{\"accounts\":[]}");
                string signature = SecurityHelper.SignP256Canonical(protSigning, canonical);
                if (!SecurityHelper.VerifyP256Canonical(pubJwk, canonical, signature) ||
                    SecurityHelper.VerifyP256Canonical(pubJwk, canonical + "tampered", signature))
                {
                    Console.Error.WriteLine("FAIL: ECDSA P-256 sign/verify or tamper rejection failed");
                    return 1;
                }

                // 10. Parse agy usage edge cases (0%, 100%, unknown, disabled, 1970-01-01 sentinel, paid tier) & /credits circuit breaker
                string sampleUsage = @"{
                  ""status"":""SUCCESS"",
                  ""command"":{""name"":""usage"",""data"":{""groups"":[
                    {""name"":""Gemini Models"",""description"":""Models within this group: Gemini 4 Neon, Gemini 4 Hydrogen"",""buckets"":[
                      {""id"":""gemini-weekly"",""name"":""Weekly Limit Remaining"",""window"":""weekly"",""remaining_fraction"":0.0,""reset_time"":""2026-12-10T19:39:31Z""},
                      {""id"":""gemini-5h"",""name"":""Five Hour Limit Remaining"",""window"":""5h"",""remaining_fraction"":1.0,""reset_time"":""1970-01-01T00:00:00Z""},
                      {""id"":""disabled-b"",""name"":""Disabled Bucket"",""window"":""weekly"",""disabled"":true}
                    ]}
                  ]}}
                }";
                string unsafeCredits = @"{""status"":""SUCCESS"",""num_turns"":1,""usage"":{""total_tokens"":15},""command"":{""name"":""credits"",""data"":{""remaining_credits"":250}}}";
                var parsed = AgyRunner.ParseUsageAndCredits(sampleUsage, unsafeCredits, "2026-12-05T10:00:00Z", true);
                if (!parsed.Success || parsed.Quotas.Count != 3 || !parsed.CreditsCircuitBreakerTripped)
                {
                    Console.Error.WriteLine("FAIL: Edge-case parse or /credits circuit breaker mismatch");
                    return 1;
                }
                if (parsed.Quotas[0].availabilityStatus != "exhausted" || parsed.Quotas[0].remainingPercent != 0.0 ||
                    parsed.Quotas[1].resetAtUtc != null || parsed.Quotas[2].availabilityStatus != "disabled" ||
                    parsed.InferredPlanTier != "paid")
                {
                    Console.Error.WriteLine("FAIL: Plan tier / availability / sentinel assertion failed");
                    return 1;
                }

                // 11. Backoff monotonicity
                if (SyncClient.ComputeBackoffSeconds(0) >= SyncClient.ComputeBackoffSeconds(3))
                {
                    Console.Error.WriteLine("FAIL: Backoff did not increase");
                    return 1;
                }

                string agyPath = AgyRunner.FindAgyExecutable(null);
                Console.WriteLine("SELF_TEST_OK v1.0.2 acl=pass dpapi=pass atomic=pass crash_recovery=pass identity_3state=pass safe_defaults=pass privacy=pass transport=pass p256=pass parser=pass backoff=pass agy_detected=" + (!string.IsNullOrEmpty(agyPath)));
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("FAIL: " + ex);
                return 1;
            }
            finally
            {
                SecurityHelper.AppDataDirOverrideForTests = null;
                try { Directory.Delete(testSandboxRoot, true); } catch { }
            }
        }
    }
}
