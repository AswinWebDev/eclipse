// Which words a law may use for each effect. A generated sentence is accepted
// only when its three parts come from the same group, so the text a player
// reads always matches the physics it switches.
import type { EffectId, GoalType } from '../game/types.ts';

/** What each goal asks of the player, in words. Drawn under the law and read out by the status region. */
export const GOAL_TEXT: Record<GoalType, string> = {
  reach_arch: 'Carry the astronaut to the broken arch.',
  ring_bell: 'Reach the bell.',
  reach_shelf: 'Reach the high shelf.',
  cross_bridge: 'Cross to the far ledge.',
  pass_gate: 'Pass through the gate.',
  reach_island: 'Guide the astronaut to the far island.',
  answer_star: 'Climb to the star and answer its drum.',
  light_way: 'Light the stones across the dark.',
  escape: 'Leave this world.',
};

export interface GrammarGroup { prefixes: string[]; phrases: string[]; suffixes: string[]; replacement?: string }

export const GRAMMAR: Record<EffectId, GrammarGroup[]> = {
  solid_palm: [{
    prefixes: ['YOUR HAND IS ', 'YOUR PALM IS ', 'THIS HAND IS ', 'YOUR OPEN HAND IS '],
    phrases: ['NOT', 'NEVER', 'NO LONGER', 'NOT YET'],
    suffixes: [' SOLID.', ' REAL.', ' STONE.', ' A FLOOR.', ' GROUND.'],
  }],
  bounce_palm: [{
    prefixes: ['YOUR PALM IS ', 'YOUR HAND IS ', 'THIS PALM IS ', 'YOUR OPEN PALM IS '],
    phrases: ['NEVER', 'NOT', 'NO LONGER', 'RARELY'],
    suffixes: [' BOUNCY.', ' A TRAMPOLINE.', ' A SPRING.', ' ELASTIC.', ' RUBBER.'],
  }],
  float_pilot: [{
    prefixes: ['EVERYTHING ', 'EVERY THING HERE ', 'ALL OF THIS SKY '],
    phrases: ['EXCEPT YOU', 'BUT YOU', 'SAVE YOU'],
    suffixes: [' FLOATS.', ' RISES.', ' DRIFTS UPWARD.'],
  }],
  move_bridge: [{
    prefixes: ['THE BRIDGE MOVES ', 'THE BRIDGE TURNS ', 'THE BRIDGE SWINGS ', 'THIS BRIDGE MOVES '],
    phrases: ['ONLY IN DARKNESS', 'ONLY IN SHADOW', 'ONLY AT NIGHT', 'ONLY UNSEEN'],
    suffixes: ['.'],
  }],
  admit_pilot: [{
    prefixes: ['THE GATE OPENS ', 'THIS GATE OPENS ', 'THE GATE PARTS ', 'THE GATE YIELDS '],
    phrases: ['ONLY FOR STARS', 'ONLY FOR LIGHT', 'ONLY FOR STARLIGHT', 'FOR STARS ALONE'],
    suffixes: ['.'],
  }],
  // The phrase is a numeral the player rewrites by holding up fingers.
  follow_sign: [{
    prefixes: ['ONLY PATH ', 'ONLY TRAIL ', 'ONLY ROAD '],
    phrases: ['ONE', 'TWO', 'THREE', 'FIVE'],
    suffixes: [' IS SOLID.', ' HOLDS.', ' IS REAL.'],
  }],
  // Covering the phrase lets a drum's sound throw the astronaut.
  sound_lifts: [{
    prefixes: ['SOUND ', 'MUSIC ', 'THE DRUM '],
    phrases: ['NEVER', 'NO LONGER'],
    suffixes: [' MOVES YOU.', ' LIFTS YOU.', ' CARRIES YOU.'],
  }],
  // Covering the phrase lets a pinch hold a falling star. Authored only, for now.
  hold_star: [{
    prefixes: ['YOU CAN ', 'YOUR HAND CAN ', 'A HAND CAN '],
    phrases: ['NEVER', 'NOT', 'NO LONGER'],
    suffixes: [' HOLD A STAR.', ' CATCH A STAR.', ' CARRY LIGHT.'],
  }],
  // Authored only. The one deliberate exception to "covering deletes".
  escape: [{
    prefixes: [''],
    phrases: ['NOTHING'],
    suffixes: [' CAN ESCAPE THIS WORLD.'],
    replacement: 'YOU',
  }],
};

export const LIMITS = { sentence: 44, phrase: 18, id: 24 } as const;
export const ID_PATTERN = /^[a-z][a-z0-9_]{1,23}$/;

export function grammarError(effect: EffectId, prefix: string, phrase: string, suffix: string, replacement: string): string | null {
  const groups = GRAMMAR[effect];
  for (const g of groups) {
    if (g.prefixes.includes(prefix) && g.phrases.includes(phrase) && g.suffixes.includes(suffix)) {
      const want = g.replacement ?? '';
      if (replacement !== want) return `replacement must be ${JSON.stringify(want)} for ${effect}`;
      return null;
    }
  }
  return `"${prefix}${phrase}${suffix}" is not a sentence the ${effect} law can be written as`;
}
