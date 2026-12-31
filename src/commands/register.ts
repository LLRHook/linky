/** Reconcile the global list without writing already published commands on every restart. */
import 'dotenv/config';
import { REST, Routes, type RESTGetAPIOAuth2CurrentApplicationResult } from 'discord.js';
import { commandsMatch } from './CommandComparison';
import { data as help } from './help';
import { data as setup } from './setup';
import { data as settings } from './settings';
import { data as diagnose } from './diagnose';
import { data as fix, contextData } from './fix';
import { data as prompt } from './prompt';
import { data as autofix } from './autofix';
import { data as personal } from './personal';
import { data as wrapped } from './wrapped';
import { data as leetify } from './leetify';
import { data as report, contextData as reportContext } from './report';

export const commandDefinitions = [help, setup, settings, diagnose, fix, prompt, autofix, personal, wrapped, leetify, report,
  contextData, reportContext].map(command => command.toJSON());

type CommandRest = Pick<REST, 'get' | 'put'>;
export type CommandSync = { status: 'unchanged' | 'updated'; commands: number };

/** Never interpret a malformed read or a list from a different scope as an empty application. */
function globalList(payload: unknown, applicationId: string): unknown[] {
  if (!Array.isArray(payload)) throw new Error('Invalid Discord command list');
  for (const command of payload) {
    if (!command || command.application_id !== applicationId || command.guild_id != null ||
        !Number.isInteger(command.type) || typeof command.name !== 'string' || !command.name ||
        typeof command.id !== 'string' || !command.id || typeof command.version !== 'string' || !command.version) {
      throw new Error('Invalid Discord global command');
    }
  }
  return payload;
}

/** Both startup and the operator CLI use the raw API shape, including every localization. */
export async function syncCommands(rest: CommandRest, applicationId: string): Promise<CommandSync> {
  if (typeof applicationId !== 'string' || !/^[1-9]\d{0,19}$/.test(applicationId)) throw new Error('Invalid Discord application identity');
  const route = Routes.applicationCommands(applicationId);
  const current = globalList(await rest.get(route, { query: new URLSearchParams({ with_localizations: 'true' }) }), applicationId);
  if (commandsMatch(current, commandDefinitions)) return { status: 'unchanged', commands: current.length };

  // A genuine definition change may cause Discord to reject one cached invocation and reload it.
  // Never clear the list, retry a write here, or report readiness on an unconfirmed replacement.
  const saved = globalList(await rest.put(route, { body: commandDefinitions }), applicationId);
  if (!commandsMatch(saved, commandDefinitions)) throw new Error('Discord command update was not confirmed');
  return { status: 'updated', commands: saved.length };
}

export async function registerCommands(rest: CommandRest): Promise<CommandSync> {
  const application = await rest.get(Routes.oauth2CurrentApplication()) as RESTGetAPIOAuth2CurrentApplicationResult;
  return syncCommands(rest, application.id);
}

if (require.main === module) {
  const token = process.env['DISCORD_TOKEN'];
  if (!token) throw new Error('Missing required environment variable: DISCORD_TOKEN');
  registerCommands(new REST({ version: '10' }).setToken(token))
    .then(({ status, commands }) => console.log(`Discord command sync: ${commands} global commands ${status}.`))
    .catch(() => { console.error('Discord command sync failed. Check application access and registration.'); process.exitCode = 1; });
}
