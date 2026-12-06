// Loads the Strudel modules into the evaluation scope and registers the default sounds.
// Adapted from @strudel/repl's prebake (AGPL-3.0-or-later, Strudel contributors).

import * as core from '@strudel/core';
import { evalScope, noteToMidi, valueToMidi, Pattern } from '@strudel/core';
import { aliasBank, registerSynthSounds, registerZZFXSounds, samples } from '@strudel/webaudio';

const DOUGH = 'https://raw.githubusercontent.com/felixroos/dough-samples/main';
const TODEPOND = 'https://raw.githubusercontent.com/todepond/samples/main';
const UZU = 'https://raw.githubusercontent.com/tidalcycles/uzu-drumkit/main';

/** Sample banks every pattern can use without loading them first. */
export const DEFAULT_SAMPLE_SOURCES = [
  `${DOUGH}/tidal-drum-machines.json`,
  `${DOUGH}/piano.json`,
  `${DOUGH}/Dirt-Samples.json`,
  `${DOUGH}/vcsl.json`,
  `${DOUGH}/mridangam.json`,
  `${UZU}/strudel.json`,
];

let prebaked: Promise<void> | null = null;

export function prebake(): Promise<void> {
  if (!prebaked) prebaked = load();
  return prebaked;
}

async function load(): Promise<void> {
  const modules = evalScope(
    core,
    import('@strudel/draw'),
    import('@strudel/mini'),
    import('@strudel/tonal'),
    import('@strudel/webaudio'),
    import('@strudel/codemirror'),
    import('@strudel/soundfonts'),
  );
  const results = await Promise.allSettled([
    modules,
    registerSynthSounds(),
    registerZZFXSounds(),
    // Imported lazily: soundfont2 touches `window` at import time.
    import('@strudel/soundfonts').then(({ registerSoundfonts }) => registerSoundfonts()),
    ...DEFAULT_SAMPLE_SOURCES.map((source) => samples(source)),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') console.warn('[prebake] a sound source could not be loaded', result.reason);
  }
  try {
    await aliasBank(`${TODEPOND}/tidal-drum-machines-alias.json`);
  } catch (err) {
    console.warn('[prebake] drum machine aliases could not be loaded', err);
  }
}

// `.piano()` as on strudel.cc: piano samples, panned by pitch.
const maxPan = noteToMidi('C8');
const panwidth = (pan: number, width: number) => pan * width + (1 - width) / 2;

type Value = Record<string, unknown> & { clip?: number; pan?: number };
type PatternLike = {
  fmap(fn: (v: Value) => Value): PatternLike;
  s(name: string): PatternLike;
  release(value: number): PatternLike;
};

Pattern.prototype.piano = function (this: PatternLike) {
  return this.fmap((v) => ({ ...v, clip: v.clip ?? 1 }))
    .s('piano')
    .release(0.1)
    .fmap((value) => {
      const midi = valueToMidi(value);
      const pan = panwidth(Math.min(Math.round(midi) / maxPan, 1), 0.5);
      return { ...value, pan: (value.pan || 1) * pan };
    });
};
