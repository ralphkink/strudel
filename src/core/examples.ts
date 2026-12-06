// Built-in starting points. Original patterns written for this app.

export interface Example {
  id: string;
  title: string;
  description: string;
  code: string;
}

export const DEFAULT_CODE = `// Welcome to Strudel Studio.
// Press Play to start and Stop to stop.
// Change anything below and press Play again: the music updates on the next cycle.

setcpm(120/4)

$: s("bd*4, [~ sd]*2, hh*8").bank("RolandTR909").gain(.9)

$: note("<c2 c2 eb2 g1>*4")
  .s("sawtooth").lpf(sine.range(300, 1500).slow(8))
  .decay(.15).sustain(0)

$: n("<0 2 4 [6 4]>*2").scale("C4:minor")
  .s("triangle").room(.4).delay(.25)
`;

export const EXAMPLES: Example[] = [
  {
    id: 'welcome',
    title: 'Welcome',
    description: 'Drums, a filtered bass line and a melody on a scale.',
    code: DEFAULT_CODE,
  },
  {
    id: 'drums',
    title: 'Drum machine',
    description: 'Mini-notation rhythms with a classic drum machine bank.',
    code: `// Mini-notation: "*" repeats, "[ ]" subdivides, "~" rests, "?" drops events at random.
setcpm(96/4)

$: s("bd [~ bd] ~ bd, ~ sd, hh*8?").bank("RolandTR808")
$: s("~ ~ ~ cp").bank("RolandTR808").room(.3)
$: s("<~ oh>*4").bank("RolandTR808").gain(.6)
`,
  },
  {
    id: 'chords',
    title: 'Chords and voicings',
    description: 'A jazz progression voiced automatically, with a sampled piano and bass.',
    code: `// chord(...).voicing() picks the notes of each chord for you.
setcpm(80/4)

$: chord("<Cm7 Fm7 Bb7 Ebmaj7>").voicing()
  .s("piano").room(.5)

$: note("<c2 f2 bb1 eb2>").s("gm_acoustic_bass")
`,
  },
  {
    id: 'pianoroll',
    title: 'Pianoroll',
    description: 'Draws the playing notes behind the code.',
    code: `// all(...) applies a function to every pattern; here it draws a pianoroll.
setcpm(110/4)

$: note("c3 [e3 g3] <a3 b3> [g3 e3]")
  .s("square").lpf(1200).decay(.2).sustain(.3)

$: note("<c2 a1 f1 g1>").s("sawtooth").lpf(400)

all(x => x.pianoroll())
`,
  },
  {
    id: 'setup',
    title: 'Setup template',
    description: 'Save this as a setup to run it before your patterns.',
    code: `// A setup runs before your patterns are evaluated, whenever it has changed.
// Use it to load extra sample banks or to set a default tempo, for example:
// samples('github:<user>/<repository>')

setcpm(120/4)
`,
  },
];
