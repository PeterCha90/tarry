// Turns the walk's `gait` in art/pet/animations.json into bone keys: each foot gets a path over the ground,
// and the leg's joint angles are solved from it. Planting a foot by hand-keyed angles makes it slide.
//
// Everything is in skeleton units of the adult, y up. Angles are degrees counterclockwise; the dog faces
// right, so on a leg a negative angle leaves the foot behind.

const SAMPLES = 32;
const RADIANS = Math.PI / 180;

const turn = ([x, y], degrees) => {
  const [cos, sin] = [Math.cos(degrees * RADIANS), Math.sin(degrees * RADIANS)];
  return [x * cos - y * sin, x * sin + y * cos];
};
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const angleOf = ([x, y]) => Math.atan2(y, x) / RADIANS;
const wrap = (degrees) => degrees - 360 * Math.round(degrees / 360);
const fraction = (value) => value - Math.floor(value);

/** A smooth curve through [phase, value] points that repeats every cycle and never overshoots a point. */
export function cyclicCurve(points) {
  const count = points.length;
  const at = (i) => {
    const [phase, value] = points[((i % count) + count) % count];
    return [phase + Math.floor(i / count), value];
  };
  const slope = (i) => (at(i + 1)[1] - at(i)[1]) / (at(i + 1)[0] - at(i)[0]);
  const tangent = (i) => {
    const [before, after] = [slope(i - 1), slope(i)];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  return (phase) => {
    let u = fraction(phase);
    if (u < points[0][0]) u += 1;
    const i = points.findLastIndex(([start]) => start <= u);
    const [[start, from], [end, to]] = [at(i), at(i + 1)];
    const span = end - start;
    const s = (u - start) / span;
    return (
      from * (1 + 2 * s) * (1 - s) ** 2 + to * s * s * (3 - 2 * s) +
      span * (tangent(i) * s * (1 - s) ** 2 - tangent(i + 1) * s * s * (1 - s))
    );
  };
}

/** Where the foot is, seen from the body: on the ground it moves back at walking speed, then swings forward. */
function footPath({ stance, landing, lift }, stride) {
  const swing = 1 - stance;
  const leaving = landing - stride * stance;
  return (phase) => {
    if (phase < stance) return [landing - stride * phase, 0];
    const s = (phase - stance) / swing;
    // Starts and ends at ground speed, so the foot neither jerks off the ground nor skids onto it.
    const pull = -stride * swing;
    const x =
      leaving * (1 + 2 * s) * (1 - s) ** 2 + landing * s * s * (3 - 2 * s) +
      pull * (s * (1 - s) ** 2 - s * s * (1 - s));
    return [x, lift * Math.sin(Math.PI * s ** 0.85) ** 1.5];
  };
}

/** The joint between two bones of these lengths. Hind knee and front wrist both bend forward. */
function middleJoint(start, end, first, second) {
  const line = sub(end, start);
  const reach = Math.hypot(...line);
  if (reach > first + second || reach < Math.abs(first - second)) return null;
  const cos = (first ** 2 + reach ** 2 - second ** 2) / (2 * first * reach);
  const angle = Math.acos(Math.min(1, cos)) / RADIANS;
  return add(start, turn([(line[0] / reach) * first, (line[1] / reach) * first], angle));
}

/** Bone tracks for one cycle. `rest` has each bone's place, rotation and length in skeleton space. */
export function gaitTracks({ speed, sway, legs }, duration, rest, parents) {
  const stride = speed * duration;
  const place = (bone) => [rest.get(bone).x, rest.get(bone).y];
  const tip = (bone) => add(place(bone), turn([rest.get(bone).length, 0], rest.get(bone).rotation));
  const keys = new Map();
  const key = (bone, channel, time, value) => {
    const id = `${bone}/${channel}`;
    if (!keys.has(id)) keys.set(id, { bone, channel, keys: [] });
    keys.get(id).keys.push([time, value]);
  };
  const swayAt = (bone, channel, phase) => {
    const found = sway.find((s) => s.bone === bone && s.channel === channel);
    if (!found) return 0;
    return found.middle + found.size * Math.cos(4 * Math.PI * (phase - found.peak));
  };

  const solvers = Object.entries(legs).map(([name, leg]) => {
    const { bones, phase, hock, paw } = leg;
    const body = parents.get(bones[0]);
    const path = footPath(leg, stride);
    const toe = tip(bones.at(-1));
    const top = place(bones[0]);
    const knee = place(bones[1]);
    const end = hock ? place(bones[2]) : toe;
    const upper = sub(knee, top);
    const lengths = [Math.hypot(...upper), Math.hypot(...sub(end, knee))];
    const hockAt = hock && cyclicCurve(hock);
    const pawAt = paw && cyclicCurve(paw);

    return (cycle) => {
      const u = fraction(cycle - phase);
      const tilt = swayAt(body, 'rotate', cycle);
      const shift = [0, swayAt(body, 'translate', cycle)];
      const start = add(add(place(body), shift), turn(sub(top, place(body)), tilt));
      const [x, y] = path(u);
      // A sole painted a little below the ground line is put on it.
      const contact = [top[0] + x, Math.max(toe[1], 0) + y];

      const turns = [];
      let target;
      if (hock) {
        const pawTurn = pawAt(u);
        const pawJoint = add(contact, turn(sub(place(bones[3]), toe), pawTurn));
        // `hock` is the angle of the bone itself from straight down.
        const hockTurn = hockAt(u) - (rest.get(bones[2]).rotation + 90);
        target = add(pawJoint, turn(sub(end, place(bones[3])), hockTurn));
        turns.push(hockTurn, pawTurn);
      } else {
        // A front leg is a straight post while it carries the dog. Leaning, its end rises off the ground
        // about as much as the heel or the toes of its stiff paw go down.
        const reach = (lengths[0] + lengths[1]) * 0.9999;
        const across = contact[0] - start[0];
        target = [contact[0], start[1] - Math.sqrt(reach ** 2 - across ** 2) + y];
      }
      const bend = middleJoint(start, target, ...lengths);
      if (!bend) throw new Error(`gait: leg ${name} cannot reach its foot at ${u.toFixed(3)} of its step`);
      turns.unshift(angleOf(sub(bend, start)) - angleOf(upper), angleOf(sub(target, bend)) - angleOf(sub(end, knee)));
      return turns.map((value, i) => wrap(value - (i ? turns[i - 1] : tilt)));
    };
  });

  for (let i = 0; i <= SAMPLES; i++) {
    const cycle = i / SAMPLES;
    const time = Math.round(cycle * duration * 1e4) / 1e4;
    const round = (value) => Math.round(value * 1000) / 1000 || 0;
    for (const { bone, channel } of sway) {
      const value = round(swayAt(bone, channel, cycle));
      key(bone, channel, time, channel === 'translate' ? [0, value] : value);
    }
    Object.values(legs).forEach(({ bones }, leg) => {
      solvers[leg](cycle).forEach((value, b) => key(bones[b], 'rotate', time, round(value)));
    });
  }
  return [...keys.values()];
}
