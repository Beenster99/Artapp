// Pencils, and the code that turns pen positions into brush marks.
import { FOUR } from './tips.js';
const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// size: line width in canvas pixels. dark: the darkest it can get. flow: paint in each mark. width: how gently the texture fades in (hard pencils are smoother).
// side: how much wider the mark gets when the pencil leans over. lean: how much paint it still lays then (0 for a pencil's pale shading). pSize, pFlow: how much pressure changes the size and the strength.
// tip: a picture used as the brush tip (tips.js). gap: distance between marks, as a share of the tip. round, angle, follow: a flattened or turned tip.
// grain, grainScale, grainMap: the brush's own texture. paperOn: whether it feels the paper. The two never affect each other.
const DRY = { pSize: 0.5, pFlow: 1, side: 1, opacity: 1, soft: 0.5, width: 0.9, grain: 0.6, grainOn: true, grainScale: 1, grainMap: 'grain', paperOn: true, round: 1, angle: 0, follow: 'none', scatter: 0, count: 1, jSize: 0, jAngle: 0, jFlow: 0, jFlip: false };
// even: how dark a mark is comes from pressure alone. Marks in one stroke do not add up, so going back and forth lightly stays light.
// bite: how strongly it feels the paper, against other brushes. tooth: how large the paper's texture is to it; a sharp point finds finer detail.
export const PENCILS = [
  { id: 'pencil', name: 'Pencil', note: 'One pencil for everything: press lightly for faint lines, hard for black', size: 6, dark: 1, flow: 1, soft: 0.35, width: 0.85, grain: 0.4, even: true, bite: 0.95, tooth: 0.5, side: 5, jFlow: 0.06 },
  { id: '4h', name: '4H', note: 'Very hard, for faint guide lines', size: 2.2, dark: 0.42, flow: 0.55, soft: 0.42, width: 1.2, grain: 0.45 },
  { id: '2h', name: '2H', note: 'Hard and pale', size: 2.6, dark: 0.55, flow: 0.62, soft: 0.45, width: 1.1, grain: 0.5 },
  { id: 'hb', name: 'HB', note: 'Everyday sketching', size: 3.4, dark: 0.8, flow: 0.72, soft: 0.5, width: 1, grain: 0.6 },
  { id: '2b', name: '2B', note: 'Soft line', size: 4.4, dark: 0.9, flow: 0.8, soft: 0.55, width: 0.9, grain: 0.65 },
  { id: '4b', name: '4B', note: 'Dark shading', size: 6, dark: 0.96, flow: 0.85, soft: 0.6, width: 0.8, grain: 0.7 },
  { id: '6b', name: '6B', note: 'Very soft and dark', size: 8, dark: 0.98, flow: 0.93, soft: 0.62, width: 0.75, grain: 0.75 },
  { id: '8b', name: '8B', note: 'Broad and black', size: 10, dark: 1, flow: 1, soft: 0.65, width: 0.7, grain: 0.8 },
  { id: 'mech', name: 'Fine', note: 'Mechanical pencil: an even, thin line', size: 2.2, dark: 0.86, flow: 0.85, soft: 0.3, width: 1, grain: 0.4, pSize: 0.12, side: 1.5 },
  { id: 'colour', name: 'Colour', note: 'Waxy coloured pencil that builds up in layers', size: 6, dark: 0.9, flow: 0.42, soft: 0.5, width: 1.1, grain: 0.75, pSize: 0.35, side: 5, lean: 0.2 },
  { id: 'carpenter', name: 'Flat', note: 'Carpenter’s pencil: thick and thin by direction', size: 18, dark: 0.92, flow: 0.8, soft: 0.35, width: 0.85, grain: 0.7, round: 0.2, angle: -45, pSize: 0.15, side: 1 },
].map(b => ({ ...DRY, side: 7, jFlow: 0.3, smoothing: 0.15, max: 80, grainMap: 'lead', bite: 0.6, ...b, kind: 'pencil', shelf: 'pencils', min: 1, graded: /^(\dh|hb|\db)$/.test(b.id) }));

export const CHARCOALS = [
  { id: 'vine', name: 'Vine', note: 'Light and dusty, easy to smudge', size: 22, dark: 0.72, flow: 0.24, soft: 0.6, width: 0.8, grain: 0.7, tip: 'rough', jAngle: 1, side: 3.5, gap: 0.09 },
  { id: 'willow', name: 'Willow', note: 'Broad, soft strokes for blocking in', size: 54, dark: 0.82, flow: 0.24, width: 0.7, grain: 0.75, tip: 'rough', jAngle: 1, side: 2.5, gap: 0.08, pSize: 0.3 },
  { id: 'cpencil', name: 'Pencil', note: 'Charcoal pencil: dark, velvety lines', size: 7, dark: 0.96, flow: 0.8, soft: 0.6, width: 0.75, grain: 0.7, side: 7 },
  { id: 'pressed', name: 'Pressed', note: 'Compressed charcoal: dense black', size: 34, dark: 1, flow: 0.62, width: 0.6, grain: 0.6, tip: 'rough', jAngle: 1, side: 2.5, gap: 0.09, pSize: 0.35 },
  { id: 'block', name: 'Block', note: 'The long side of a stick, turning with your stroke', size: 110, dark: 0.94, flow: 0.42, width: 0.7, grain: 0.75, tip: 'stick', aspect: 4.27, follow: 'stroke', angle: 90, gap: 0.12, pSize: 0.1 },
  { id: 'conte', name: 'Conté', note: 'A hard square stick with crisp edges', size: 20, dark: 0.96, flow: 0.55, width: 0.8, grain: 0.6, grainMap: 'grain', tip: 'square', follow: 'pen', gap: 0.1, side: 2, pSize: 0.25 },
  { id: 'chalk', name: 'Chalk', note: 'Crumbly pastel that skips over the paper', size: 44, dark: 0.95, flow: 0.42, width: 0.6, grain: 0.85, tip: 'crumb', jAngle: 1, side: 2, gap: 0.12, pSize: 0.25 },
].map(b => ({ ...DRY, grainMap: 'coarse', jFlow: 0.3, lean: b.id === 'cpencil' ? 0.15 : 0.6, smoothing: 0.12, ...b, kind: 'pencil', shelf: 'charcoal', min: 1, max: 500 }));

// Special effects. Their tips (fx.js) hold four pictures, and each mark takes one at random.
export const EFFECTS = [
  { id: 'clouds', name: 'Clouds', note: 'Billowing clouds. Press lightly for thin ones', size: 300, flow: 0.5, tip: 'cloud', gap: 0.2, scatter: 0.12, jSize: 0.45, jAngle: 0.06, pSize: 0.35 },
  { id: 'mist', name: 'Mist', note: 'Soft fog and haze that builds up slowly', size: 420, flow: 0.2, tip: 'mist', gap: 0.16, scatter: 0.15, jSize: 0.3, jAngle: 1, pSize: 0.2 },
  { id: 'wisps', name: 'Wisps', note: 'Curling smoke that follows your stroke', size: 240, flow: 0.75, tip: 'wisp', follow: 'stroke', gap: 0.24, jSize: 0.3, jAngle: 0.08, pSize: 0.6 },
  { id: 'dust', name: 'Dust', note: 'Fine, dry grains', size: 200, flow: 0.8, tip: 'dust', gap: 0.22, scatter: 0.2, jSize: 0.4, jAngle: 1, pSize: 0.35, pFlow: 0.6, paperOn: true },
  { id: 'foliage', name: 'Foliage', note: 'Clumps of leaves, for trees and bushes', size: 150, flow: 0.95, tip: 'foliage', gap: 0.22, scatter: 0.45, jSize: 0.5, jAngle: 1, pSize: 0.4, pFlow: 0.35 },
  { id: 'leaves', name: 'Leaves', note: 'Single leaves, scattered', size: 80, flow: 1, tip: 'leaf', gap: 0.6, scatter: 0.9, jSize: 0.55, jAngle: 1, pSize: 0.4, pFlow: 0.2 },
  { id: 'grass', name: 'Grass', note: 'Upright tufts, whichever way you draw', size: 150, flow: 0.95, tip: 'grass', gap: 0.2, scatter: 0.08, jSize: 0.5, jAngle: 0.05, pSize: 0.5, pFlow: 0.3 },
  { id: 'splatter', name: 'Splatter', note: 'Ink blots with flying drops. Tap for one', size: 240, flow: 1, tip: 'splat', jFlow: 0, gap: 0.7, scatter: 0.35, jSize: 0.6, jAngle: 1, pSize: 0.75, pFlow: 0 },
  { id: 'speckle', name: 'Speckle', note: 'A fine spray of dots, as if flicked from a brush', size: 260, flow: 1, tip: 'speckle', jFlow: 0, gap: 0.5, scatter: 0.3, jSize: 0.5, jAngle: 1, pSize: 0.5, pFlow: 0 },
  { id: 'rain', name: 'Rain', note: 'Falling streaks. Change the Angle to slant them', size: 320, flow: 0.8, tip: 'rain', angle: 12, gap: 0.5, scatter: 0.3, jSize: 0.4, pSize: 0.2, pFlow: 0.7 },
  { id: 'snow', name: 'Snow', note: 'Soft flakes, near and far', size: 320, flow: 0.95, tip: 'snow', gap: 0.5, scatter: 0.35, jSize: 0.5, jAngle: 1, pSize: 0.35, pFlow: 0.5 },
  { id: 'sparkle', name: 'Sparkle', note: 'Glints of light. Tap for one', size: 90, flow: 1, tip: 'spark', gap: 0.8, scatter: 1.1, jSize: 0.8, pSize: 0.6, pFlow: 0.2 },
].map(b => ({ ...DRY, dark: 1, soft: 0.15, grainOn: false, paperOn: false, jFlow: 0.3, smoothing: 0.12, ...b, kind: 'pencil', shelf: 'fx', min: 6, max: 1000 }));
// Ink. Marks do not build up on each other, so a line is one even black however slowly it is drawn (inky, see NIB and RESOLVE in shaders.js).
// flow: how much ink the brush holds. With a texture on, less ink skips over more of the paper; without one it is only paler.
// rough: how far ink creeps into the paper at its edges. dry: how soon the brush runs out. speed: how much a quick stroke thins. shape: a square-ended nib.
export const INKS = [
  { id: 'icomic', name: 'Comic', note: 'Crisp pen that swells from a hair to a bold line', size: 22, pSize: 0.97, smoothing: 0.22 },
  { id: 'iclassic', name: 'Classic', note: 'Old comic-book brush: long points and full curves', size: 38, pSize: 1, taper: 0.35, speed: 0.25, rough: 0.12, smoothing: 0.25 },
  { id: 'ibrushpen', name: 'Brush', note: 'Brush pen: a springy tip, thick and thin by pressure and direction', size: 34, pSize: 0.95, round: 0.6, angle: -40, smoothing: 0.24 },
  { id: 'isable', name: 'Sable', note: 'Loaded round brush that breaks up when quick and light', size: 64, pSize: 0.92, pFlow: 0.45, speed: 0.45, dry: 0.1, rough: 0.25, grainOn: true, grain: 0.45, grainMap: 'coarse', paperOn: true },
  { id: 'idry', name: 'Dry', note: 'Split hairs and broken streaks that run out', size: 90, pSize: 0.35, pFlow: 0.7, dry: 0.55, tip: 'hairs', aspect: 0.3, follow: 'stroke', gap: 0.05, grainOn: true, grain: 0.7, grainMap: 'coarse', paperOn: true },
  { id: 'ifine', name: 'Fineliner', note: 'The same thin line all the way', size: 5, pSize: 0.08, smoothing: 0.25 },
  { id: 'ifountain', name: 'Fountain', note: 'Writing pen with a slightly slanted nib', size: 10, pSize: 0.45, round: 0.5, angle: -40, rough: 0.1, smoothing: 0.2 },
  { id: 'idip', name: 'Dip pen', note: 'Scratchy steel nib that spreads as you press', size: 13, pSize: 0.9, rough: 0.5, jSize: 0.12, pFlow: 0.3, grainOn: true, grain: 0.45, paperOn: true },
  { id: 'iitalic', name: 'Italic', note: 'Broad square nib for lettering', size: 38, pSize: 0.1, round: 0.12, shape: 0.9, angle: -45, smoothing: 0.25 },
  { id: 'ireed', name: 'Reed', note: 'Cut reed: a blunt, uneven nib that dries as it goes', size: 30, pSize: 0.35, pFlow: 0.45, round: 0.4, shape: 0.7, angle: -35, rough: 0.5, dry: 0.3, grainOn: true, grain: 0.5, grainMap: 'coarse', paperOn: true },
  { id: 'inatural', name: 'Natural', note: 'A toothy line with specks of paper showing through', size: 26, pSize: 0.85, flow: 0.8, pFlow: 0.45, rough: 0.5, grainOn: true, grain: 0.8, paperOn: true },
  { id: 'iblot', name: 'Blotted', note: 'Broken, blotted line, as if printed from wet ink', size: 16, pSize: 0.5, flow: 0.62, pFlow: 0.25, rough: 1, jSize: 0.25, grainOn: true, grain: 0.95, grainScale: 2.6, grainMap: 'coarse' },
].map(b => ({ ...DRY, inky: true, dark: 1, flow: 1, soft: 0, width: 0.35, pFlow: 0, grainOn: false, paperOn: false, taper: 0, speed: 0, dry: 0, rough: 0, shape: 0, smoothing: 0.18, max: 500, ...b, kind: 'pencil', shelf: 'inks', min: 1 }));
// Pencils and charcoal, and brushes made from them, only get as dark as their dark value, however many strokes are laid (room() in shaders.js).
export const fills = b => b.kind === 'pencil' && !b.inky && !FOUR.has(b.tip) && (!!b.shelf || b.even || b.dark < 1);
// How many pixels beyond its marks a brush can reach.
export const creep = b => b?.inky && b.rough ? b.rough * Math.min(14, 0.8 + b.size * 0.1) : 0;

export const ERASERS = [
  { id: 'soft', name: 'Soft eraser', note: 'Lifts tone gently', size: 60, dark: 1, flow: 0.35, soft: 1, width: 0.9, grain: 0.5 },
  { id: 'hard', name: 'Hard eraser', note: 'Clean edge', size: 36, dark: 1, flow: 1, soft: 0.08, width: 0.8, grain: 0.5 },
].map(b => ({ ...DRY, grainOn: false, smoothing: 0.1, ...b, kind: 'eraser', min: 3, max: 400 }));

// Strength (opacity) is how far the paint is dragged. flow is how firmly it is pressed back down.
export const SMUDGES = [
  { id: 'finger', name: 'Finger', note: 'Soft blending', size: 60, opacity: 0.55, flow: 0.32, soft: 0.85 },
  { id: 'stump', name: 'Stump', note: 'Paper stump, for edges and small areas', size: 18, opacity: 0.6, flow: 0.5, soft: 0.45, side: 3 },
  { id: 'tissue', name: 'Tissue', note: 'Broad and uneven, keeps some texture', size: 150, opacity: 0.4, flow: 0.35, soft: 0.8, tip: 'crumb', jAngle: 1, grainOn: true, grainMap: 'coarse', grain: 0.6 },
  { id: 'drag', name: 'Drag', note: 'Pulls paint along like a dry brush', size: 70, opacity: 0.92, flow: 0.9, tip: 'bristle', aspect: 0.47, follow: 'stroke', grain: 0.5 },
].map(b => ({ ...DRY, dark: 1, grainOn: false, smoothing: 0.1, pSize: 0.25, paperOn: false, ...b, kind: 'smudge', shelf: 'smudges', min: 3, max: 500 }));

// opacity: how much paint is on the brush. water: how wet it is. gran: how far the paint settles into the paper's hollows.
// edge: how the paint dries where it meets dry paper, from 0 (fades out) to 1 (a strong dark line).
// press: how much pressure widens the mark. thin: how thick a flat tip is, against its width.
export const WATERS = [
  { id: 'round', name: 'Round', note: 'Lines to washes, by pressure', size: 64, water: 0.62, opacity: 0.6, press: 0.8, soft: 0.12 },
  { id: 'fine', name: 'Fine', note: 'Small details', size: 14, water: 0.36, opacity: 0.8, press: 0.75, soft: 0.1 },
  { id: 'flat', name: 'Flat', note: 'Broad edges with bristle marks', size: 100, water: 0.42, opacity: 0.6, press: 0.2, soft: 0.05, shape: 1, thin: 0.2, grainOn: true, grain: 0.6 },
  { id: 'mop', name: 'Mop', note: 'Big, soft and very wet', size: 190, water: 0.95, opacity: 0.42, press: 0.5, soft: 0.45 },
  { id: 'wash', name: 'Wash', note: 'Covers large areas evenly', size: 320, water: 0.85, opacity: 0.36, press: 0.12, soft: 0.05, shape: 1, thin: 0.16 },
  { id: 'spatter', name: 'Spatter', note: 'Flicks of paint', size: 220, water: 0.6, opacity: 0.6, press: 0.4, soft: 0.05, spray: true },
  { id: 'clean', name: 'Water', note: 'Clean water, to soften edges and make blooms', size: 120, water: 1, opacity: 1, press: 0.6, soft: 0.3, clean: true },
  { id: 'lift', name: 'Lift', note: 'A damp brush that takes wet paint off', size: 70, water: 0.3, opacity: 0.9, press: 0.6, soft: 0.35, lift: true },
].map(b => ({ shape: 0, thin: 1, gran: 0.15, edge: 0.6, grainOn: false, grain: 0.5, turn: true, ...b, kind: 'water', min: 3, max: 700, grainScale: 1, smoothing: 0.12 }));

// opacity: how loaded the brush is. mix: how much it picks up from the canvas. thick: how high the paint stands. dry: how soon the paint runs out.
// grain: how much the bristles show. grainScale: how coarse they are. shape: from an oval (0) to a square end (1). thin: thickness against width.
// reload: fresh paint for every stroke. Without it, the brush keeps the colours it has picked up. clean: no paint of its own.
export const OILS = [
  { id: 'oround', name: 'Round', note: 'Lines and dabs, by pressure', size: 44, thin: 0.8, pSize: 0.75, grain: 0.6 },
  { id: 'filbert', name: 'Filbert', note: 'A rounded flat brush, for blending and soft edges', size: 84, shape: 0.12, thin: 0.34, grain: 0.6 },
  { id: 'oflat', name: 'Flat', note: 'Square strokes with crisp edges', size: 96, shape: 0.8, thin: 0.2, pSize: 0.15, grain: 0.65 },
  { id: 'detail', name: 'Detail', note: 'Fine lines, smooth and even', size: 10, thin: 0.9, pSize: 0.8, grain: 0.25, mix: 0.25, thick: 0.3 },
  { id: 'bristle', name: 'Bristle', note: 'Coarse hog hair, thick paint', size: 130, shape: 0.6, thin: 0.24, pSize: 0.15, grain: 0.95, grainScale: 1.8, thick: 0.85 },
  { id: 'drybrush', name: 'Dry', note: 'Little paint, so it skips and runs out', size: 100, shape: 0.5, thin: 0.22, pSize: 0.1, grain: 1, grainScale: 1.2, opacity: 0.3, mix: 0.2, thick: 0.3, dry: 0.65 },
  { id: 'knife', name: 'Knife', note: 'Palette knife: thick, flat slabs', size: 140, shape: 1, thin: 0.09, pSize: 0.05, grain: 0.12, thick: 1, mix: 0.65 },
  { id: 'blender', name: 'Blender', note: 'No paint of its own. Softens and mixes what is there', size: 90, thin: 0.55, shape: 0.1, grain: 0.35, mix: 1, thick: 0.35, clean: true },
].map(b => ({ opacity: 1, mix: 0.5, thick: 0.55, dry: 0, shape: 0, pSize: 0.45, pFlow: 0.8, grainOn: true, grainScale: 1, paperOn: true, reload: true, follow: 'stroke', ...b, kind: 'oil', shelf: 'oils', min: 3, max: 500, smoothing: 0.14 }));

// Clean lines that stay objects (vector.js). taper: how long the point at each end is. speed: how much a quick stroke thins.
// round, angle: a flat nib. jSize: how rough the edge is.
export const VECTORS = [
  { id: 'vround', name: 'Round', note: 'A smooth, natural line', size: 12, pSize: 0.6 },
  { id: 'vtaper', name: 'Taper', note: 'Pointed at both ends', size: 18, pSize: 0.35, taper: 0.8 },
  { id: 'vink', name: 'Ink', note: 'Thick and thin by pressure, like a comic pen', size: 26, pSize: 0.96, taper: 0.25 },
  { id: 'vswift', name: 'Swift', note: 'Thins out as you speed up', size: 20, pSize: 0.5, taper: 0.5, speed: 0.75 },
  { id: 'veven', name: 'Even', note: 'The same width all the way, for technical lines', size: 8, pSize: 0, smoothing: 0.3 },
  { id: 'vchisel', name: 'Chisel', note: 'A flat nib: thick and thin by direction', size: 36, pSize: 0.15, round: 0.14, angle: -45 },
  { id: 'vrough', name: 'Rough', note: 'A dry, uneven edge', size: 22, pSize: 0.5, jSize: 0.4, gap: 0.22 },
  { id: 'vbroad', name: 'Broad', note: 'Wide and even, to cover large areas', size: 90, pSize: 0.1 },
].map(b => ({ ...DRY, flow: 1, dark: 1, soft: 0, pFlow: 0, grainOn: false, paperOn: false, taper: 0, speed: 0, smoothing: 0.2, ...b, kind: 'vector', shelf: 'vectors', min: 0.5, max: 500 }));

// feel: -1 (soft touch) to 1 (firm touch)
export const pressureCurve = (p, feel) => Math.pow(1 - Math.pow(1 - clamp(p, 0, 1), 1.6), Math.pow(2, feel * 0.9));

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, p: (a.p + b.p) / 2, alt: (a.alt + b.alt) / 2, az: turnTo(a.az, b.az, 0.5) });
// Turning from one direction to another, the short way round.
const turnTo = (a, b, t) => a === undefined || b === undefined ? b : a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;
const leans = b => b.side > 1 && (b.even || b.shelf === 'pencils');
// How far a pencil has gone over onto its side, from 0 (on its point) to 1. Nobody holds a pencil upright, so it starts from an ordinary writing hold, about 54 degrees from the paper, and is complete at 30.
export const leaning = alt => Math.pow(clamp((0.94 - alt) / 0.42, 0, 1), 1.4);
// An Apple Pencil reports the force along its own length, which drops as it leans over though the hand presses just as hard
// (Apple: "Computing the perpendicular force of Apple Pencil"). This gives it back, against a normal writing hold.
const steady = q => q.sham ? 1 : clamp(0.82 / Math.sin(Math.max(0.2, q.alt)), 1, 2.4);
// The main pencil's dose for each tenth of the Pencil's pressure. The texture turns dose into tone along a steep S, so this is that S backwards:
// tone then rises evenly from the lightest touch to the hardest, with no part of the range wasted. Full black comes at nine tenths. The test 'lean' measures it.
const DOSE = [0.14, 0.341, 0.432, 0.505, 0.57, 0.632, 0.695, 0.77, 0.87, 1, 1];
const dose = p => { const x = clamp(p, 0, 1) * 10, i = Math.min(9, Math.floor(x)); return lerp(DOSE[i], DOSE[i + 1], x - i); };
const jitter = i => { const s = Math.sin(i * 127.1 + 3.7) * 43758.5453; return s - Math.floor(s) - 0.5; };

export const swell = t => { t = Math.min(1, Math.max(0, t)); return 0.04 + 0.96 * t * (2 - t); }; // from a point to the full width
export class Stroke {
  constructor(brush, feel = 0) {
    this.b = brush; this.feel = feel;
    this.salt = Math.random() * 1000;
    this.pts = []; this.out = [];
    this.turns = brush.kind === 'water' ? !!brush.shape && brush.turn : brush.follow === 'stroke'; this.at = null; this.raw = null;
    this.stamps = (brush.gap ?? 0) >= 0.5; this.st = { d: this.stamps ? 1e9 : 0, i: 0 }; // separate stamps: the first one waits for the pen to settle
    this.peak = null; this.length = 0;
  }
  // pt: {x, y, p, alt, az, t} in canvas pixels, radians and milliseconds
  add(pt) {
    const push = pt.p * (leans(this.b) ? steady(pt) : 1), q = { ...pt, p: this.b.even ? Math.pow(clamp(push, 0, 1), Math.pow(2, this.feel * 0.9)) : pressureCurve(push, this.feel) };
    const last = this.pts[this.pts.length - 1];
    if (last) {
      if (this.b.speed) { const v = Math.hypot(q.x - this.raw.x, q.y - this.raw.y) / Math.max(1, q.t - this.raw.t); this.pace = lerp(this.pace || 0, Math.min(1, v / 5), 0.12); q.p *= 1 - this.b.speed * this.pace; }
      const dt = clamp(q.t - this.raw.t, 0, 60), tau = this.b.smoothing * this.b.smoothing * 220;
      if (this.b.even) q.p = lerp(this.raw.p, q.p, 1 - Math.exp(-dt / 20)); // evens out the small jumps in what the Pencil reports
      this.raw = q;
      const k = tau > 0.5 ? 1 - Math.exp(-dt / tau) : 1;
      this.push({ ...q, x: lerp(last.x, q.x, k), y: lerp(last.y, q.y, k) });
    } else { this.raw = q; this.push(q); }
    if (!this.peak || q.p > this.peak.p) this.peak = q;
  }
  push(q) {
    const P = this.pts, l = P[P.length - 1];
    if (l) {
      const move = Math.hypot(l.x - q.x, l.y - q.y);
      if (move < 0.05 && Math.abs(l.p - q.p) < 0.004) return;
      this.length += move;
    }
    P.push(q);
    const n = P.length;
    if (n === 1) { this.at = q; if (!this.turns && !this.stamps) this.lay(this.dab(q, 0), this.out); }
    else if (n >= 3) { const m = mid(P[n - 2], P[n - 1]); this.seg(this.at, P[n - 2], m, this.out, this.st); this.at = m; }
    if (n > 8) P.splice(0, 4);
  }
  take() { const o = this.out; this.out = []; return o; }
  // The part between the last settled position and the tip, plus predicted positions. Redrawn every frame.
  tail(predicted = []) {
    const out = [], st = { ...this.st }, l = this.pts[this.pts.length - 1];
    if (!l || this.pts.length < 2) return out;
    this.seg(this.at, l, l, out, st);
    let a = l;
    const r = this.raw;
    for (const p of [r, ...predicted.map(z => ({ ...r, x: z.x, y: z.y }))]) {
      if (Math.hypot(p.x - a.x, p.y - a.y) < 0.05) continue;
      this.seg(a, a, p, out, st); a = p;
    }
    return out;
  }
  end() {
    const l = this.pts[this.pts.length - 1];
    if (this.length < 2) { for (let i = 0; i < (this.stamps ? 1 : 4); i++) this.lay(this.dab({ ...this.peak, p: Math.max(0.3, this.peak.p), run: 1e9 }, i), this.out); return; }
    this.seg(this.at, l, l, this.out, this.st);
    const r = this.raw;
    if (Math.hypot(r.x - l.x, r.y - l.y) > 0.3) this.seg(l, l, r, this.out, this.st);
  }
  lay(g, out) { if (g.many) out.push(...g.many); else out.push(g.v); }
  seg(a, c, b, out, st) { // curve from a to b with control c, evenly spaced marks
    const len = Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y);
    const n = Math.max(1, Math.ceil(len / 0.5));
    let lx = a.x, ly = a.y;
    for (let i = 1; i <= n; i++) {
      const t = i / n, v = 1 - t;
      const x = v * v * a.x + 2 * v * t * c.x + t * t * b.x, y = v * v * a.y + 2 * v * t * c.y + t * t * b.y;
      const move = Math.hypot(x - lx, y - ly);
      st.d += move; st.run = (st.run || 0) + move;
      if (this.turns && move > 0) { const k = 1 - Math.exp(-move / (this.b.size * 0.12)), f = st.ux === undefined ? 1 : k; st.ux = lerp(st.ux || 0, (x - lx) / move, f); st.uy = lerp(st.uy || 0, (y - ly) / move, f); }
      lx = x; ly = y;
      if (st.d < 0.5) continue;
      const g = this.dab({ x, y, run: st.run, p: lerp(a.p, b.p, t), alt: lerp(a.alt, b.alt, t), az: turnTo(a.az, b.az, t), dir: this.turns ? Math.atan2(st.uy, st.ux) : undefined }, st.i);
      if (st.d >= g.gap) { st.d = 0; st.i++; this.lay(g, out); }
    }
  }
  dab(q, i) {
    const b = this.b, p = q.p;
    if (b.kind === 'water') {
      const r = Math.max(1, b.size / 2 * lerp(1 - b.press, 1 + b.press * 0.25, p)), flow = lerp(0.7, 1, p);
      if (b.spray) {
        const many = [], n = 1 + Math.round(p * 2);
        for (let k = 0; k < n; k++) { const j = i * 7 + k * 3 + this.salt, a = jitter(j) * 2 * Math.PI, d = Math.sqrt(jitter(j + 0.31) + 0.5) * r, s = Math.max(1.2, Math.pow(jitter(j + 0.67) + 0.5, 5) * b.size * 0.1 + b.size * 0.008); many.push([q.x + Math.cos(a) * d, q.y + Math.sin(a) * d, s * (1 + jitter(j + 0.5) * 0.5), s, a, flow * (0.8 + jitter(j + 0.9) * 0.4), 0.05, 0]); }
        return { gap: Math.max(4, r * 0.22), many };
      }
      const rx = Math.max(1, b.shape ? r * b.thin : r);
      return { gap: Math.max(0.7, rx * 0.12), v: [q.x, q.y, rx, r, q.dir ?? q.az, flow, b.soft, b.shape] };
    }
    if (b.kind === 'oil') {
      const r = Math.max(1.2, b.size / 2 * lerp(1 - b.pSize * 0.92, 1 + b.pSize * 0.12, p)), rx = Math.max(1, r * b.thin);
      return { gap: Math.max(0.8, rx * 0.14, r * 0.02), v: [q.x, q.y, rx, r, b.follow === 'pen' ? q.az : b.follow === 'none' ? 0 : q.dir ?? q.az, lerp(1, 0.22 + 0.78 * p, b.pFlow), 0, 0] };
    }
    const inky = b.inky && b.kind !== 'smudge', K = inky ? FEEL.ink : FEEL[b.kind] || FEEL.pencil, rnd = n => jitter(i * 5.3 + n * 17.9 + this.salt);
    const t = b.side <= 1 ? 0 : leans(b) ? leaning(q.alt) : 1 - smooth(0.38, 0.72, q.alt); // 0 on the point, 1 on the side of the lead
    const s = b.pSize, lo = s <= 0.5 ? 1 - K.lo * s : lerp(1 - K.lo / 2, 0.03, s * 2 - 1), hi = s <= 0.5 ? 1 + K.hi * s : lerp(1 + K.hi / 2, 1, s * 2 - 1);
    let r = Math.max(0.55, b.size / 2 * lerp(lo, hi, p) * lerp(1, b.side, t));
    let flow = b.flow * lerp(1, lerp(lerp(1 - K.flow, 1, p), lerp(0.012 + 0.16 * p, 0.12 + 0.75 * p, b.lean || 0), t), b.pFlow) * (1 + jitter(i) * b.jFlow);
    if (b.even) flow = b.flow * lerp(1, dose(p) * lerp(1, 0.97, t), b.pFlow) * (1 + jitter(i) * b.jFlow);
    if (K.cap) flow = Math.min(b.even ? 1 : K.cap, flow);
    if (inky && b.dry) flow *= 0.1 + 0.9 * Math.exp(-(q.run > 1e8 ? 0 : q.run || 0) / (b.size * lerp(90, 5, Math.sqrt(b.dry))));
    if (b.taper) r = Math.max(0.3, r * swell((q.run || 0) / (b.size * 7 * b.taper))); // the other end is shaped when the stroke is finished
    if (b.jSize) r = Math.max(0.55, r * (1 - (rnd(1) + 0.5) * b.jSize));
    const soft = lerp(b.soft, b.even ? 0.5 : 0.9, t), gap = b.gap ?? K.gap;
    // The side of the lead lies back from the tip, under the leaning pencil: the mark grows towards the hand, and its far edge stays where the point's own edge is.
    if (t > 0 && b.kind === 'pencil') { const back = r * (!b.tip && b.round >= 1 ? lerp(1, 2, t) : 1) - r / lerp(1, b.side, t); q = { ...q, x: q.x + Math.cos(q.az) * back, y: q.y + Math.sin(q.az) * back }; }
    if (b.kind === 'smudge' && !b.gap) return this.rub(q, r, flow, soft, rnd);
    if (!b.tip && b.round >= 1 && !b.scatter && b.count <= 1) {
      const rx = r * lerp(1, 2, t), across = r * (b.kind === 'pencil' ? lerp(1, 0.6, t) : 1); // long and narrow, like the side of a lead, so its corners stay behind the tip too
      return { gap: Math.max(0.5, across * 2 * gap), v: [q.x, q.y, rx, across, b.side > 1 ? q.az : 0, flow, soft, inky ? b.shape || 0 : 0] };
    }
    const many = [];
    for (let k = 0; k < Math.max(1, Math.round(b.count)); k++) {
      const far = b.scatter * r * 2, v = this.shaped(q, r, flow, soft, rnd, k * 9);
      if (far) { v[0] += rnd(k * 9 + 3) * far; v[1] += rnd(k * 9 + 4) * far; }
      many.push(v);
    }
    return { gap: Math.max(0.5, Math.min(many[0][2], many[0][3]) * 2 * gap), many };
  }
  shaped(q, r, flow, soft, rnd, n) { // a flattened, turned or picture tip
    const b = this.b, wide = b.aspect || 1, flip = b.jFlip && rnd(n + 5) > 0;
    const a = b.angle * Math.PI / 180 + (b.follow === 'stroke' ? q.dir ?? 0 : b.follow === 'pen' ? q.az : 0) + (b.jAngle ? rnd(n + 2) * b.jAngle * 2 * Math.PI : 0);
    return [q.x, q.y, Math.max(0.55, r * Math.min(1, wide)), Math.max(0.55, r * Math.min(1, 1 / wide) * b.round), a, flow, soft, !b.tip ? (b.inky && b.shape) || 0 : (FOUR.has(b.tip) && b.kind !== 'smudge' ? MANY + 2 * Math.floor((rnd(n + 7) + 0.5) * 3.999) : TIP) + (flip ? 1 : 0)];
  }
  // Smudging goes in steps of a pixel or two, so what is dragged along leaves no echoes.
  rub(q, r, flow, soft, rnd) { return { gap: Math.min(2.5, Math.max(1, r * 0.1)) * Math.max(1, r / 100), many: [this.shaped(q, r, flow, soft, rnd, 0)] }; }
}
// The last number of a mark says it is a picture tip: 2, or 4, 6, 8 or 10 for one of the four pictures on a sheet. One more means it is the other way round.
export const TIP = 2, MANY = 4;
export const reach = v => v[7] >= TIP ? Math.hypot(v[2], v[3]) : Math.max(v[2], v[3]);
// lo, hi: smallest and largest size at half "pressure changes size". flow: how much weaker the lightest touch is.
const FEEL = { pencil: { lo: 0.76, hi: 0.4, flow: 0.92, gap: 0.125, cap: 0.95 }, eraser: { lo: 0.8, hi: 0.2, flow: 0.75, gap: 0.07 }, smudge: { lo: 0.8, hi: 0.4, flow: 0.8, gap: 0.06, cap: 1 }, vector: { lo: 0.9, hi: 0.4, flow: 0, gap: 0.07 }, ink: { lo: 0.8, hi: 0.3, flow: 0.92, gap: 0.05, cap: 1 } };

// Brush marks for a whole path at once. like: the stroke it replaces, whose pressure and tilt are spread along it.
export function trace(brush, feel, path, like, salt) {
  const s = new Stroke({ ...brush, smoothing: 0 }, feel), len = [0]; s.salt = salt;
  for (let i = 1; i < like.length; i++) len.push(len[i - 1] + Math.hypot(like[i].x - like[i - 1].x, like[i].y - like[i - 1].y));
  const all = len.at(-1) || 1; let j = 0;
  for (const [i, d] of [0, ...path.steps(0, path.total)].entries()) {
    const want = d / path.total * all; while (j < len.length - 2 && len[j + 1] < want) j++;
    const a = like[j], b = like[Math.min(j + 1, like.length - 1)], t = clamp((want - len[j]) / (len[j + 1] - len[j] || 1), 0, 1), [x, y] = path.at(path.closed && d >= path.total ? 0 : d);
    s.add({ ...a, x, y, p: lerp(a.p, b.p, t), alt: lerp(a.alt, b.alt, t), az: turnTo(a.az, b.az, t), t: i * 4 });
  }
  s.end(); return s.take();
}
