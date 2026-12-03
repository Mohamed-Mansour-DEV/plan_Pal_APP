/**
 * Bridges between DC-002 contract shapes and the adapter's input snapshots.
 * The caller (classification job) loads the owner-scoped UserProfile (DC-007)
 * and Task (DC-008) and converts them here.
 */
import type { ContextSnapshot, TaskSnapshot } from "./types.js";

/** Subset of DC-002 #/$defs/UserProfile used by the adapter. */
export interface ContractUserProfile {
  owner_id: string;
  timezone: string;
  context_version: number;
  goals: { id: string; title: string; description: string | null; active: boolean }[];
  responsibilities: { id: string; title: string; description: string | null; active: boolean }[];
}

/** Subset of DC-002 #/$defs/Task used by the adapter. */
export interface ContractTask {
  id: string;
  owner_id: string;
  version: number;
  title: string;
  notes: string;
  consequence: string | null;
}

export function contextFromProfile(profile: ContractUserProfile): ContextSnapshot {
  const goals = profile.goals.filter((g) => g.active);
  const responsibilities = profile.responsibilities.filter((r) => r.active);
  return {
    ownerId: profile.owner_id,
    version: profile.context_version,
    // Explicit "skipped" when the user has no active goals or responsibilities.
    status: goals.length + responsibilities.length === 0 ? "skipped" : "provided",
    timezone: profile.timezone,
    goals: goals.map((g) => ({ id: g.id, ownerId: profile.owner_id, title: g.title, description: g.description })),
    responsibilities: responsibilities.map((r) => (r.description ? `${r.title}: ${r.description}` : r.title)),
  };
}

export function taskFromContract(task: ContractTask): TaskSnapshot {
  return {
    id: task.id,
    ownerId: task.owner_id,
    version: task.version,
    title: task.title,
    notes: task.notes,
    consequence: task.consequence,
  };
}
