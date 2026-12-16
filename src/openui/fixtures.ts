// Checked-in OpenUI Lang programs. The five chambers and the ending are authored
// fixtures; every one goes through the same parser, validator and reference
// solve as a model response before it is played.
import type { Constellation } from '../game/types.ts';
import type { HeardItem } from './validate.ts';
import type { TrailStep } from '../app/generate.ts';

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
  // A new gesture: Pip is lost, you cannot speak, so you hold up fingers. The number
  // you show is written into the law, and that path of stars becomes solid.
  {
    id: 'crossroads', title: 'The crossroads',
    source: `root = Sky("cross_east", [pathLaw], home)
pathLaw = Law("paths", "ONLY PATH ", count, " IS SOLID.", "follow_sign")
count = EclipseWord("count", "ONE", "")
home = Goal("reach_island", "far_island")`,
  },
  // A second new gesture: strike drums of starlight. With NEVER covered, a drum's
  // ring of sound throws Pip up to the next ledge; at the top the star drums a
  // pattern, and playing it back opens the way.
  {
    id: 'drum', title: 'The drum',
    source: `root = Sky("drum_east", [drumLaw], crown)
drumLaw = Law("drum", "SOUND ", unmoved, " MOVES YOU.", "sound_lifts")
unmoved = EclipseWord("unmoved", "NEVER", "")
crown = Goal("answer_star", "star_crown")`,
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
  // A third new gesture, in the shadow before the eclipse: pinch a falling star and
  // let go of it in a ring, and the dark stone beside the ring lights and holds.
  {
    id: 'lantern', title: 'The lantern',
    source: `root = Sky("lamp_east", [starLaw], across)
starLaw = Law("lantern", "YOU CAN ", never, " HOLD A STAR.", "hold_star")
never = EclipseWord("never_hold", "NEVER", "")
across = Goal("light_way", "far_shore")`,
  },
  {
    id: 'ending', title: 'The ending', finale: true,
    source: `root = Sky("collapse", [lastLaw], way)
lastLaw = Law("finale", "", nothing, " CAN ESCAPE THIS WORLD.", "escape")
nothing = EclipseWord("nothing", "NOTHING", "YOU")
way = Goal("escape", "palm_portal")`,
  },
];

export interface Replay {
  constellation: Constellation; source: string; note: string;
  /** Earth only: what the star heard through Monid on that run, and the steps it took, replayed as they happened. */
  heard?: HeardItem[]; trail?: TrailStep[];
}

/**
 * Replays for "Another sky". These are shown with a visible "Replay" label and
 * are only used when the player asks for one or no live provider is configured.
 *
 * Provenance: each program below is real model output, recorded unedited from
 * z-ai-glm-5-3-flash through Venice AI's API with the production prompt
 * (server/prompt.ts), and accepted by the same gate: the first five on
 * 16 December 2026, Road and Drum on 17 December 2026 when those gestures were
 * offered to the model. They replaced the programs authored during the build.
 */
export const REPLAYS: Replay[] = [
  {
    constellation: 'hand', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-16',
    source: `root = Sky("arch_right", [palmLaw], archGoal)
palmLaw = Law("palm", "YOUR OPEN HAND IS ", no_longer_stone, " STONE.", "solid_palm")
no_longer_stone = EclipseWord("no_longer_stone", "NO LONGER", "")
archGoal = Goal("reach_arch", "east_ledge")`,
  },
  {
    constellation: 'bell', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-16',
    source: `root = Sky("bell_east", [springLaw], chime)
springLaw = Law("soft_palm", "YOUR OPEN PALM IS ", rarely, " A SPRING.", "bounce_palm")
rarely = EclipseWord("rarely", "RARELY", "")
chime = Goal("ring_bell", "high_bell")`,
  },
  {
    constellation: 'tide', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-16',
    source: `root = Sky("tide_west", [buoyancyLaw], westShelf)
buoyancyLaw = Law("buoyancy", "EVERY THING HERE ", butYou, " RISES.", "float_pilot")
butYou = EclipseWord("but_you", "BUT YOU", "")
westShelf = Goal("reach_shelf", "west_shelf")`,
  },
  {
    constellation: 'clock', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-16',
    source: `root = Sky("clock_east", [bridgeLaw], farSide)
bridgeLaw = Law("bridge_motion", "THE BRIDGE MOVES ", onlyInShadow, ".", "move_bridge")
onlyInShadow = EclipseWord("shadow_clause", "ONLY IN SHADOW", "")
farSide = Goal("cross_bridge", "far_ledge")`,
  },
  {
    constellation: 'gate', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-16',
    source: `root = Sky("gate_west", [gate_law], beyond)
gate_law = Law("gate_law", "THE GATE OPENS ", light_only, ".", "admit_pilot")
light_only = EclipseWord("light_only", "ONLY FOR LIGHT", "")
beyond = Goal("pass_gate", "beyond_gate")`,
  },
  {
    constellation: 'road', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-17',
    source: `root = Sky("cross_east", [roadmark], island)
roadmark = Law("roadmark", "ONLY ROAD ", fingers, " IS REAL.", "follow_sign")
fingers = EclipseWord("fingers", "FIVE", "")
island = Goal("reach_island", "far_island")`,
  },
  {
    constellation: 'drum', note: 'recorded: z-ai-glm-5-3-flash via Venice, 2026-12-17',
    source: `root = Sky("drum_west", [resonance], starAnswer)
resonance = Law("resonance", "SOUND ", silence, " CARRIES YOU.", "sound_lifts")
silence = EclipseWord("silence", "NO LONGER", "")
starAnswer = Goal("answer_star", "star_crown")`,
  },
  {
    // Listening to Earth: Monid found where people talk about the sky, ran the free
    // endpoint on r/space, and the model chose what it heard and the physics to answer it.
    constellation: 'earth', note: 'recorded: Monid (sft /free/reddit/subreddit-posts) and z-ai-glm-5-3-flash via Venice, 2026-12-16',
    heard: [
      {
        "title": "Voyager 1 Talking Again",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      },
      {
        "title": "Europe votes to develop independent astronaut programme",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      },
      {
        "title": "An enthusiastic lesson in astronomy from Jack Horkheimer - the Star Hustler",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      },
      {
        "title": "Cassini OS: replay the Cassini mission and view every picture it took",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      },
      {
        "title": "NASA’s Europa Clipper Snaps Earth Images on Way to Jupiter’s Icy Moon - NASA",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      },
      {
        "title": "Launchpad Wrapped - Every night launch this year from an Orlando rooftop",
        "where": "r/space",
        "via": "sft/free/reddit/subreddit-posts"
      }
    ],
    trail: [
      {
        "kind": "discover",
        "text": "found 5 endpoints for \"posts from a subreddit\"",
        "ms": 1186
      },
      {
        "kind": "inspect",
        "text": "Simple Free Tools /free/reddit/subreddit-posts: free",
        "provider": "sft",
        "endpoint": "/free/reddit/subreddit-posts",
        "ms": 629
      },
      {
        "kind": "run",
        "text": "r/space, top of the week",
        "provider": "sft",
        "endpoint": "/free/reddit/subreddit-posts",
        "costUsd": 0,
        "ms": 8263
      },
      {
        "kind": "read",
        "text": "7 titles about the sky"
      }
    ],
    source: `root = Sky("bell_west", [floatLaw], chime, source)
floatLaw = Law("float_pilot_law", "EVERYTHING ", exceptYou, " FLOATS.", "float_pilot")
exceptYou = EclipseWord("except_you", "EXCEPT YOU", "")
chime = Goal("ring_bell", "high_bell")
source = Source("Voyager 1 Talking Again", "r/space", "sft/free/reddit/subreddit-posts")`,
  },
];
