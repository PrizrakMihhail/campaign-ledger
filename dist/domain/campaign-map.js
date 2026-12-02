'use strict';

const CampaignMap = (() => {
  const maxPlayers = 32;
  const directions = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const corners = [[0, -54], [46, -27], [46, 27], [0, 54], [-46, 27], [-46, -27]];
  const terrain = { hills: 'Hills', woods: 'Woodland', fields: 'Plains', crags: 'Mountains', marsh: 'Marsh', coast: 'Coast', ruins: 'Ruins' };
  const themes = {
    'old-world': {
      label: 'Old World', grounds: ['fields', 'fields', 'woods', 'woods', 'hills', 'crags', 'marsh', 'ruins'], shore: 'coast',
      stems: ['Alder', 'Barrow', 'Black', 'Bramble', 'Copper', 'Crow', 'Dun', 'Elder', 'Fen', 'Grey', 'Harrow', 'Hawthorn', 'Iron', 'Oak', 'Raven', 'Red', 'Thorn', 'White'],
      endings: ['briar', 'brook', 'cross', 'dale', 'ford', 'gate', 'haven', 'heath', 'holt', 'march', 'mere', 'moor', 'ridge', 'watch', 'wick', 'wood'],
    },
    'ravaged-coast': {
      label: 'Ravaged Coast', grounds: ['crags', 'hills', 'fields', 'ruins', 'ruins', 'marsh', 'coast'], shore: 'coast',
      stems: ['Ash', 'Basalt', 'Brine', 'Cinder', 'Ember', 'Flint', 'Ghost', 'Glass', 'Gull', 'Obsidian', 'Rust', 'Salt', 'Scoria', 'Sear', 'Shard', 'Smoky', 'Soot', 'Storm'],
      endings: ['bar', 'break', 'cairn', 'cliff', 'cove', 'fall', 'gorge', 'haven', 'point', 'reach', 'rift', 'scar', 'shoal', 'strand', 'watch', 'wrack'],
    },
    'blighted-wilds': {
      label: 'Blighted Wilds', grounds: ['woods', 'woods', 'woods', 'marsh', 'marsh', 'hills', 'fields', 'ruins'], shore: 'marsh',
      stems: ['Bane', 'Black', 'Blood', 'Briar', 'Dusky', 'Fell', 'Fox', 'Gloom', 'Hag', 'Ivy', 'Mire', 'Moss', 'Nettle', 'Rot', 'Shadow', 'Thorn', 'Troll', 'Wraith'],
      endings: ['bark', 'bog', 'brake', 'fen', 'grove', 'hollow', 'mere', 'pool', 'root', 'run', 'shade', 'spring', 'tangle', 'thicket', 'vale', 'wood'],
    },
    grymmpeaks: {
      label: 'Grymmpeaks', grounds: ['crags', 'crags', 'hills', 'hills', 'fields', 'woods', 'ruins'], shore: 'crags',
      stems: ['Anvil', 'Blue', 'Bronze', 'Cloud', 'Crystal', 'Deep', 'Frost', 'Gold', 'Granite', 'Iron', 'Lead', 'Shale', 'Silver', 'Slate', 'Snow', 'Star', 'Steel', 'Thunder'],
      endings: ['cairn', 'cleft', 'fall', 'forge', 'gate', 'hall', 'hold', 'ledge', 'mark', 'pass', 'peak', 'reach', 'rise', 'spire', 'vale', 'watch'],
    },
  };
  const packThemes = new Map([['Ravaged Coast', 'ravaged-coast'], ['Blighted Wilds', 'blighted-wilds'], ['The Grymmpeaks', 'grymmpeaks']]);
  const coordinate = (q, r) => `${q},${r}`;

  function randomFrom(seed) {
    let value = seed >>> 0;
    return () => {
      value = (value + 0x6d2b79f5) >>> 0;
      let next = Math.imul(value ^ (value >>> 15), value | 1);
      next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
      return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffled(items, random) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const position = Math.floor(random() * (i + 1));
      [result[i], result[position]] = [result[position], result[i]];
    }
    return result;
  }

  function regionBlocks(count, random) {
    const blocks = [[0, 0]];
    const used = new Set([coordinate(0, 0)]);
    const frontier = new Map();
    while (blocks.length < count) {
      const [q, r] = blocks.at(-1);
      for (const [dq, dr] of directions) {
        const x = q + dq;
        const y = r + dr;
        const key = coordinate(x, y);
        if (used.has(key) || frontier.has(key)) continue;
        const distance = (x + y / 2) ** 2 + (y * .98) ** 2;
        frontier.set(key, { point: [x, y], weight: distance * (.64 + random() * .82) });
      }
      const selected = [...frontier.values()].sort((a, b) => a.weight - b.weight)[0];
      const key = coordinate(...selected.point);
      blocks.push(selected.point);
      frontier.delete(key);
      used.add(key);
    }
    return blocks;
  }

  function sharedGeometry(random) {
    const vertices = new Map();
    const edges = new Map();
    const jitter = amount => Math.round((random() * 2 - 1) * amount);
    const vertex = (key, [x, y]) => {
      if (!vertices.has(key)) vertices.set(key, [x + jitter(8), y + jitter(8)]);
      return vertices.get(key);
    };
    return (start, end) => {
      const startKey = coordinate(...start);
      const endKey = coordinate(...end);
      const forward = startKey < endKey;
      const key = forward ? `${startKey}:${endKey}` : `${endKey}:${startKey}`;
      if (!edges.has(key)) {
        const [a, b] = forward ? [vertex(startKey, start), vertex(endKey, end)] : [vertex(endKey, end), vertex(startKey, start)];
        const points = [a];
        for (const fraction of [.33, .67]) {
          points.push(a.map((value, index) => Math.round(value + (b[index] - value) * fraction) + jitter(5)));
        }
        points.push(b);
        edges.set(key, points);
      }
      const points = edges.get(key);
      return (forward ? points : [...points].reverse()).slice(0, -1);
    };
  }

  function generate(startingPlayers, pack, seed = Math.floor(Math.random() * 4294967296)) {
    if (!Number.isInteger(startingPlayers) || startingPlayers < 1 || startingPlayers > maxPlayers) {
      throw new Error(`Starting players must be between 1 and ${maxPlayers}.`);
    }
    const random = randomFrom(seed);
    const themeKey = packThemes.get(pack) ?? 'old-world';
    const theme = themes[themeKey];
    const names = shuffled(theme.stems.flatMap(stem => theme.endings.map(ending => stem + ending)), random);
    const cells = new Map();
    const kingdomOffset = random() < .5 ? 1 : 2;
    for (const [q, r] of regionBlocks(startingPlayers, random)) {
      // One of the two middle cells borders all three other cells in its block.
      // Selecting the same offset for each block also keeps all starting kingdoms apart.
      for (const [index, [dq, dr]] of [[0, 0], [1, 0], [0, 1], [1, 1]].entries()) {
        const x = 2 * q + dq;
        const y = 2 * r + dr;
        const id = cells.size + 1;
        cells.set(coordinate(x, y), { id, q: x, r: y, kingdom: index === kingdomOffset });
      }
    }

    const edge = sharedGeometry(random);
    const provinces = [...cells.values()].map(({ id, q, r, kingdom }) => {
      const center = [92 * q + 46 * r, 81 * r];
      const vertices = corners.map(([x, y]) => [center[0] + x, center[1] + y]);
      const points = vertices.flatMap((point, index) => edge(point, vertices[(index + 1) % vertices.length]));
      const neighbors = directions.map(([dq, dr]) => cells.get(coordinate(q + dq, r + dr))?.id).filter(Boolean);
      const ground = neighbors.length < 6 && random() < .65 ? theme.shore : theme.grounds[Math.floor(random() * theme.grounds.length)];
      return { id, name: names[id - 1], kingdom, ownerId: null, points, neighbors, terrain: ground, center };
    });

    const boundary = provinces.flatMap(province => province.points);
    const xs = boundary.map(point => point[0]);
    const ys = boundary.map(point => point[1]);
    const left = Math.min(...xs) - 42;
    const top = Math.min(...ys) - 42;
    const width = Math.max(...xs) - left + 42;
    const height = Math.max(...ys) - top + 42;
    const translate = ([x, y]) => [x - left, y - top];
    for (const province of provinces) {
      province.points = province.points.map(translate);
      province.center = translate(province.center);
    }
    return { mapStyle: { theme: themeKey, width, height }, provinces };
  }

  return { maxPlayers, generate, terrain, themeLabel: key => Object.hasOwn(themes, key) ? themes[key].label : themes['old-world'].label };
})();
