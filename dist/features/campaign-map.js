'use strict';

const renderCampaignMap = (() => {
  const landMarks = {
    coast: 'M-17 1q4-3 8 0t8 0t8 0t8 0M-12 6q4-3 8 0t8 0t8 0',
    hills: 'M-20 8q9-15 19 0m-6-4q8-11 17 4m-5-3q7-8 15 3',
    woods: 'M-21 7h12l-6-11zM-8 3H8L0-12zM9 7h12l-6-11zM-15 7v4M0 3v7M15 7v4',
    crags: 'M-21 9l9-13 6 8M-10 9 2-12 16 9M12 3l5-7 7 13M-2-5l4 4 3-3',
    fields: 'M-19 6h9m6 0h8m6 0h9M-14 1h8m5 0h5m5 0h6M-5-4h10',
    marsh: 'M-20 8h13m3 0H7m4 0h9M-15 5l-3-7m3 7 2-5M4 5V-5m0 8 4-5M15 5l-1-5',
    ruins: 'M-20 9h40M-15 9V-7h4v4l4 2V9m8 0V-1l4 1 4-3v-6h5V9M-3 9V4l3-3 3 3v5',
  };

  function pointList(points) {
    return points.filter(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite));
  }

  function coastPath(provinces) {
    const segments = new Map();
    for (const { points } of provinces) {
      points.forEach((point, index) => {
        const from = point.join(',');
        const to = points[(index + 1) % points.length].join(',');
        const key = from < to ? `${from} ${to}` : `${to} ${from}`;
        if (segments.has(key)) segments.delete(key);
        else segments.set(key, `M${from}L${to}`);
      });
    }
    return [...segments.values()].join('');
  }

  function label(name, x, y) {
    const characters = [...name];
    if (characters.length <= 16) return escape(name);
    const split = characters.lastIndexOf(' ', 16);
    if (split < 6) return `${escape(characters.slice(0, 15).join(''))}…`;
    const first = escape(characters.slice(0, split).join(''));
    const remaining = characters.slice(split + 1);
    const second = remaining.length <= 16 ? remaining.join('') : `${remaining.slice(0, 15).join('')}…`;
    return `<tspan x="${x}" y="${y - 4}">${first}</tspan><tspan x="${x}" y="${y + 6}">${escape(second)}</tspan>`;
  }

  function provinceRegion(province, canEdit) {
    const { id, name, kingdom, owner, color, terrain, center, points } = province;
    const [x, y] = center;
    const coordinates = points.map(value => value.join(',')).join(' ');
    const mark = kingdom ? 'M0-12 10-7V3c0 3-4 7-10 10-6-3-10-7-10-10V-7zM-4 0l3 3 5-6' : (Object.hasOwn(landMarks, terrain) ? landMarks[terrain] : landMarks.fields);
    const description = `${name}${kingdom ? ' · Starting kingdom' : ''} · ${owner || 'Unclaimed'}`;
    const action = canEdit ? ` data-action="campaign-edit-province" data-id="${escape(id)}"` : '';
    const border = owner ? `<polygon class="campaign-map-ownership" points="${coordinates}" style="--province-owner:${color}"/>` : '';
    return `<g class="campaign-map-region${canEdit ? ' editable' : ''}"${action}><title>${escape(description)}</title>
      <polygon class="campaign-map-ground" data-terrain="${escape(terrain)}" points="${coordinates}"/>
      ${border}<path class="campaign-map-landmark" d="${mark}" transform="translate(${x} ${y - 9})"/>
      <text class="campaign-map-label" x="${x}" y="${y + 15}">${label(name, x, y + 15)}</text></g>`;
  }

  function provinceDirectory(provinces, canEdit, canConquer) {
    const names = new Map(provinces.map(province => [province.id, province.name]));
    const rows = [...provinces].sort((a, b) => a.name.localeCompare(b.name)).map(province => {
      const { id, name, kingdom, owner, ownerId, color, terrain, neighbors } = province;
      const mark = owner ? `<span class="campaign-map-color" style="--province-owner:${color}" aria-hidden="true"></span>` : '';
      const ground = Object.hasOwn(CampaignMap.terrain, terrain) ? CampaignMap.terrain[terrain] : '';
      const summary = [kingdom ? 'Starting kingdom' : '', ground].filter(Boolean).join(' · ');
      const borders = neighbors.map(neighbor => names.get(neighbor)).filter(Boolean).join(', ');
      const actions = `${canEdit ? button('Edit province', 'campaign-edit-province', { id, title: `Edit ${name}` }) : ''}${canConquer && !ownerId ? button('Conquer province', 'campaign-conquer-province', { id, title: `Conquer ${name}` }) : ''}`;
      return `<li class="campaign-map-directory-row"><div><h3>${escape(name)}</h3><p class="meta campaign-map-directory-owner">${mark}${escape(owner || 'Unclaimed')}${summary ? ` · ${escape(summary)}` : ''}</p>${borders ? `<p class="meta">Borders ${escape(borders)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</li>`;
    }).join('');
    return `<details class="campaign-map-directory"${canConquer ? ' open' : ''}><summary>Provinces (${fmt(provinces.length)})</summary><ul>${rows}</ul></details>`;
  }

  return ({ mapStyle, provinces, members, canEdit, canConquer }) => {
    if (!provinces.length) return empty('No campaign map', '');
    const owners = new Map(members.map(member => [member.id, member]));
    const regions = provinces.map(province => {
      const points = pointList(province.points);
      const center = pointList([province.center])[0] ?? [0, 1].map(axis => Math.round(points.reduce((sum, point) => sum + point[axis], 0) / points.length));
      const member = owners.get(province.ownerId);
      const color = Ledger.validColor(member?.armies.find(warband => warband.active)?.color);
      return { ...province, points, center, color, owner: province.ownerId ? member?.name || 'Campaign member' : '' };
    });
    const { theme, width, height } = mapStyle;
    const themeLabel = CampaignMap.themeLabel(theme);
    const kingdoms = provinces.filter(province => province.kingdom);
    const available = kingdoms.filter(province => !province.ownerId).length;
    const minWidth = Math.round(Number(width) * .85);
    const coast = coastPath(regions);
    return `<div class="campaign-map" data-map-theme="${escape(theme)}">
      <div class="campaign-map-caption"><p class="meta">${escape(themeLabel)} · ${fmt(provinces.length)} provinces · ${fmt(available)} of ${fmt(kingdoms.length)} starting kingdoms free</p>${canEdit ? '<p class="meta">Select a province to edit.</p>' : ''}</div>
      <div class="campaign-map-viewport" tabindex="0" role="region" aria-label="Campaign atlas">
        <svg class="campaign-map-atlas" role="img" aria-label="${escape(themeLabel)} campaign map" viewBox="0 0 ${Number(width)} ${Number(height)}" style="--map-min-width:${minWidth}px">
          <defs><pattern id="campaign-map-waves" width="43" height="39" patternUnits="userSpaceOnUse"><path d="M6 17q3-3 6 0t6 0m5 12q3-3 6 0t6 0" class="campaign-map-watermark"/></pattern></defs>
          <rect width="100%" height="100%" fill="url(#campaign-map-waves)"/>
          <rect class="campaign-map-frame" x="7" y="7" width="${Number(width) - 14}" height="${Number(height) - 14}" rx="3"/>
          <path class="campaign-map-shore" d="${coast}"/><path class="campaign-map-coast" d="${coast}"/>
          ${regions.map(province => provinceRegion(province, canEdit)).join('')}
          <g class="campaign-map-compass" transform="translate(27 37)"><text x="0" y="-16">N</text><circle r="8"/><path d="M0-12 3 0 0 12-3 0ZM-11 0H11"/></g>
        </svg>
      </div>
      ${provinceDirectory(regions, canEdit, canConquer)}
    </div>`;
  };
})();
