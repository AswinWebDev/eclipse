// The single source of the ECLIPSE component library. The browser builds a
// rendering library from it (react-lang) and the server builds a schema-only
// library from it (lang-core) for the system prompt and the parser.
import { z } from 'zod/v4';
import { EFFECT_IDS, GOAL_TYPES, LAYOUT_IDS } from '../game/types.ts';

export const COMPONENT_NAMES = ['Sky', 'Law', 'EclipseWord', 'Goal', 'Source'] as const;
export type ComponentName = (typeof COMPONENT_NAMES)[number];

interface Defined { name: string; ref: z.ZodType }
type Define = (config: { name: string; description: string; props: z.ZodObject; component: any }) => Defined;
type Create<L> = (input: { components: any[]; root: string; id?: string }) => L;

/**
 * Builds the library with whichever `defineComponent` / `createLibrary` pair is
 * passed in. Argument order below is the positional order in OpenUI Lang.
 */
export function makeEclipseLibrary<L>(define: Define, create: Create<L>, views: Record<ComponentName, unknown>): L {
  const EclipseWord = define({
    name: 'EclipseWord',
    description: 'A phrase of the law that the player can cover with a hand. Covering it removes the phrase from the sentence and switches the law.',
    props: z.object({
      id: z.string().describe('Unique lowercase id for this target, e.g. "negation"'),
      text: z.string().describe('UPPERCASE words the hand can cover; one target, even when it is several words'),
      replacement: z.string().describe('Text shown in the same place while covered. Use "" so the phrase simply vanishes'),
    }),
    component: views.EclipseWord,
  });
  const Law = define({
    name: 'Law',
    description: 'One law of physics, written as prefix + phrase + suffix. It must read as a complete sentence both with the phrase and with the phrase removed.',
    props: z.object({
      id: z.string().describe('Unique lowercase id for this law'),
      prefix: z.string().describe('UPPERCASE text before the coverable phrase, ending in a space. May be ""'),
      phrase: EclipseWord.ref,
      suffix: z.string().describe('UPPERCASE text after the phrase, starting with a space unless it is only "."'),
      effect: z.enum(EFFECT_IDS).describe('The physical rule that is switched on while the phrase is covered'),
    }),
    component: views.Law,
  });
  const Goal = define({
    name: 'Goal',
    description: 'What the astronaut must reach, placed at one of the anchors the chosen layout provides.',
    props: z.object({
      type: z.enum(GOAL_TYPES).describe('Objective type'),
      anchorId: z.string().describe('An anchor that exists in the chosen layout'),
    }),
    component: views.Goal,
  });
  const Source = define({
    name: 'Source',
    description: 'What the star heard from Earth through Monid, that this sky was written from. Only when the request lists heard items: copy one item\'s title and where exactly; never invent one.',
    props: z.object({
      title: z.string().describe('The heard item\'s title, copied exactly'),
      where: z.string().describe('Where it was heard, copied exactly, e.g. "r/space"'),
      via: z.string().describe('The Monid endpoint that found it, copied exactly, e.g. "sft/free/reddit/subreddit-posts"'),
    }),
    component: views.Source,
  });
  const Sky = define({
    name: 'Sky',
    description: 'The whole scene: one tested layout, its laws and its goal, and, for a sky written from something heard on Earth, its source.',
    props: z.object({
      layoutId: z.enum(LAYOUT_IDS).describe('A tested scene layout'),
      laws: z.array(Law.ref).describe('Exactly one Law'),
      goal: Goal.ref,
      source: Source.ref.optional().describe('Only when the request lists heard items'),
    }),
    component: views.Sky,
  });
  return create({ components: [Sky, Law, EclipseWord, Goal, Source], root: 'Sky', id: 'eclipse' });
}

export const NO_VIEWS: Record<ComponentName, unknown> = { Sky: null, Law: null, EclipseWord: null, Goal: null, Source: null };
