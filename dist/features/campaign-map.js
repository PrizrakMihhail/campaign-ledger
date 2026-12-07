'use strict';

const renderCampaignMap = (() => {
  const landMarks = {
    coast: [
      'M-23 0q5-4 10-1t9-1 9 0 11-2 8 0M-19 5q6-3 12 0t11 0 11-1 7 0M-11 10q5-2 10 0t9-1',
      'M-20-4l4-3 5 1 4-4m3 5 5-2 5 1 6-5 5 2',
    ],
    hills: [
      'M-26 8q5-4 11-11 4-5 9 0L2 5M-9 5Q-4 2 4-9q4-5 9 1 5 8 12 13M6 5q4-1 8-2 5-1 9 3',
      'M-17 3l4-2m-6 5 8-3m10-2 6-4m-3 7 6-5m-2 6 4-3M-23 11h7m30-1h5',
    ],
    woods: [
      'M-25 7l4-5h-3l5-6 3-5 3 5 5 6h-3l4 5zm8 0v4M6 5l5-5H8l6-8 3-5 3 5 5 8h-3l4 5zm11 0v5',
      'M-2 11V4m-1 1c-5 1-9-3-7-7 0-3 4-4 6-4 1-4 6-4 8-1 6 1 7 5 4 8 1 4-5 6-8 4',
    ],
    crags: [
      'M-28 9l9-9 4-9 7 7M-13 8l7-10 7-14 8 12 5 5 8 7M10-3l7-6 6 10 5 6M-6-2l5-1 3 3 7-4',
      'M-12-5l-4 8-5 4m21-18-3 8-7 11m14-5 4 6m-2-10 8 9m2-13 3 6 5 6',
    ],
    fields: [
      'M-25 4Q-16-2-4 2T24 1M-22 8q12-5 24-2t19-1M-14 11q9-3 26-2M-18 1v-5m0 4-3-3m3 2 3-4',
      'M-6 0v-7m0 4-3-3m3 1 3-5M6 2v-6m0 4-3-3m3 1 3-4M18 1v-6m0 4-3-3m3 1 3-4',
    ],
    marsh: [
      'M-24 7q8-3 15-1t20-1 13 0M-12 11q7-3 14-1t15-1M-15 5q-1-8-5-10m5 9v-9m0 9 4-7M1 4v-11m0 9q-1-5-5-6m5 8 5-7M16 5q0-6 3-9m-3 8-3-7m3 8 6-7',
      'M-21 2h3m8 0h4m12 0h5m6 8h5',
    ],
    ruins: [
      'M-23 9h46M-17 8v-19h5v4l5 2 3-2V8M1 8V-4l4-1v-5h6v-3h5V8M-8 8V3q4-7 8 0v5',
      'M-16-3h4m-4 5h7m-6 4h3m18-9h8m-7 5h9M9-9v3m5 8v4m-5-2v4',
    ],
  };
  const keep = [
    'M-24 10h48M-20 9v-15l-2-2v-5h4v3h4v-3h4v5l-2 2V9M12 9v-15l-2-2v-5h4v3h4v-3h4v5l-2 2V9M-12-3h5v-4h3v4h8v-4h3v4h5M-6 9V3q6-8 12 0v6',
    'M-16-5v5m32-5v5M-18 3h4m28 0h4M0-8v-17m0 1q5-3 11 0l-4 3 4 3q-6-3-11 0',
  ];

  function pointList(points) {
    return points.filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite));
  }

  function inkedEdge([x, y], [toX, toY]) {
    const middleX = (x + toX) / 2;
    const middleY = (y + toY) / 2;
    // Both provinces use the same bend when they draw a common edge in opposite directions.
    const direction = x < toX || (x === toX && y < toY) ? 1 : -1;
    const bend = Math.sin(middleX * .27 + middleY * .13) * .2 * direction;
    const controlX = middleX - (toY - y) * bend;
    const controlY = middleY + (toX - x) * bend;
    return `Q${controlX.toFixed(1)} ${controlY.toFixed(1)} ${toX} ${toY}`;
  }

  function provinceOutline(points) {
    if (!points.length) return '';
    const edges = points.map((point, index) => inkedEdge(point, points[(index + 1) % points.length]));
    return `M${points[0].join(',')}${edges.join('')}Z`;
  }

  function mapLines(provinces) {
    const segments = new Map();
    for (const { points } of provinces) {
      points.forEach((point, index) => {
        const from = point.join(',');
        const next = points[(index + 1) % points.length];
        const to = next.join(',');
        const key = from < to ? `${from} ${to}` : `${to} ${from}`;
        const segment = segments.get(key);
        if (segment) segment.shared = true;
        else segments.set(key, { path: `M${from}${inkedEdge(point, next)}`, shared: false });
      });
    }
    const coast = [];
    const borders = [];
    for (const { path, shared } of segments.values()) (shared ? borders : coast).push(path);
    return { coast: coast.join(''), borders: borders.join('') };
  }

  function label(name, x, y) {
    const characters = [...name];
    const line = (letters, baseline) => {
      const fit = letters.length > 13 ? ' textLength="79" lengthAdjust="spacingAndGlyphs"' : '';
      return `<tspan x="${x}" y="${baseline}"${fit}>${escape(letters.join(''))}</tspan>`;
    };
    if (characters.length <= 16) return line(characters, y);
    const split = characters.lastIndexOf(' ', 16);
    if (split < 6) return line([...characters.slice(0, 15), '…'], y);
    const remaining = characters.slice(split + 1);
    return line(characters.slice(0, split), y - 4) + line(remaining.length <= 16 ? remaining : [...remaining.slice(0, 15), '…'], y + 7);
  }

  function provinceRegion(province, canEdit, canInspectGames) {
    const { id, name, kingdom, owner, color, faction, terrain, center, points, battles } = province;
    const [x, y] = center;
    const boundary = provinceOutline(points);
    const [outline, detail] = kingdom ? keep : Object.hasOwn(landMarks, terrain) ? landMarks[terrain] : landMarks.fields;
    const description = [name, kingdom && 'Starting kingdom', owner || 'Unclaimed', faction,
      battles && `${battles} ${battles === 1 ? 'battle' : 'battles'}`, ...province.buildings].filter(Boolean).join(' · ');
    const action = canEdit ? 'campaign-edit-province' : canInspectGames && battles ? 'campaign-province-battles' : '';
    const border = owner ? `<path class="campaign-map-ownership-keyline" d="${boundary}"/>
      <path class="campaign-map-ownership" d="${boundary}" style="--province-owner:${color}"/>` : '';
    const logo = factionLogo(faction);
    const marker = logo ? `<g class="campaign-map-faction" transform="translate(${x} ${y - 8})" style="--province-owner:${color}" aria-hidden="true">
        <circle r="15"/><image href="${logo}" x="-11" y="-11" width="22" height="22"/>
      </g>` : `<g class="campaign-map-landmark" transform="translate(${x} ${y - 8})" aria-hidden="true">
        <path d="${outline}"/><path class="campaign-map-landmark-detail" d="${detail}"/>
      </g>`;
    const battleMarker = battles ? `<g class="campaign-map-battle-marker" transform="translate(${x + 25} ${y - 19})" aria-hidden="true">
      <circle r="8"/><path d="m-4-4 8 8m-8 0 8-8M-5 1l4 4m2-4 4 4"/></g>` : '';
    return `<g class="campaign-map-region${kingdom ? ' kingdom' : ''}${action ? ' editable' : ''}"${action ? ` data-action="${action}" data-id="${escape(id)}"` : ''}><title>${escape(description)}</title>
      <path class="campaign-map-ground" data-terrain="${escape(terrain)}" d="${boundary}"/>
      ${border}${marker}${battleMarker}
      <text class="campaign-map-label" x="${x}" y="${y + 18}">${label(name, x, y + 18)}</text></g>`;
  }

  function mapDefinitions() {
    return `<defs>
      <radialGradient id="campaign-map-paper" cx="47%" cy="36%" r="74%">
        <stop offset="0" class="campaign-map-paper-light"/><stop offset=".68" class="campaign-map-paper-middle"/><stop offset="1" class="campaign-map-paper-edge"/>
      </radialGradient>
      <radialGradient id="campaign-map-vignette" cx="50%" cy="48%" r="64%">
        <stop offset=".59" stop-color="#55351d" stop-opacity="0"/><stop offset="1" stop-color="#55351d" stop-opacity=".24"/>
      </radialGradient>
      <filter id="campaign-map-grain-filter" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".56" numOctaves="3" seed="37" stitchTiles="stitch"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
      <pattern id="campaign-map-grain" width="160" height="160" patternUnits="userSpaceOnUse">
        <rect width="160" height="160" filter="url(#campaign-map-grain-filter)"/>
      </pattern>
      <pattern id="campaign-map-waves" width="139" height="72" patternUnits="userSpaceOnUse">
        <path class="campaign-map-wave" d="M7 17q4-3 8 0t8 0 8 0m-19 5q4-3 8 0t8 0M79 14q4-3 8 0t8 0m-3 37q4-3 8 0t8 0 8 0 8 0m-25 5q4-3 8 0t8 0M31 58q4-3 8 0t8 0"/>
      </pattern>
    </defs>`;
  }

  function atlasFrame(width, height) {
    const corner = 'M0 24V0h24M4 17V4h13M0 13c6-1 12-7 13-13M5 18q3-10 13-13m-8 8 7 1-3-7z';
    const positions = [[17, 17, 1, 1], [width - 17, 17, -1, 1],
      [17, height - 17, 1, -1], [width - 17, height - 17, -1, -1]];
    return `<g class="campaign-map-frame" aria-hidden="true">
      <rect x="9" y="9" width="${width - 18}" height="${height - 18}"/>
      <rect x="13" y="13" width="${width - 26}" height="${height - 26}" class="campaign-map-frame-inner"/>
      ${positions.map(([x, y, sx, sy]) => `<path d="${corner}" transform="translate(${x} ${y}) scale(${sx} ${sy})"/>`).join('')}
    </g>`;
  }

  function cartouche(name, width) {
    const characters = [...name];
    const limit = Math.floor(Math.min(width - 86, 364) / 8);
    const caption = characters.length > limit ? `${characters.slice(0, limit - 1).join('')}…` : name;
    const half = Math.max(65, Math.min(205, [...caption].length * 4.6 + 25));
    const tail = 'M4-9h-18l5 8-5 8H5l6-4-7-3z';
    return `<g class="campaign-map-cartouche" transform="translate(${width / 2} 39)" aria-hidden="true">
      <path d="${tail}" transform="translate(${-half} 4)"/><path d="${tail}" transform="translate(${half} 4) scale(-1 1)"/>
      <path d="M${-half} -12Q0-17 ${half} -12V12Q0 7 ${-half} 12Z"/>
      <path class="campaign-map-cartouche-rule" d="M${-half + 4} -9Q0-14 ${half - 4} -9M${-half + 4} 9Q0 4 ${half - 4} 9"/>
      <text y="3">${escape(caption)}</text>
    </g>`;
  }

  function compassRose(x, y) {
    return `<g class="campaign-map-compass" transform="translate(${x} ${y})" aria-hidden="true">
      <circle r="19"/><circle r="15" class="campaign-map-compass-inner"/>
      <path d="M0-25 4-5 18-16 6-3 23 0 6 4 17 17 4 6 0 23-4 6-17 17-6 4-23 0-6-3-18-16-4-5Z"/>
      <path class="campaign-map-compass-ink" d="M0-25 4-5 0 0ZM23 0 6 4 0 0ZM0 23-4 6 0 0ZM-23 0-6-3 0 0Z"/>
      <circle r="2"/><text y="-29">N</text>
    </g>`;
  }

  function provinceDirectory(provinces, canEdit, canConquer, canInspectGames) {
    const names = new Map(provinces.map(province => [province.id, province.name]));
    const rows = [...provinces].sort((a, b) => a.name.localeCompare(b.name)).map(province => {
      const { id, name, kingdom, owner, ownerId, color, terrain, neighbors, battles } = province;
      const mark = owner ? `<span class="campaign-map-color" style="--province-owner:${color}" aria-hidden="true"></span>` : '';
      const ground = Object.hasOwn(CampaignMap.terrain, terrain) ? CampaignMap.terrain[terrain] : '';
      const summary = [kingdom ? 'Starting kingdom' : '', ground,
        battles && `${fmt(battles)} ${battles === 1 ? 'battle' : 'battles'}`, ...province.buildings].filter(Boolean).join(' · ');
      const borders = neighbors.map(neighbor => names.get(neighbor)).filter(Boolean).join(', ');
      const actions = (canEdit ? button('Edit province', 'campaign-edit-province', { id, title: `Edit ${name}` }) : '') +
        (canConquer && !ownerId ? button('Conquer province', 'campaign-conquer-province', { id, title: `Conquer ${name}` }) : '') +
        (canInspectGames && battles ? button('View battles', 'campaign-province-battles', { id, title: `View battles at ${name}` }) : '');
      return `<li class="campaign-map-directory-row"><div><h3>${escape(name)}</h3><p class="meta campaign-map-directory-owner">${mark}${escape(owner || 'Unclaimed')}${summary ? ` · ${escape(summary)}` : ''}</p>${borders ? `<p class="meta">Borders ${escape(borders)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</li>`;
    }).join('');
    return `<details class="campaign-map-directory"${canConquer ? ' open' : ''}><summary>Provinces (${fmt(provinces.length)})</summary><ul>${rows}</ul></details>`;
  }

  return ({ settings, mapStyle, provinces, members, games, buildings, canEdit, canConquer, canInspectGames = false }) => {
    if (!provinces.length) return empty('No campaign map', '');
    const owners = new Map(members.map(member => [member.id, member]));
    const gamesByProvince = Map.groupBy(games?.provinceBattles ?? [], game => game.provinceId);
    const buildingsByProvince = Map.groupBy(CampaignAddons.buildingsEnabled(settings) ? buildings ?? [] : [], building => building.provinceId);
    const regions = provinces.map(province => {
      const points = pointList(province.points);
      const center = pointList([province.center])[0] ?? [0, 1].map(axis => Math.round(points.reduce((sum, point) => sum + point[axis], 0) / points.length));
      const member = owners.get(province.ownerId);
      const activeWarband = member?.armies.find(warband => warband.active);
      const color = Ledger.validColor(activeWarband?.color);
      return { ...province, points, center, color, faction: activeWarband?.faction,
        buildings: (buildingsByProvince.get(province.id) ?? []).map(building => CampaignEconomy.buildings[building.kind]?.name).filter(Boolean),
        owner: province.ownerId ? member?.name || 'Campaign member' : '', battles: gamesByProvince.get(province.id)?.length ?? 0 };
    });
    const { theme } = mapStyle;
    const width = Number(mapStyle.width) + 32;
    const height = Number(mapStyle.height) + 61;
    const themeLabel = CampaignMap.themeLabel(theme);
    const regionName = mapStyle.worldName?.trim() || settings?.location?.trim() || themeLabel;
    const kingdoms = provinces.filter(province => province.kingdom);
    const available = CampaignMap.freeKingdoms(provinces);
    const minWidth = Math.round(width * .86);
    const maxWidth = Math.max(580, Math.round(width * 1.55));
    const { coast, borders } = mapLines(regions);
    return `<div class="campaign-map" data-map-theme="${escape(theme)}">
      <div class="campaign-map-caption"><p class="meta">${escape(themeLabel)} · ${fmt(provinces.length)} provinces · ${fmt(available)} of ${fmt(kingdoms.length)} starting kingdoms free</p>
        ${canEdit ? '<p class="meta">Select a province to edit.</p>' : ''}
        ${gamesByProvince.size ? '<p class="meta">Crossed swords mark provinces with battles.</p>' : ''}</div>
      <div class="campaign-map-viewport" tabindex="0" role="region" aria-label="Campaign atlas">
        <svg class="campaign-map-atlas" role="img" aria-label="${escape(regionName)} campaign map" viewBox="0 0 ${width} ${height}" style="--map-min-width:${minWidth}px;--map-max-width:${maxWidth}px;--map-aspect:${width / height}">
          ${mapDefinitions()}
          <rect width="100%" height="100%" fill="url(#campaign-map-paper)" aria-hidden="true"/>
          <rect width="100%" height="100%" fill="url(#campaign-map-waves)" aria-hidden="true"/>
          <g transform="translate(16 47)">
            <path class="campaign-map-tide-outer" d="${coast}"/><path class="campaign-map-tide-inner" d="${coast}"/>
            ${regions.map(province => provinceRegion(province, canEdit, canInspectGames)).join('')}
            <path class="campaign-map-coast" d="${coast}"/><path class="campaign-map-borders" d="${borders}"/>
          </g>
          <g class="campaign-map-wash" aria-hidden="true">
            <rect width="100%" height="100%" fill="url(#campaign-map-grain)" class="campaign-map-grain"/>
            <rect width="100%" height="100%" fill="url(#campaign-map-vignette)"/>
          </g>
          ${atlasFrame(width, height)}${cartouche(regionName, width)}${compassRose(width - 54, height - 52)}
        </svg>
      </div>
      ${provinceDirectory(regions, canEdit, canConquer, canInspectGames)}
    </div>`;
  };
})();
