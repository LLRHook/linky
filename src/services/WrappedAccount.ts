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
  | { status: 'active'; since: string; totals: Readonly<PersonalTotals> | null };

/** A null total means that the requested year predates consent. A saved quiet period returns zeroes. */
export interface WrappedAccount {
  view(accountId: string, year: number): WrappedView;
  enable(accountId: string): Promise<boolean>;
  remove(accountId: string): Promise<boolean>;
}
