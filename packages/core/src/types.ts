export type AgentSource = 'claude-code' | 'codex' | 'cursor' | 'gemini' | 'git';

export type TraceEventKind = 'user' | 'assistant' | 'tool_call' | 'tool_result';

export interface TraceEvent {
  id: string;
  source: AgentSource;
  sessionId: string;
  timestamp: string;
  kind: TraceEventKind;
  content: string;
  toolName?: string;
  command?: string;
  filePaths?: string[];
  exitCode?: number;
  isError?: boolean;
}

export interface SessionRecord {
  id: string;
  source: AgentSource;
  cwd?: string;
  sourceFile?: string;
  updatedAt: string;
  events: TraceEvent[];
}

export type SignalType = 'error_recovery' | 'user_correction' | 'retry_thrashing';

export interface ScarEpisode {
  id: string;
  source: AgentSource;
  sessionId: string;
  projectName?: string;
  cwd?: string;
  signalType: SignalType;
  signalScore: number;
  summaryHint: string;
  touchedFiles: string[];
  failedCommands: string[];
  passedCommands: string[];
  events: TraceEvent[];
  createdAt: string;
}

export interface CodeAnchor {
  kind: 'symbol' | 'file' | 'dependency';
  filePath: string;
  symbol?: string;
  dependency?: string;
  contentHash: string;
}

export type SkillCategory = 'bugfix' | 'workflow' | 'architecture' | 'tooling' | 'preference';
export type SkillStatus = 'candidate' | 'conflict' | 'verified' | 'stale' | 'deprecated';

export interface ExperienceIR {
  id: string;
  slug: string;
  category: SkillCategory;
  trigger: {
    intent: string;
    keywords: string[];
    fileGlobs: string[];
  };
  antiPattern: string;
  resolution: string;
  verificationCmd?: string;
  anchors: CodeAnchor[];
  evidence: Array<{
    source: AgentSource;
    sessionId: string;
    episodeId: string;
    timestamp: string;
    excerpt?: string;
  }>;
  confidence: number;
  status: SkillStatus;
  createdAt: string;
  updatedAt: string;
}

export type ConflictStatus = 'open' | 'resolved' | 'dismissed';
export type ResolveAction = 'supersede' | 'keep_old' | 'merge' | 'dismiss';

export interface ConflictRecord {
  id: string;
  oldSkillId: string;
  newSkillId: string;
  reason: string;
  overlapScore: number;
  status: ConflictStatus;
  resolutionAction?: ResolveAction;
  createdAt: string;
  resolvedAt?: string;
}

export type AnchorHealthStatus = 'ok' | 'drifted' | 'stale';

export interface DoctorAnchorResult {
  anchor: CodeAnchor;
  status: AnchorHealthStatus;
  code: 'OK' | 'CONTENT_DRIFT' | 'MISSING_FILE' | 'MISSING_SYMBOL' | 'MISSING_DEPENDENCY' | 'DEPENDENCY_CHANGED';
  message: string;
  currentHash?: string;
  suggestedSymbol?: string;
}

export interface DoctorSkillResult {
  skillId: string;
  slug: string;
  status: 'healthy' | 'drifted' | 'stale';
  skillFileExists: boolean;
  anchors: DoctorAnchorResult[];
}

export interface DoctorSummary {
  checkedAt: string;
  totalSkills: number;
  healthy: number;
  drifted: number;
  stale: number;
  results: DoctorSkillResult[];
}

export interface EvalAttemptResult {
  passed: boolean;
  exitCode: number;
  durationMs: number;
  tokensUsed: number;
  outputExcerpt: string;
}

export interface EvalTaskResult {
  skillId: string;
  skillSlug: string;
  verificationCmd: string;
  baseline: EvalAttemptResult;
  compiled: EvalAttemptResult;
  tokenSavedPct: number;
  verdict: 'improved' | 'neutral' | 'regressed';
}

export interface EvalRunReport {
  id: string;
  mode: 'replay' | 'llm';
  model?: string;
  createdAt: string;
  totalTasks: number;
  baselinePassRate: number;
  compiledPassRate: number;
  passRateLiftPct: number;
  baselineAvgTokens: number;
  compiledAvgTokens: number;
  avgTokenSavedPct: number;
  results: EvalTaskResult[];
}

export interface ScarcConfig {
  projectName: string;
  skillsDir: string;
  maxSkillLines: number;
  minSignalScore: number;
  targets: Array<'agents-md' | 'claude-md' | 'cursor-rules'>;
  adapters?: {
    claudeDir?: string;
    codexDir?: string;
    cursorDb?: string;
    geminiDir?: string;
    includeGit?: boolean;
  };
  llm?: {
    provider?: 'openai' | 'anthropic' | 'gemini';
    model?: string;
    baseUrl?: string;
    apiKeyEnv?: string;
  };
}
