export interface BusyBlock {
  title: string;
  start: string;
  end: string;
}

export interface ConcurrencyVerdict {
  canRunConcurrently: boolean;
  reasoning: string;
}

export interface ConflictReport {
  taskId: string;
  taskTitle: string;
  conflictingEvent: BusyBlock;
  verdict: ConcurrencyVerdict;
  action: "inserted_concurrently" | "skipped_needs_reschedule" | "inserted_no_conflict";
  suggestedTime?: string;
}
