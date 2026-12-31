/** Only first-party counters. No platform, server, content, event history or identity reaches the recap. */
export interface PersonalTotals {
  slash: number;
  message: number;
  button: number;
  select: number;
  modal: number;
  automatic: number;
  manual: number;
  confirmed: number;
}

export type WrappedView =
  | { status: 'unavailable' }
  | { status: 'inactive' }
  | { status: 'stopped' }
  | { status: 'active'; since: string; totals: Readonly<PersonalTotals> | null };

/** A null total predates the current recap. An active but quiet period returns zeroes. */
export interface WrappedAccount {
  view(accountId: string, year: number): WrappedView;
  /** Entry from a disclosed command. Never override a saved off preference. */
  start(accountId: string): boolean;
  /** Explicit restart only. */
  enable(accountId: string): Promise<boolean>;
  stop(accountId: string): Promise<boolean>;
}
