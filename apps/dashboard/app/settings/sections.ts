export const SETTINGS_SECTIONS = [
  { id: "pipeline", label: "Research & pipeline", description: "Scouting, evidence, stage chaining and test plans." },
  { id: "films", label: "Film studio", description: "Creative briefs, music, generated media and render limits." },
  { id: "identity", label: "Identity & publishing", description: "Operator details, publish target and third-party names." },
  { id: "spending", label: "Spending & run limits", description: "Agent spend caps, ad budget and per-stage limits." },
  { id: "worker", label: "Worker & notifications", description: "Parallel jobs, recovery, sync and desktop notifications." },
  { id: "phone", label: "Phone app", description: "Install Android and connect your paired devices." },
  { id: "advanced", label: "Advanced", description: "Harness definitions and routing as validated JSON." },
] as const;
