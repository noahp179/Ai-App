// "Show me, don't tell me": worked examples in steps, with new numbers each time. The last steps are hidden one more
// at a time until the student does the whole thing alone.
import { seededRandom } from './learning';

export interface WorkedStep {
  /** What to do in this step. Always shown. */
  say: string;
  /** The working for this step. Hidden when it is the student's turn. */
  work: string;
  /** Other ways to write the same thing. */
  accept?: string[];
}
export interface WorkedExample {
  problem: string;
  steps: WorkedStep[];
}
type R = () => number;
const int = (r: R, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const sgn = (n: number) => (n < 0 ? `− ${Math.abs(n)}` : `+ ${n}`);
const f1 = (n: number) => String(Math.round(n * 10) / 10);

export const TOPICS: { id: string; label: string; area: 'math' | 'science'; make: (r: R) => WorkedExample }[] = [
  {
    id: 'linear',
    label: 'Solve a linear equation',
    area: 'math',
    make: (r) => {
      const x = int(r, 2, 9), a = int(r, 2, 7), b = int(r, 1, 15);
      return {
        problem: `Solve ${a}x + ${b} = ${a * x + b}.`,
        steps: [
          { say: `Subtract ${b} from both sides. What is ${a}x equal to?`, work: `${a}x = ${a * x}`, accept: [String(a * x)] },
          { say: `Divide both sides by ${a}. What is x?`, work: `x = ${x}`, accept: [String(x)] },
          { say: 'Check it: put x back into the left side. What do you get?', work: `${a}(${x}) + ${b} = ${a * x + b}`, accept: [String(a * x + b)] },
        ],
      };
    },
  },
  {
    id: 'slope',
    label: 'Slope between two points',
    area: 'math',
    make: (r) => {
      const x1 = int(r, 0, 4), y1 = int(r, 0, 6), dx = int(r, 1, 4), m = int(r, 2, 5);
      const x2 = x1 + dx, y2 = y1 + m * dx;
      return {
        problem: `Find the slope of the line through (${x1}, ${y1}) and (${x2}, ${y2}).`,
        steps: [
          { say: 'Find the rise: the change in y.', work: `${y2} − ${y1} = ${y2 - y1}`, accept: [String(y2 - y1)] },
          { say: 'Find the run: the change in x.', work: `${x2} − ${x1} = ${dx}`, accept: [String(dx)] },
          { say: 'Divide the rise by the run.', work: `${y2 - y1} ÷ ${dx} = ${m}`, accept: [String(m)] },
        ],
      };
    },
  },
  {
    id: 'system',
    label: 'Solve a system by elimination',
    area: 'math',
    make: (r) => {
      const x = int(r, 2, 8), y = int(r, 1, 7), a = int(r, 2, 4);
      return {
        problem: `Solve the system x + y = ${x + y} and ${a}x − y = ${a * x - y}.`,
        steps: [
          { say: 'Add the two equations so that y cancels.', work: `${a + 1}x = ${(a + 1) * x}` },
          { say: 'Divide to get x.', work: `x = ${x}`, accept: [String(x)] },
          { say: 'Put x into the first equation to get y.', work: `y = ${x + y} − ${x} = ${y}`, accept: [String(y), `y = ${y}`] },
        ],
      };
    },
  },
  {
    id: 'factor',
    label: 'Factor a trinomial',
    area: 'math',
    make: (r) => {
      const p = int(r, 2, 7), q = int(r, 1, 6) + (int(r, 0, 1) ? 1 : 0);
      return {
        problem: `Factor x² + ${p + q}x + ${p * q}.`,
        steps: [
          { say: `Which two numbers multiply to ${p * q} and add to ${p + q}?`, work: `${p} and ${q}`, accept: [`${p}, ${q}`, `${q}, ${p}`, `${q} and ${p}`] },
          { say: 'Put them into two brackets.', work: `(x + ${p})(x + ${q})`, accept: [`(x + ${q})(x + ${p})`] },
          { say: 'Check it: expand the brackets. What is the middle term?', work: `${p + q}x` },
        ],
      };
    },
  },
  {
    id: 'quadratic',
    label: 'Solve a quadratic by factoring',
    area: 'math',
    make: (r) => {
      const p = int(r, 2, 6), q = p + int(r, 1, 4);
      return {
        problem: `Solve x² − ${p + q}x + ${p * q} = 0.`,
        steps: [
          { say: `Which two numbers multiply to ${p * q} and add to −${p + q}?`, work: `−${p} and −${q}`, accept: [`-${q} and -${p}`, `-${p}, -${q}`, `-${q}, -${p}`] },
          { say: 'Write the left side as two brackets.', work: `(x − ${p})(x − ${q}) = 0`, accept: [`(x-${p})(x-${q})`, `(x-${q})(x-${p})`, `(x-${q})(x-${p})=0`] },
          { say: 'One of the brackets has to be zero. What are the two answers?', work: `x = ${p} or x = ${q}`, accept: [`${p} and ${q}`, `${q} and ${p}`, `${p}, ${q}`, `${q}, ${p}`, `${p} or ${q}`, `x=${q} or x=${p}`] },
        ],
      };
    },
  },
  {
    id: 'discriminant',
    label: 'Count real roots with the discriminant',
    area: 'math',
    make: (r) => {
      const a = int(r, 1, 3), b = int(r, 1, 7), c = int(r, -4, 5) || 2;
      const d = b * b - 4 * a * c;
      const n = d > 0 ? '2' : d === 0 ? '1' : '0';
      return {
        problem: `How many real roots does ${a === 1 ? '' : a}x² + ${b === 1 ? '' : b}x ${sgn(c)} = 0 have?`,
        steps: [
          { say: 'Work out b².', work: `${b}² = ${b * b}`, accept: [String(b * b)] },
          { say: 'Work out 4ac.', work: `4 × ${a} × ${c} = ${4 * a * c}`, accept: [String(4 * a * c)] },
          { say: 'Subtract to get the discriminant, b² − 4ac.', work: `${b * b} − ${4 * a * c < 0 ? `(${4 * a * c})` : 4 * a * c} = ${d}`, accept: [String(d)] },
          { say: 'Positive means 2 real roots, zero means 1, negative means 0. How many here?', work: n },
        ],
      };
    },
  },
  {
    id: 'magnification',
    label: 'Microscope magnification and real size',
    area: 'science',
    make: (r) => {
      const eye = [5, 10, 15][int(r, 0, 2)]!, obj = [4, 10, 40][int(r, 0, 2)]!, real = int(r, 2, 9);
      const m = eye * obj;
      return {
        problem: `A cell looks ${(real * m) / 100} cm long under a ${eye}× eyepiece and a ${obj}× objective. How long is it really, in micrometres? (1 cm = 10 000 µm)`,
        steps: [
          { say: 'Multiply the eyepiece by the objective to get the total magnification.', work: `${eye} × ${obj} = ${m}×`, accept: [String(m)] },
          { say: 'Change the image size to micrometres.', work: `${(real * m) / 100} × 10 000 = ${real * m * 100} µm`, accept: [String(real * m * 100)] },
          { say: 'Divide the image size by the magnification.', work: `${real * m * 100} ÷ ${m} = ${real * 100} µm`, accept: [String(real * 100)] },
        ],
      };
    },
  },
  {
    id: 'density',
    label: 'Density from mass and volume',
    area: 'science',
    make: (r) => {
      const v = int(r, 4, 20), d = int(r, 2, 9), start = int(r, 20, 40);
      return {
        problem: `A stone has a mass of ${v * d} g. It raises the water in a cylinder from ${start} mL to ${start + v} mL. What is its density?`,
        steps: [
          { say: 'Find the volume of the stone from the change in water level.', work: `${start + v} − ${start} = ${v} mL`, accept: [String(v)] },
          { say: 'Write the rule for density.', work: 'density = mass ÷ volume', accept: ['mass/volume', 'm/v', 'd=m/v', 'density=mass/volume', 'mass ÷ volume'] },
          { say: 'Put the numbers in.', work: `${v * d} ÷ ${v} = ${d} g/mL`, accept: [String(d)] },
        ],
      };
    },
  },
  {
    id: 'moles',
    label: 'Moles from mass',
    area: 'science',
    make: (r) => {
      const [name, parts, molar] = ([['water (H₂O)', '2(1) + 16', 18], ['carbon dioxide (CO₂)', '12 + 2(16)', 44], ['methane (CH₄)', '12 + 4(1)', 16], ['sodium hydroxide (NaOH)', '23 + 16 + 1', 40]] as const)[int(r, 0, 3)]!;
      const n = int(r, 2, 9) / 2;
      return {
        problem: `How many moles are in ${f1(n * molar)} g of ${name}?`,
        steps: [
          { say: 'Add up the atomic masses to get the molar mass.', work: `${parts} = ${molar} g/mol`, accept: [String(molar)] },
          { say: 'Divide the mass by the molar mass.', work: `${f1(n * molar)} ÷ ${molar} = ${f1(n)} mol`, accept: [f1(n)] },
        ],
      };
    },
  },
];

export function makeExample(topicId: string, seed: string): WorkedExample | null {
  return TOPICS.find((t) => t.id === topicId)?.make(seededRandom(seed)) ?? null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/²/g, '^2')
    .replace(/[−–]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/(\d)[ ,](?=\d{3}\b)/g, '$1')
    .replace(/\s+/g, '')
    .replace(/[.=]$/, '');
/** Right if it matches the working, one of the other ways to write it, or that value with its unit. */
export function stepIsRight(step: WorkedStep, given: string): boolean {
  const g = norm(given);
  if (!g) return false;
  const ok = [step.work, ...(step.accept ?? [])].map(norm);
  if (ok.includes(g)) return true;
  const numbers = (step.accept ?? []).map(norm).filter((x) => /^-?[\d.]+$/.test(x));
  const last = g.match(/^(?:.*=)?(-?\d+(?:\.\d+)?)(?:[a-zµ%*/]*)$/)?.[1];
  return !!last && numbers.some((n) => Number(n) === Number(last));
}
