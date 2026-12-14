import { create } from "zustand";

// A draft chat has no agent to carry labels yet, so its orchestration labels wait here until
// creation sends them with the create request.
interface OrchestrationDraftState {
  labels: Readonly<Record<string, Record<string, string>>>;
  setLabels: (key: string, labels: Record<string, string> | null) => void;
}

export const useOrchestrationDraftStore = create<OrchestrationDraftState>((set) => ({
  labels: {},
  setLabels: (key, labels) =>
    set((state) => {
      const next = { ...state.labels };
      if (labels) next[key] = labels;
      else delete next[key];
      return { labels: next };
    }),
}));

export function orchestrationDraftKey(serverId: string, draftId: string): string {
  return `${serverId}:${draftId}`;
}

/** Labels for the agent a draft creates, when the draft chose orchestration. */
export function draftOrchestrationLabels(
  serverId: string,
  draftId: string,
): Record<string, string> | undefined {
  return useOrchestrationDraftStore.getState().labels[orchestrationDraftKey(serverId, draftId)];
}

/** Forgets a draft's choice once its agent exists, so the next draft starts clean. */
export function clearDraftOrchestration(serverId: string, draftId: string): void {
  useOrchestrationDraftStore.getState().setLabels(orchestrationDraftKey(serverId, draftId), null);
}
