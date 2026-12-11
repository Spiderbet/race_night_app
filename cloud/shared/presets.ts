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

/** Virtual Host lines for the pre-made races: an intro quip and a line for the winner. */
export const PRESET_QUIPS: Record<string, { intro: string; win: string }> = {
  '01': {
    intro: "[cheerful] The first race of the night, and the bells are jingling, the sprouts are steaming, and somebody's nan has already had three sherries.",
    win: "[laughs] Who knew a sprout could shift like that? Not the kids at Christmas dinner, that's for sure.",
  },
  '02': {
    intro: "[mischievously] Ah, the seaside. Kiss-me-quick hats, saucy postcards, and a field of runners that would make your auntie blush.",
    win: "[chuckles] Tight Fit by name, tight finish by nature. Ooh, I say!",
  },
  '03': {
    intro: "[sighs] A race for the nation's favourite pastime: complaining. Expect delays, mild disappointment and a strongly worded letter.",
    win: "[amused] Sorry Mate takes it! [pause] Very British. Apologising all the way to the finish line.",
  },
  '04': {
    intro: "[warm] A mile of mistletoe, so watch who you're standing next to at the bar. Things could get awkward.",
    win: "[excited] Santa's Little Helper! [laughs] Finally, an elf who actually delivers on time.",
  },
  '05': {
    intro: "[mischievously] Matron! It's the Carry On Cup. Keep your hands where we can see them, and your tickets close to your chest.",
    win: "[laughs] Fully Loaded comes good! Oo-er. I'll say no more.",
  },
  '06': {
    intro: "[enthusiastically] The Full English Sprint. Eight runners, one frying pan, and absolutely no chance of anyone's cholesterol winning.",
    win: "[delighted] Hash Brown Harry! Crispy on the outside, quick on the inside.",
  },
  '07': {
    intro: "[cheerful] Boxing Day. The cold turkey is in the fridge, the telly remote has vanished, and Granddad is asleep in the good chair.",
    win: "[excited] Leftover Turkey wins it! [laughs] Still going strong, just like the sandwiches will be until New Year.",
  },
  '08': {
    intro: "[whispers] Nudge nudge, wink wink, say no more. [normal] A cheeky little race for the cheeky little punters among you.",
    win: "[amused] Saucy Minx! [laughs] Well, she was always going to finish first, wasn't she?",
  },
  '09': {
    intro: "[sighs] The Bank Holiday Gridlock Handicap. Everyone's heading to the coast, and nobody is moving faster than ten miles an hour.",
    win: "[excited] Kiss Me Quick nips through the traffic! Somebody give that runner a stick of rock.",
  },
  '10': {
    intro: "[warm] Christmas Eve. The stockings are hung, the sherry's out for Santa, and Dad still hasn't wrapped a single present.",
    win: "[delighted] Rocking Around wins it! [laughs] Right round the Christmas tree and straight past the post.",
  },
  '11': {
    intro: "[mischievously] Ooh, Matron! The Ooh Matron Memorial, a race of real stamina. Please, try to keep yourselves under control.",
    win: "[laughs] Mr Stamina! [pause] Well, he did promise he could go the distance.",
  },
  '12': {
    intro: "[building] The Bow Bells Grand Final! Up the apples and pears, and on to the last race of the night. Make it a good one, my old china.",
    win: "[excited] Apples And Pears! [laughs] Up the stairs and straight into the history books. What a way to finish!",
  },
};
