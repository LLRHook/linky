/** Replace the global command list with Linky's public commands. */
import 'dotenv/config';
import { REST, Routes, type RESTGetAPIOAuth2CurrentApplicationResult } from 'discord.js';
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

export async function registerCommands(rest: Pick<REST, 'get' | 'put'>): Promise<void> {
  const application = await rest.get(Routes.oauth2CurrentApplication()) as RESTGetAPIOAuth2CurrentApplicationResult;
  await rest.put(Routes.applicationCommands(application.id), { body: commandDefinitions });
  console.log('Registered Linky commands and message actions.');
}

if (require.main === module) {
  const token = process.env['DISCORD_TOKEN'];
  if (!token) throw new Error('Missing required environment variable: DISCORD_TOKEN');
  registerCommands(new REST({ version: '10' }).setToken(token)).catch((err) => {
    console.error('Command registration failed:', err);
    process.exit(1);
  });
}
