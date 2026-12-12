import ArrowRightLeft from "lucide-react-native/icons/arrow-right-left";
import RefreshCw from "lucide-react-native/icons/refresh-cw";
import Sparkles from "lucide-react-native/icons/sparkles";
import X from "lucide-react-native/icons/x";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { FailoverCandidate, FailoverReason } from "@getpaseo/protocol/messages";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { Button } from "@/components/ui/button";
import { Alert as InlineAlert } from "@/components/ui/alert";
import { useHostFeature } from "@/runtime/host-features";
import { ICON_SIZE, type Theme } from "@/styles/theme";

const ThemedSwapIcon = withUnistyles(ArrowRightLeft);
const ThemedRefreshIcon = withUnistyles(RefreshCw);
const ThemedSparklesIcon = withUnistyles(Sparkles);
const ThemedCloseIcon = withUnistyles(X);

const warningIconMapping = (theme: Theme) => ({ color: theme.colors.statusWarning });
const accentIconMapping = (theme: Theme) => ({ color: theme.colors.primary });
const mutedIconMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const refreshIcon = <ThemedRefreshIcon size={ICON_SIZE.sm} uniProps={mutedIconMapping} />;
const closeIcon = <ThemedCloseIcon size={ICON_SIZE.sm} uniProps={mutedIconMapping} />;

const QUICK_FAILOVER_ERROR_REGEX =
  /\b(quota|rate[\s_-]*limit|429|401|402|529|token[\s_-]*(?:has[\s_-]*)?expired|expired[\s_-]*(?:access[\s_-]*)?(?:token|credentials?|oauth|session)|insufficient[\s_-]*quota|usage[\s_-]*limit|out\s+of\s+(?:tokens|credits|quota)|credit[\s_-]*balance|spending[\s_-]*limit|plan[\s_-]*limit|limit\s+reached|too\s+many\s+requests|overloaded|unauthorized|invalid[\s_-]*api[\s_-]*key)\b/i;

export function looksLikeFailoverError(lastError: string | null | undefined): boolean {
  if (!lastError) return false;
  return QUICK_FAILOVER_ERROR_REGEX.test(lastError);
}

function formatRemainingQuota(candidate: FailoverCandidate): string | null {
  if (typeof candidate.remainingPct === "number") {
    return `${Math.round(candidate.remainingPct)}% left`;
  }
  if (candidate.usageStatus === "unavailable") {
    return candidate.ineligibleReason ?? "Exhausted";
  }
  return null;
}

function formatReasonHeading(reason: FailoverReason | null, currentProviderLabel: string): string {
  switch (reason) {
    case "quota_exhausted":
      return `${currentProviderLabel} hit its token/quota limit`;
    case "token_expired":
      return `${currentProviderLabel} token or credentials expired`;
    case "rate_limited":
      return `${currentProviderLabel} is rate limited`;
    case "overloaded":
      return `${currentProviderLabel} is currently overloaded`;
    default:
      return `Hand off ${currentProviderLabel} to another AI`;
  }
}

const CandidateTakeoverButton = memo(function CandidateTakeoverButton({
  candidate,
  variant,
  isPrimary,
  loading,
  disabled,
  onSelect,
}: {
  candidate: FailoverCandidate;
  variant: "default" | "outline";
  isPrimary: boolean;
  loading: boolean;
  disabled: boolean;
  onSelect: (candidate: FailoverCandidate) => void;
}) {
  const handlePress = useCallback(() => {
    onSelect(candidate);
  }, [candidate, onSelect]);

  const quota = formatRemainingQuota(candidate);
  let label: string;
  if (isPrimary) {
    label = quota
      ? `Take over with ${candidate.label} (${quota})`
      : `Take over with ${candidate.label}`;
  } else {
    label = quota ? `${candidate.label} (${quota})` : candidate.label;
  }

  return (
    <Button
      variant={variant}
      size="sm"
      loading={loading}
      disabled={disabled}
      onPress={handlePress}
      testID={isPrimary ? "failover-primary-takeover-button" : `failover-candidate-${candidate.id}`}
    >
      {label}
    </Button>
  );
});

export interface FailoverTakeoverBannerProps {
  serverId: string;
  agentId: string;
  client: DaemonClient | null;
  currentProviderLabel: string;
  agentStatus: string | null;
  lastError: string | null;
  manualOpen: boolean;
  onCloseManual: () => void;
  onTakeoverStarted?: () => void;
}

export function FailoverTakeoverBanner({
  serverId,
  agentId,
  client,
  currentProviderLabel,
  agentStatus,
  lastError,
  manualOpen,
  onCloseManual,
  onTakeoverStarted,
}: FailoverTakeoverBannerProps) {
  const { t } = useTranslation();
  const supportsFailover = useHostFeature(serverId, "providerFailover");
  const isAssistedTrigger = agentStatus === "error" && looksLikeFailoverError(lastError);

  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<FailoverCandidate[]>([]);
  const [recommendedId, setRecommendedId] = useState<string | null>(null);
  const [detectedReason, setDetectedReason] = useState<FailoverReason | null>(null);
  const [loading, setLoading] = useState(false);
  const [takingOverId, setTakingOverId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isAssistedVisible = isAssistedTrigger && dismissedError !== lastError;
  const isVisible = supportsFailover && Boolean(client) && (manualOpen || isAssistedVisible);

  const loadCandidates = useCallback(
    async (forceRefreshUsage = false) => {
      if (!client || !supportsFailover) return;
      setLoading(true);
      setErrorMsg(null);
      try {
        const result = await client.listFailoverCandidates(agentId, { forceRefreshUsage });
        setCandidates(result.candidates);
        setRecommendedId(result.recommendedCandidateId);
        setDetectedReason(result.detectedReason);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [agentId, client, supportsFailover],
  );

  const handleRefreshPress = useCallback(() => {
    void loadCandidates(true);
  }, [loadCandidates]);

  useEffect(() => {
    if (!isVisible) return;
    void loadCandidates(false);
  }, [isVisible, loadCandidates]);

  useEffect(() => {
    if (!isAssistedTrigger) {
      setDismissedError(null);
    }
  }, [isAssistedTrigger]);

  const eligibleCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.eligible),
    [candidates],
  );

  const recommendedCandidate = useMemo(
    () => eligibleCandidates.find((c) => c.id === recommendedId) ?? eligibleCandidates[0] ?? null,
    [eligibleCandidates, recommendedId],
  );

  const alternativeCandidates = useMemo(
    () => eligibleCandidates.filter((c) => c.id !== recommendedCandidate?.id).slice(0, 4),
    [eligibleCandidates, recommendedCandidate],
  );

  const handleTakeover = useCallback(
    (candidate: FailoverCandidate) => {
      if (!client || takingOverId) return;
      void (async () => {
        setTakingOverId(candidate.id);
        setErrorMsg(null);
        try {
          await client.executeAgentTakeover(agentId, {
            candidateId: candidate.id,
            trigger: isAssistedVisible ? "assisted" : "manual",
            reason: detectedReason ?? (isAssistedVisible ? "quota_exhausted" : "manual"),
            includeWorkspaceSnapshot: true,
          });
          onCloseManual();
          onTakeoverStarted?.();
        } catch (err: unknown) {
          setErrorMsg(err instanceof Error ? err.message : String(err));
        } finally {
          setTakingOverId(null);
        }
      })();
    },
    [
      agentId,
      client,
      detectedReason,
      isAssistedVisible,
      onCloseManual,
      onTakeoverStarted,
      takingOverId,
    ],
  );

  const handleDismiss = useCallback(() => {
    if (manualOpen) onCloseManual();
    if (isAssistedTrigger && lastError) {
      setDismissedError(lastError);
    }
  }, [isAssistedTrigger, lastError, manualOpen, onCloseManual]);

  const bannerStyle = useMemo(
    () => [styles.banner, isAssistedVisible ? styles.bannerWarning : styles.bannerNeutral],
    [isAssistedVisible],
  );

  if (!isVisible) return null;

  const heading = isAssistedVisible
    ? formatReasonHeading(detectedReason, currentProviderLabel)
    : t("composer.failover.manualTitle", {
        defaultValue: "Hand off to another AI & continue",
      });

  const subtitle = isAssistedVisible
    ? t("composer.failover.assistedSubtitle", {
        defaultValue:
          "Switch immediately with your original goal, live git state, and recent context.",
      })
    : t("composer.failover.manualSubtitle", {
        defaultValue: "Pick an AI with remaining tokens to take over this conversation seamlessly.",
      });

  return (
    <View style={bannerStyle} testID="failover-takeover-banner">
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          {isAssistedVisible ? (
            <ThemedSparklesIcon size={ICON_SIZE.sm} uniProps={warningIconMapping} />
          ) : (
            <ThemedSwapIcon size={ICON_SIZE.sm} uniProps={accentIconMapping} />
          )}
          <View style={styles.titleTextGroup}>
            <Text style={styles.titleText} numberOfLines={1}>
              {heading}
            </Text>
            <Text style={styles.subtitleText} numberOfLines={2}>
              {subtitle}
            </Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <Button
            variant="ghost"
            size="sm"
            onPress={handleRefreshPress}
            disabled={loading || Boolean(takingOverId)}
            accessibilityLabel={t("composer.failover.refreshQuota", {
              defaultValue: "Refresh quota",
            })}
            testID="failover-refresh-quota"
            leftIcon={refreshIcon}
          />
          <Button
            variant="ghost"
            size="sm"
            onPress={handleDismiss}
            disabled={Boolean(takingOverId)}
            accessibilityLabel={t("common.actions.dismiss", { defaultValue: "Dismiss" })}
            testID="failover-dismiss-banner"
            leftIcon={closeIcon}
          />
        </View>
      </View>

      {errorMsg ? (
        <InlineAlert variant="error" size="sm" description={errorMsg} testID="failover-error" />
      ) : null}

      <View style={styles.actionsRow}>
        {recommendedCandidate ? (
          <CandidateTakeoverButton
            candidate={recommendedCandidate}
            variant="default"
            isPrimary
            loading={takingOverId === recommendedCandidate.id}
            disabled={Boolean(takingOverId)}
            onSelect={handleTakeover}
          />
        ) : (
          <Text style={styles.emptyText}>
            {loading
              ? t("composer.failover.checkingQuota", {
                  defaultValue: "Checking available AIs and remaining quota...",
                })
              : t("composer.failover.noEligible", {
                  defaultValue:
                    "No other ready AI providers found with remaining quota. Configure another provider in Settings.",
                })}
          </Text>
        )}

        {alternativeCandidates.map((candidate) => (
          <CandidateTakeoverButton
            key={candidate.id}
            candidate={candidate}
            variant="outline"
            isPrimary={false}
            loading={takingOverId === candidate.id}
            disabled={Boolean(takingOverId)}
            onSelect={handleTakeover}
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  banner: {
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[2],
    marginBottom: theme.spacing[2],
  },
  bannerWarning: {
    backgroundColor: theme.colors.surface0,
    borderColor: theme.colors.statusWarning,
  },
  bannerNeutral: {
    backgroundColor: theme.colors.surface0,
    borderColor: theme.colors.border,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[2],
    flex: 1,
    minWidth: 0,
  },
  titleTextGroup: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  titleText: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 13,
    fontWeight: "600",
    color: theme.colors.foreground,
  },
  subtitleText: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  emptyText: {
    fontFamily: theme.fontFamily.ui,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
}));
