// Checked-in OpenUI Lang programs. The five chambers and the ending are authored
// fixtures; every one goes through the same parser, validator and reference
// solve as a model response before it is played.
import type { Constellation } from '../game/types.ts';

export interface Chamber { id: string; title: string; source: string; finale?: boolean }

export const CHAMBERS: Chamber[] = [
  {
    id: 'catch', title: 'The catch',
    source: `root = Sky("arch_left", [catchLaw], exit)
catchLaw = Law("catch", "YOUR HAND IS ", negation, " SOLID.", "solid_palm")
negation = EclipseWord("negation", "NOT", "")
exit = Goal("reach_arch", "west_ledge")`,
  },
  {
    id: 'bell', title: 'The bell',
    source: `root = Sky("bell_east", [bellLaw], chime)
bellLaw = Law("bell", "YOUR PALM IS ", never, " BOUNCY.", "bounce_palm")
never = EclipseWord("never", "NEVER", "")
chime = Goal("ring_bell", "high_bell")`,
  },
  {
    id: 'tide', title: 'The tide',
    source: `root = Sky("tide_east", [tideLaw], shelf)
tideLaw = Law("tide", "EVERYTHING ", exception, " FLOATS.", "float_pilot")
exception = EclipseWord("exception", "EXCEPT YOU", "")
shelf = Goal("reach_shelf", "east_shelf")`,
  },
  {
    id: 'clock', title: 'The clock',
    source: `root = Sky("clock_east", [clockLaw], crossing)
clockLaw = Law("clock", "THE BRIDGE MOVES ", darkness, ".", "move_bridge")
darkness = EclipseWord("darkness", "ONLY IN DARKNESS", "")
crossing = Goal("cross_bridge", "far_ledge")`,
  },
  {
    id: 'threshold', title: 'The threshold',
    source: `root = Sky("gate_east", [gateLaw], beyond)
gateLaw = Law("threshold", "THE GATE OPENS ", stars, ".", "admit_pilot")
stars = EclipseWord("stars", "ONLY FOR STARS", "")
beyond = Goal("pass_gate", "beyond_gate")`,
  },
  // Two laws at once. The hand on one word must move to the other at the right moment.
  {
    id: 'relay', title: 'The relay',
    source: `root = Sky("gate_west", [holdLaw, passLaw], beyond)
holdLaw = Law("hold", "THIS HAND IS ", noLonger, " GROUND.", "solid_palm")
noLonger = EclipseWord("no_longer", "NO LONGER", "")
passLaw = Law("passage", "THE GATE PARTS ", forLight, ".", "admit_pilot")
forLight = EclipseWord("for_light", "ONLY FOR LIGHT", "")
beyond = Goal("pass_gate", "beyond_gate")`,
  },
  {
    id: 'ascent', title: 'The ascent',
    source: `root = Sky("bell_west", [footLaw, riseLaw], chime)
footLaw = Law("footing", "YOUR PALM IS ", notYet, " STONE.", "solid_palm")
notYet = EclipseWord("unready", "NOT YET", "")
riseLaw = Law("ascent", "EVERYTHING ", saveYou, " RISES.", "float_pilot")
saveYou = EclipseWord("save_you", "SAVE YOU", "")
chime = Goal("ring_bell", "high_bell")`,
  },
  {
    id: 'leap', title: 'The leap',
    source: `root = Sky("tide_west", [floorLaw, liftLaw], shelf)
floorLaw = Law("floor", "YOUR OPEN HAND IS ", never, " A FLOOR.", "solid_palm")
never = EclipseWord("never_floor", "NEVER", "")
liftLaw = Law("lift", "EVERYTHING ", butYou, " DRIFTS UPWARD.", "float_pilot")
butYou = EclipseWord("all_but_you", "BUT YOU", "")
shelf = Goal("reach_shelf", "west_shelf")`,
  },
  {
    id: 'ending', title: 'The ending', finale: true,
    source: `root = Sky("collapse", [lastLaw], way)
lastLaw = Law("finale", "", nothing, " CAN ESCAPE THIS WORLD.", "escape")
nothing = EclipseWord("nothing", "NOTHING", "YOU")
way = Goal("escape", "palm_portal")`,
  },
];

export interface Replay { constellation: Constellation; source: string; note: string }

/**
 * Replays for "Another sky". These are shown with a visible "Replay" label and
 * are only used when the player asks for one or no live provider is configured.
 *
 * Provenance: every program below was authored during the build, following the
 * production prompt's rules. None is a recorded API response, because no model
 * credential was available on the build machine. Once a key is configured,
 * `npm run sky -- <constellation>` prints real model output that can be pasted
 * here with its note changed to say so.
 */
export const REPLAYS: Replay[] = [
  {
    constellation: 'hand', note: 'authored',
    source: `root = Sky("arch_right", [openLaw], perch)
openLaw = Law("open_hand", "YOUR OPEN HAND IS ", notyet, " A FLOOR.", "solid_palm")
notyet = EclipseWord("not_yet", "NOT YET", "")
perch = Goal("reach_arch", "east_ledge")`,
  },
  {
    constellation: 'bell', note: 'authored',
    source: `root = Sky("tide_west", [springLaw], shelf)
springLaw = Law("spring", "THIS PALM IS ", rarely, " A SPRING.", "bounce_palm")
rarely = EclipseWord("rarely", "RARELY", "")
shelf = Goal("reach_shelf", "west_shelf")`,
  },
  {
    constellation: 'tide', note: 'authored',
    source: `root = Sky("bell_west", [riseLaw], chime)
riseLaw = Law("rise", "ALL OF THIS SKY ", butyou, " RISES.", "float_pilot")
butyou = EclipseWord("but_you", "BUT YOU", "")
chime = Goal("ring_bell", "high_bell")`,
  },
  {
    constellation: 'clock', note: 'authored',
    source: `root = Sky("clock_west", [swingLaw], crossing)
swingLaw = Law("swing", "THE BRIDGE SWINGS ", shadow, ".", "move_bridge")
shadow = EclipseWord("shadow", "ONLY IN SHADOW", "")
crossing = Goal("cross_bridge", "far_ledge")`,
  },
  {
    constellation: 'gate', note: 'authored',
    source: `root = Sky("gate_west", [yieldLaw], beyond)
yieldLaw = Law("yield", "THE GATE YIELDS ", alone, ".", "admit_pilot")
alone = EclipseWord("alone", "FOR STARS ALONE", "")
beyond = Goal("pass_gate", "beyond_gate")`,
  },
];
