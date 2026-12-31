import { EmbedBuilder } from 'discord.js';
import type { PersonalTotals } from '../services/WrappedAccount';

const LINKY_COLOR = 0x455bea;
const count = new Intl.NumberFormat('en-US').format;

function requestCount(totals: Readonly<PersonalTotals>): number {
  return totals.slash + totals.message + totals.button + totals.select + totals.modal;
}

function attemptCount(totals: Readonly<PersonalTotals>): number {
  return totals.automatic + totals.manual;
}

export function canShareYear(totals: Readonly<PersonalTotals> | null, year: number, now: number): boolean {
  if (!totals || !Number.isFinite(now)) return false;
  const date = new Date(now);
  const current = date.getUTCFullYear();
  const inWindow = year === current - 1 || (year === current && date.getUTCMonth() === 11);
  if (!inWindow) return false;
  return requestCount(totals) > 0 || attemptCount(totals) > 0;
}

export function annualCard(totals: Readonly<PersonalTotals>, year: number, now: number): EmbedBuilder {
  const current = new Date(now).getUTCFullYear();
  const requests = requestCount(totals);
  const attempts = attemptCount(totals);
  const period = year === current
    ? `${year} UTC · Year to date`
    : year < current
      ? `${year} UTC · Complete year`
      : `${year} UTC`;
  const scope = requests === 0 && attempts === 0
    ? 'Activity across Linky. No activity recorded for this period.'
    : 'Activity across Linky.';
  const row = (value: number, label: string) => `**${count(value)}** ${label}`;

  return new EmbedBuilder()
    .setColor(LINKY_COLOR)
    .setTitle(`My ${year} Linky Wrapped`)
    .setDescription(`**${period}**\n${scope}`)
    .addFields(
      {
        name: `${count(requests)} ${requests === 1 ? 'request' : 'requests'}`,
        inline: true,
        value: [
          row(totals.slash, 'Slash commands'),
          row(totals.message, 'Message actions'),
          row(totals.button, 'Buttons'),
          row(totals.select, 'Menus'),
          row(totals.modal, 'Forms'),
        ].join('\n'),
      },
      {
        name: `${count(attempts)} preview ${attempts === 1 ? 'attempt' : 'attempts'}`,
        inline: true,
        value: [
          `**${count(totals.confirmed)}** of **${count(attempts)}** deliveries confirmed`,
          '',
          row(totals.automatic, 'Automatic'),
          row(totals.manual, 'Manual'),
        ].join('\n'),
      },
    )
    .setFooter({
      text: 'Counts may be partial. Repeated requests and retries count. One request can trigger several previews.',
    });
}
