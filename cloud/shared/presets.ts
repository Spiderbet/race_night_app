// The pre-made races: names, runners, finishing order and the library video for each.
// Upload the videos to the bucket's `library/` folder with exactly these file names.

export interface Preset {
  key: string; // "01".."12"
  name: string;
  theme: 'Christmas' | 'Innuendo' | 'UK';
  fileName: string;
  runners: string[]; // trap 1..8
  result: number[]; // finishing order as far as it is known
}

export const LIBRARY_PREFIX = 'library/';

const p = (n: number, name: string, theme: Preset['theme'], result: number[], runners: string[]): Preset => {
  const key = String(n).padStart(2, '0');
  return { key, name, theme, fileName: `Race ${key} - ${name}.mp4`, runners, result };
};

export const PRESETS: Preset[] = [
  p(1, 'The Jingle Bell Stakes', 'Christmas', [2, 7, 8, 6], ['Pigs In Blankets', 'Sprout Of Nowhere', "Rudolph's Rocket", 'Tinsel Tina', 'Mince Spy', 'Brandy Butter Ball', 'Elf N Safety', 'Snow Way Jose']),
  p(2, 'The Saucy Seaside Handicap', 'Innuendo', [5, 2, 4, 1], ['Hugh Jass', 'Spotted Dick', 'Free Willy', 'Morning Glory', 'Tight Fit', 'Heavy Petting', 'Up Your Inside', 'Fanny By Gaslight']),
  p(3, 'The Great British Moan Derby', 'UK', [8, 7, 6, 5], ['Queue Jumper', 'Soggy Bottom', 'Leaves On The Line', 'Bacon Butty', "Builder's Brew", "Mustn't Grumble", 'Rail Replacement Bus', 'Sorry Mate']),
  p(4, 'The Mistletoe Mile', 'Christmas', [4, 7, 6, 3], ['Silent Night Out', 'Deck The Hounds', 'Away In A Manger', "Santa's Little Helper", 'Yule Be Sorry', 'Turkey Trot', 'Snow Business', 'Figgy Pudding']),
  p(5, 'The Carry On Cup', 'Innuendo', [5, 7, 4, 1], ['Stiff Competition', 'Oo-er Missus', 'Sausage Roll', 'Nice Pair', 'Fully Loaded', 'Big Melons', 'Saucy Sue', 'Hot Buns']),
  p(6, 'The Full English Sprint', 'UK', [7, 2, 3, 5], ['Black Pudding', 'Brown Sauce', 'Fried Slice', 'Bubble N Squeak', 'Two Sugars', 'Proper Cuppa', 'Hash Brown Harry', 'Greasy Spoon']),
  p(7, 'The Boxing Day Bolt', 'Christmas', [6, 5, 1, 8], ['Sellotape Sid', 'Batteries Not Included', "King's Speech", 'Lost The Remote', 'Cracker Joke', 'Leftover Turkey', 'Paper Hat', 'Wrong Size Jumper']),
  p(8, 'The Nudge Nudge Wink Wink Stakes', 'Innuendo', [8, 5, 3, 2], ['Dirty Weekend', 'Knob Of Butter', 'Cheeky Peek', 'Wandering Hands', 'Bit On The Side', 'Rumpy Pumpy', 'Hanky Panky', 'Saucy Minx']),
  p(9, 'The Bank Holiday Gridlock Handicap', 'UK', [4, 2, 3, 5], ['Traffic On The M25', 'Fish N Chips', 'Brolly Good Show', 'Kiss Me Quick', 'Jellied Eel', 'Pie And Mash', 'Sunburnt Brit', 'Stuck On The A303']),
  p(10, 'The Christmas Eve Cracker', 'Christmas', [3, 4, 8, 2], ['Mulled Whine', 'Drunk Uncle Dave', 'Rocking Around', 'Last Christmas', 'All I Want', 'Stocking Filler', "Snowball's Chance", 'Midnight Mass']),
  p(11, 'The Ooh Matron Memorial', 'Innuendo', [7, 6, 2, 1], ["Matron's Bedpan", 'Hard Wood', 'Bulging Sack', 'Tickle My Fancy', 'Slippery Sid', 'Big Package', 'Mr Stamina', 'Fancy A Quickie']),
  p(12, 'The Bow Bells Grand Final', 'UK', [1, 5, 6, 2], ['Apples And Pears', 'Dodgy Geezer', 'Mind The Gap', 'Cup Of Rosie Lee', 'Me Old China', 'Pearly King', 'Diamond Geezer', 'Barney Rubble']),
];

export interface PresetInfo {
  key: string;
  name: string;
  theme: Preset['theme'];
  fileName: string;
  videoReady: boolean;
  videoUrl: string | null;
  loaded: boolean; // a race with this name already exists
}
