// Words for what the canvases show. The canvases are hidden from assistive
// technology, so the game puts these lines in a polite status region. No DOM
// here: the lines are derived from the same scene and engine events as the
// picture and the sound.
import type { EngineEvent, LawSpec, SceneSpec } from '../game/types.ts';
import { GOAL_TEXT } from '../openui/grammar.ts';
import { numeralText } from '../game/effects.ts';
import { getLayout } from '../game/layouts.ts';

/** "first", "second", "third": a drum by its place from the left of the screen. */
function drumName(scene: SceneSpec, k: number): string {
  const drums = getLayout(scene.layoutId).drums ?? [];
  const rank = [...drums].sort((a, b) => a.x - b.x).indexOf(drums[k]);
  return ['first', 'second', 'third', 'fourth'][rank] ?? 'a';
}

/** "first", "second", "third": a ring of light by its place from the left of the screen. */
function ringName(scene: SceneSpec, k: number): string {
  const lamps = getLayout(scene.layoutId).lamps ?? [];
  const rank = [...lamps].sort((a, b) => a.x - b.x).indexOf(lamps[k]);
  return ['first', 'second', 'third', 'fourth'][rank] ?? 'a';
}

/** The law as it reads with its phrase covered or uncovered. */
export function lawSentence(law: LawSpec, covered: boolean): string {
  const middle = covered ? law.phrase.replacement : law.phrase.text;
  return (law.prefix + middle + law.suffix).replace(/\s+/g, ' ').replace(/ ([.!?])/g, '$1').trim();
}

/** Read out when a scene loads: its name, its law and what is asked. */
export function sceneLine(title: string, scene: SceneSpec): string {
  return [`${title}.`, ...scene.laws.map((law) => lawSentence(law, false)), GOAL_TEXT[scene.goal.type] ?? ''].filter(Boolean).join(' ');
}

/** One line for an engine event, or null when the event is not worth interrupting for. */
export function eventLine(ev: EngineEvent, scene: SceneSpec): string | null {
  switch (ev.type) {
    case 'law_on': case 'law_off': {
      const law = scene.laws.find((l) => l.phrase.id === ev.id);
      if (!law) return null;
      return ev.type === 'law_on' ? `The law now reads: ${lawSentence(law, true)}` : `The law reads again: ${lawSentence(law, false)}`;
    }
    case 'sign': {
      const law = scene.laws.find((l) => l.phrase.id === ev.id);
      if (!law || !ev.v) return null;
      return `The law now reads: ${(law.prefix + numeralText(ev.v) + law.suffix).replace(/\s+/g, ' ').trim()}`;
    }
    case 'wave_feel': return 'The astronaut feels the sound, but it does not move her.';
    case 'wave_kick': return 'The sound throws the astronaut upward.';
    case 'call': return `The star beats the ${drumName(scene, ev.v ?? 0)} drum.`;
    case 'listen': return 'Your turn: play the same drums in the same order.';
    case 'echo_miss': return 'Not the same. The star plays its pattern again.';
    case 'echo_done': return 'You answered the star. The curtain of light opens.';
    case 'star_catch': return 'You hold a falling star between your fingers.';
    case 'star_slip': return 'The star slips through your fingers.';
    case 'star_drop': return 'You let go. The star falls away.';
    case 'lamp_lit': return `The star lights the ${ringName(scene, ev.v ?? 0)} ring, and the stone beside it.`;
    case 'hop': return 'The astronaut hops on to the lit stone.';
    case 'path_enter': return 'The astronaut walks out on the path of stars.';
    case 'path_crumble': return 'The path gives way under the astronaut.';
    case 'fall': return 'The astronaut lets go and falls.';
    case 'fallthrough': return 'The astronaut falls through your palm.';
    case 'land': return ev.slot != null ? 'The astronaut lands on your palm.' : 'The astronaut lands on a ledge.';
    case 'slip': return 'The astronaut slips off your palm.';
    case 'bounce': return 'The astronaut bounces off your palm.';
    case 'miss': return 'The astronaut is lost below. The fall rewinds.';
    case 'board': return 'The astronaut steps on to your palm.';
    case 'alight': return 'The astronaut steps on to the ledge.';
    case 'float_on': return 'The astronaut rises.';
    case 'float_off': return 'The astronaut falls again.';
    case 'bell': return 'The astronaut catches the bell.';
    case 'bridge_start': return 'The bridge is moving.';
    case 'bridge_stop': return 'The bridge stops.';
    case 'bridge_lock': return 'The bridge is level. The astronaut can cross.';
    case 'gate_open': return 'The gate opens.';
    case 'gate_close': return 'The gate closes.';
    case 'gate_bump': return 'The closed gate stops the astronaut.';
    case 'gate_latch': return 'The astronaut is through the gate. It stays open.';
    case 'portal': return 'A portal opens in your palm.';
    case 'salute': return 'The astronaut salutes you.';
    case 'vanish': return 'The astronaut steps through and is gone. Two bootprints remain on your palm.';
    // The bell and the portal have already said how the scene ended.
    case 'win': return scene.goal.type === 'ring_bell' || scene.goal.type === 'escape' ? null : 'The astronaut is safe, and waves.';
    default: return null;
  }
}
