// The places Pip passes through on her way into the eclipse. Each region has a
// name, one line of lore for its chapter heading, its own sky and its own life in
// the far background. Pure data: the renderer and the UI both read it.
import type { BaseLayout } from './layouts.ts';

export type Life = 'none' | 'whale' | 'jelly' | 'embers' | 'aurora';

export interface Region {
  id: string;
  name: string;
  lore: string;
  /** Sky gradient, top to bottom. */
  sky: [string, string, string];
  /** Two soft clouds of colour behind everything. */
  haze: [string, string];
  life: Life;
}

export const REGIONS: Region[] = [
  {
    id: 'reaches', name: 'The Palm Reaches', life: 'whale',
    lore: 'Where the star first wrote its laws, and broke its own arches.',
    sky: ['#06051a', '#110e3b', '#1e1553'], haze: ['rgba(92,52,160,0.20)', 'rgba(40,62,150,0.16)'],
  },
  {
    id: 'gardens', name: 'The Tide Gardens', life: 'jelly',
    lore: 'Everything here forgot how to fall.',
    sky: ['#030d1a', '#08223a', '#0d3a4c'], haze: ['rgba(40,150,160,0.20)', 'rgba(60,90,170,0.16)'],
  },
  {
    id: 'works', name: 'The Clockwork Gate', life: 'embers',
    lore: 'Light keeps time here, and keeps its doors shut.',
    sky: ['#0b0716', '#221330', '#3a1f30'], haze: ['rgba(176,104,62,0.18)', 'rgba(120,60,130,0.15)'],
  },
  {
    id: 'roads', name: 'The Wandering Roads', life: 'whale',
    lore: 'Roads of stars that only hold when named, and a rhythm under everything.',
    sky: ['#070a1f', '#161a48', '#2c1f5e'], haze: ['rgba(150,150,225,0.18)', 'rgba(205,90,155,0.13)'],
  },
  {
    id: 'rim', name: 'The Rim', life: 'aurora',
    lore: 'The edge of the eclipse, where the signal is loudest.',
    sky: ['#02060f', '#071a33', '#0c2d4a'], haze: ['rgba(60,200,180,0.14)', 'rgba(90,80,205,0.16)'],
  },
  {
    id: 'umbra', name: 'The Umbra', life: 'none',
    lore: 'The shadow of the eclipse. No light reaches it, except what falls.',
    sky: ['#010005', '#040312', '#08061a'], haze: ['rgba(70,40,120,0.10)', 'rgba(30,40,100,0.08)'],
  },
  {
    id: 'eclipse', name: 'The Eclipse', life: 'none',
    lore: 'The star itself.',
    sky: ['#050310', '#120a26', '#1a0d2e'], haze: ['rgba(125,40,95,0.18)', 'rgba(60,40,140,0.14)'],
  },
];

const REGION = Object.fromEntries(REGIONS.map((r) => [r.id, r])) as Record<string, Region>;

/** Campaign chambers, in order, by region. */
const BY_CHAMBER: Record<string, string> = {
  catch: 'reaches', bell: 'reaches',
  tide: 'gardens',
  clock: 'works', threshold: 'works',
  crossroads: 'roads', drum: 'roads',
  relay: 'rim', ascent: 'rim', leap: 'rim',
  lantern: 'umbra',
  ending: 'eclipse',
};

/** A generated sky takes the region its kind of place belongs to. */
const BY_BASE: Record<BaseLayout, string> = {
  arch: 'reaches', bell: 'reaches', tide: 'gardens', clock: 'works', gate: 'works', cross: 'roads', drum: 'roads', lamp: 'umbra', collapse: 'eclipse',
};

export function regionOf(chamberId: string | null, base: BaseLayout): Region {
  return REGION[(chamberId && BY_CHAMBER[chamberId]) || BY_BASE[base]] ?? REGIONS[0];
}

/** The chamber ids of each region, in campaign order. */
export function chambersIn(regionId: string): string[] {
  return Object.entries(BY_CHAMBER).filter(([, r]) => r === regionId).map(([c]) => c);
}
