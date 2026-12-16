// Builds the model request for "Another sky". The system prompt is generated
// from the same OpenUI library the browser renders with; the user message
// carries only the chosen constellation, the combinations that are allowed for
// it, the ids already in use and a seed.
import { COMBOS, anchorsFor } from '../src/game/layouts.ts';
import { CONSTELLATIONS, type Constellation, type EffectId } from '../src/game/types.ts';
import { CHAMBERS } from '../src/openui/fixtures.ts';
import { GRAMMAR, ID_PATTERN, LIMITS } from '../src/openui/grammar.ts';
import { coreLibrary, type HeardItem } from '../src/openui/validate.ts';

export interface SkyRequest { constellation: Constellation; seed: number; previousIds: string[]; /** Listen to Earth through Monid first, and write the sky from what was heard. */ listen: boolean }

export function parseSkyRequest(body: unknown): SkyRequest {
  const b = (body ?? {}) as Record<string, unknown>;
  const constellation = b.constellation as Constellation;
  if (!CONSTELLATIONS.includes(constellation)) throw new Error('Unknown constellation.');
  const seed = Number.isFinite(b.seed) ? Math.abs(Math.floor(b.seed as number)) % 1_000_000_000 : 0;
  const previousIds = Array.isArray(b.previousIds)
    ? b.previousIds.filter((s): s is string => typeof s === 'string' && ID_PATTERN.test(s)).slice(0, 60)
    : [];
  return { constellation, seed, previousIds, listen: b.listen === true || constellation === 'earth' };
}

export const SYSTEM_PROMPT: string = coreLibrary.prompt({
  preamble: [
    'You write the laws of physics for ECLIPSE, a game played with bare hands.',
    'A tiny astronaut is lost at the edge of a dying star. One sentence, a law, hangs in the sky. The player covers one phrase of it with a hand; while the phrase is covered it is removed from the sentence and the law it negated or restricted switches on. The player then uses the other palm to bring the astronaut to a goal.',
    'Respond with exactly one OpenUI Lang program and nothing else: no prose, no explanation, no code fence.',
  ].join('\n'),
  additionalRules: [
    'Write exactly four statements: root = Sky(...), one Law, one EclipseWord and one Goal. Sky.laws holds exactly one Law. When the request lists heard items, write a fifth statement, one Source, and pass it as the fourth argument of Sky.',
    'Use exactly one of the allowed combinations in the request: its layoutId, its effect, and its Goal(type, anchorId) together. Do not mix parts of different combinations.',
    'Build the sentence only from the word lists the request gives for the chosen effect: Law.prefix, EclipseWord.text and Law.suffix must each be copied exactly, character for character, from the same group, including spaces and the final full stop.',
    'The sentence must be complete English both with the phrase and with the phrase removed.',
    'EclipseWord.replacement is always "".',
    'Two effects are played with other gestures, and their sentences follow the same word lists. follow_sign: EclipseWord.text is a numeral (ONE, TWO, THREE or FIVE) that the player rewrites by holding up that many fingers, and only the path of stars with that number is solid; any numeral from the list is a fair start. sound_lifts: covering the phrase lets the sound of the drums the player strikes lift the astronaut.',
    'Source: only when the request lists heard items (things the star heard on Earth). Then choose the one item whose feeling fits best, choose the allowed combination whose physics answers it (a signal or a voice suits bell or drum, drifting light suits tide, a journey or a choice suits road, a crossing suits clock or gate, a catch or a fall suits hand), and add Source(title, where, via) as the fourth argument of Sky, copying the item\'s title, where and via exactly, character for character. Without heard items never write a Source.',
    `Law.id and EclipseWord.id are lowercase snake_case, 2 to ${LIMITS.id} characters, different from each other and never one of previousIds.`,
    'Let the seed decide: different seeds should give different layouts, wording and ids.',
  ],
  examples: [CHAMBERS[0].source, CHAMBERS[1].source],
});

export function buildUserMessage(req: SkyRequest, heard: HeardItem[] = []): string {
  // Listening, the model chooses the physics that answers what was heard, from every combination.
  const combos = heard.length ? COMBOS : COMBOS.filter((c) => c.constellation === req.constellation);
  const allowed = combos.flatMap((c) =>
    c.layouts.flatMap((layoutId) =>
      anchorsFor(layoutId, c.goal).map((anchorId) => ({ layoutId, effect: c.effect, goal: { type: c.goal, anchorId } })),
    ),
  );
  const effects = [...new Set(combos.map((c) => c.effect))] as EffectId[];
  const words = Object.fromEntries(
    effects.map((e) => [e, GRAMMAR[e].map((g) => ({ prefix: g.prefixes, phrase: g.phrases, suffix: g.suffixes }))]),
  );
  if (heard.length) {
    return [
      'The star listened to Earth through Monid and heard these. Write another sky from one of them, with its Source.',
      'Five statements, in this shape: root = Sky(layoutId, [law], goal, source), the Law, the EclipseWord, the Goal, and source = Source(title, where, via) copied exactly from one heard item.',
      JSON.stringify({ heard, seed: req.seed, previousIds: req.previousIds, allowedCombinations: allowed, words }, null, 1),
    ].join('\n');
  }
  return [
    'Write another sky.',
    JSON.stringify({ constellation: req.constellation, seed: req.seed, previousIds: req.previousIds, allowedCombinations: allowed, words }, null, 1),
  ].join('\n');
}
