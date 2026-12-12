import type { Phase } from '../../../shared/types.ts';

export const PHASE_LABEL: Record<Phase, string> = {
  welcome: 'Welcome', betting: 'Betting', closed: 'Reveal', racing: 'Racing', result: 'Result', finale: 'Finale',
};

export function nextLabel(phase: Phase, morePending: boolean): string {
  switch (phase) {
    case 'welcome': return 'Start race night';
    case 'betting': return 'Close betting & reveal payouts';
    case 'closed': return 'Start the race';
    case 'racing': return 'Show result now';
    case 'result': return morePending ? 'Next race' : 'Finish the night';
    case 'finale': return 'Night complete';
  }
}

export const FESTIVE_NAMES = [
  'Rudolph Runs Riot', 'Sleigh Bells Ring', 'Mince Pie Missile', 'Jingle Jockey', 'Tinsel Turbo', 'Comet Kid',
  'Sprout Sprinter', 'Blitzen Bolt', 'Pudding Thunder', 'Snowball Express', 'Cracker Jack', 'Mistletoe Miracle',
  'Figgy Flyer', 'Elf Assessment', 'Yule Be Sorry', 'Brandy Butter', 'Prancer Dancer', 'Mulled Mischief',
  'Holly Go Lightly', 'Frosty Footwork', 'Gingerbread Gallop', 'Advent Ace', 'Bauble Trouble', 'Stocking Filler',
  'Turkey Trot', 'Northern Lights', 'Silent Knight', 'Carol Singer', 'Chestnut Charger', 'Boxing Day Belle',
  'Eggnog Eddie', 'Wrapping Rapper', 'Donner Party', 'Fairy Light Flash', 'Pigs In Blankets', 'Cranberry Crush',
];
export function festiveNames(count: number): string[] {
  const pool = [...FESTIVE_NAMES];
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, count);
}
