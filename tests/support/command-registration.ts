import { commandDefinitions } from '../../src/commands/register';
import { TEST_BOT_ID } from './discord';

/** Discord adds identifiers and versions to the global API representation. */
export function publishedCommands(applicationId = TEST_BOT_ID) {
  return commandDefinitions.map((definition, index) => ({
    ...JSON.parse(JSON.stringify(definition)) as Record<string, unknown>,
    id: String(10_000_000_000_000_000n + BigInt(index)), version: '111111111111111111', application_id: applicationId,
  }));
}

/** Ready client for tests with no command drift. A write would be unexpected. */
export const registered = {
  application: { id: TEST_BOT_ID },
  rest: { get: async () => publishedCommands() },
};
