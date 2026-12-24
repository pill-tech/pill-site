// The pages under /integrations/, made from three data files and two templates. ops/build-flagship.mjs calls this and writes
// what it gives back; nothing here touches the disk, a clock or the network, so the same sources always give the same pages.
//   src/landing/data/integrations-manifest.json   what each integration is (ops/sync-integrations.mjs)
//   src/landing/data/integrations-icons.json      its mark, drawn in light and dark alike (the same)
//   src/landing/data/integrations-copy.json       the words: labels, steps, prompts, where data goes
//   src/landing/pages/integrations/index.html     the directory
//   src/landing/pages/integrations/_detail.html   one integration
// /integrations/quickbooks/ and the two pages under it are written by hand and are not made here.

export const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const CRUMB = 'Integrations';
const HUB = '/integrations/';
const at = slug => `${HUB}${slug}/`;
// "Read-only, Standard or Admin", "A and B".
const said = (list, last) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}`;
// {name} is the integration's; "{name}’s" of a name that ends in s is "SEC Filings’".
const put = (s, v) => s.replace(/\{(\w+)\}(’s)?/g, (all, k, own) => {
  if (v[k] === undefined) throw new Error(`integrations: nothing for {${k}} in "${s}"`);
  return v[k] + (own ? (/s$/.test(v[k]) ? '’' : '’s') : '');
});
// At most `max` characters, cut between words.
const cut = (s, max) => s.length <= max ? s : s.slice(0, max - 1).replace(/[\s,;:]+\S*$/, '') + '…';

// An apostrophe as print sets it, inside a word alone: a quotation or a path keeps its own marks.
const curl = s => s.replace(/([A-Za-z0-9])'(?=[a-z])/g, '$1’');

export function integrations({manifest: given, icons, copy: words_, hub, detail}) {
  const manifest = {...given, integrations: given.integrations.map(e => ({...e, summary: curl(e.summary), ...(e.about ? {about: curl(e.about)} : {})}))};
  const copy = {...words_, prompts: Object.fromEntries(Object.entries(words_.prompts).map(([s, p]) => [s, p.map(curl)]))};
  const online = new Set(copy.onlineTools), label = copy.factsLabels;
  const cats = Object.entries(copy.categories).sort(([, a], [, b]) => a.order - b.order).map(([id, c]) => {
    const of = manifest.integrations.filter(e => e.category === id).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    const subs = Object.entries(c.subcategories).sort(([, a], [, b]) => a.order - b.order)
      .map(([sub, s]) => ({label: s.label, of: of.filter(e => e.subcategory === sub)})).filter(s => s.of.length);
    return {id, label: c.label, anchor: c.anchor, intro: c.intro, subs: subs.length ? subs : [{of}], of: subs.length ? subs.flatMap(s => s.of) : of};
  });
  const catOf = Object.fromEntries(cats.map(c => [c.id, c]));
  const list = cats.flatMap(c => c.of), count = list.length;

  const svg = slug => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[slug]}</svg>`;
  const use = slug => `<svg aria-hidden="true"><use href="{{sprite}}#${slug}"/></svg>`;
  const row = (e, mark) => `<li><a class="ig" href="${at(e.slug)}"><span class="ig-ic">${mark(e.slug)}</span><span class="ig-t"><b>${esc(e.name)}</b><span>${esc(e.summary)}</span></span></a></li>`;

  // What an integration is, for the words that depend on it.
  const kind = e => {
    const open = e.sign_in[0] === 'none';
    if (e.sign_in[0] === 'local_permission') return 'mac';
    if (e.mode === 'remote_mcp') return open ? 'remote_open' : 'remote';
    if (!open) return 'signed_in';
    return e.online === 'yes' || online.has(e.slug) ? 'local_open' : 'offline';
  };
  const DATA = {mac: 'macos_local_app', remote: 'remote_mcp_auth', remote_open: 'remote_mcp_public', signed_in: 'local_networked', local_open: 'local_open', offline: 'local_offline'};
  const DESC = {mac: 'descriptionMac', remote: 'descriptionNetworked', remote_open: 'descriptionRemoteOpen', signed_in: 'descriptionNetworked', local_open: 'descriptionLocalOpen', offline: 'descriptionLocalOffline'};
  const RUNS = {any_machine: 'any_node', one_machine: 'local_host_only', mac: 'macos_node_only'};

  const words = e => {
    const ways = copy.signInWaysFor[e.slug] ?? said(e.sign_in.map(f => copy.signInWays[f]).filter((w, i, all) => w && all.indexOf(w) === i), 'or');
    return {name: e.name, alias: copy.toolAliases[e.slug] ?? '', summary: e.summary, ways, levels: said(e.levels.map(l => label.capabilityTier[l]), 'or'), count};
  };
  const facts = e => {
    const k = kind(e), c = catOf[e.category], alias = copy.toolAliases[e.slug];
    return [
      ['Category', `<a href="${HUB}#${c.anchor}">${esc(c.label)}</a>`],
      alias && ['Tool', esc(alias)],
      ['Sign-in', [...new Set(e.sign_in.map(f => label.authFlow[f]))].join(', ')],
      ['Runs on', label.runtimeMode[e.mode === 'remote_mcp' ? 'remote_mcp' : `${e.mode}_${RUNS[e.runs_on]}`]],
      ['Access levels', e.levels.map(l => label.capabilityTier[l]).join(', ')],
      e.accounts && ['Accounts', 'Multiple accounts'],
      ['Platforms', label.platforms[e.platforms.length === 2 ? 'macos_linux' : `${e.platforms[0]}_only`]],
      ['Your data', label.yourData[k === 'mac' ? 'macos_local_app' : k === 'offline' ? 'local_offline' : 'hub']],
      ['AI training', 'Never by us'],
      ['Help', '<a href="mailto:support@pill.dev">support@pill.dev</a>'],
    ].filter(Boolean);
  };
  const flow = e => e.sign_in.length > 1 ? 'several' : e.sign_in[0];
  const steps = e => copy.setupSteps[flow(e)].map(s => put(s, words(e)));
  // A step as the page shows it: the way to Pill is a link, and the place in Settings is what to look for.
  const step = s => `<li><span>${esc(s).replace('Install Pill', '<a href="{{p}}#download">Install Pill</a>').replace(/Settings › Integrations › .+(?=\.$)/, '<b>$&</b>')}</span></li>`;
  const reach = e => {
    const v = words(e), r = copy.reach;
    return [
      ['Signing in', put(r.signIn[flow(e) === 'none' && kind(e) !== 'offline' ? 'none_open' : flow(e)], v)],
      ['Access', put(r.levels[e.levels.length > 1 ? 'many' : e.levels[0] === 'read_only' ? 'read_only' : 'one'], v)],
      e.accounts && ['Accounts', r.accounts],
      e.mac_permissions && ['macOS permissions', put(r.macPermissions, {permissions: said(e.mac_permissions.map(p => label.osPermissions[p].replace(/ access in .*| in .*/, '')), 'and')})],
    ].filter(Boolean);
  };
  const qa = rows => rows.map(([t, d]) => `      <dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join('\n');
  // Its neighbours: the ones after it in its own group, round to the start, then others of its category. Each page of a group so
  // links to different ones, and every page is linked from about as many.
  const near = e => {
    const c = catOf[e.category], own = (c.subs.find(s => s.of.includes(e)) || c).of;
    const after = all => { const i = all.indexOf(e); return [...all.slice(i + 1), ...all.slice(0, Math.max(i, 0))].filter(x => x !== e); };
    return [...new Set([...after(own), ...after(c.of)])].slice(0, 6);
  };
  const by = e => {
    const a = copy.attributions, alias = copy.toolAliases[e.slug];
    if (a.genericSlugs.includes(e.slug)) return '';
    return a.overrides[e.slug] ?? put(alias ? a.toolTemplate : a.defaultTemplate, words(e));
  };
  const title = e => {
    const t = copy.detailTemplates, v = words(e);
    if (!v.alias || v.alias.toLowerCase() === e.name.toLowerCase()) return put(t.titleDefault, v);
    const long = put(t.titleWithAlias, v);
    return long.length <= 65 ? long : put(t.titleWithAliasShort, v);
  };
  // The size its name is set in: the largest of three (site.css's own, .m, .s) at which "<name> in Pill" takes two lines beside the
  // text. The numbers are the letters a line of each holds.
  const size = e => {
    const lines = max => {
      let n = 1, at = 0;
      for (const w of `${e.name} in Pill`.split(' ')) { if (w.length > max) return 9; if (at && at + 1 + w.length > max) { n++; at = w.length; } else at += (at ? 1 : 0) + w.length; }
      return n;
    };
    return lines(13) <= 2 ? '' : lines(15) <= 2 ? ' m' : ' s';
  };

  const fill = (template, v) => template.replace(/\{\{(\w+)\}\}/g, (all, k) => v[k] ?? all);
  const page = e => {
    const v = words(e), open = e.sign_in[0] === 'none', c = catOf[e.category], note = by(e);
    return fill(detail, {
      icon: svg(e.slug), name: esc(e.name), size: size(e), cat: esc(c.label), anchor: c.anchor,
      lede: esc(`${e.summary}. ${e.about ?? copy.aboutFallbacks[e.slug]}`),
      facts: facts(e).map(([t, d]) => `        <dt>${t}</dt><dd>${d}</dd>`).join('\n'),
      setup: `${open ? 'Use' : 'Open'} ${esc(e.name)} in Pill`,
      steps: steps(e).map(s => '      ' + step(s)).join('\n'),
      askHeading: copy.detailTemplates.askHeading,
      asks: copy.prompts[e.slug].map(a => `      <li>${esc(a)}</li>`).join('\n'),
      reach: qa(reach(e)),
      instead: e.instead ? `\n    <div class="doc-note"><p>${esc(e.instead.says)} <a href="${at(e.instead.slug)}">${esc(e.instead.name)}</a>.</p></div>` : '',
      data: qa((copy.whereDataGoesFor[e.slug] ?? copy.whereDataGoes[DATA[kind(e)]]).map(r => [r.term, put(r.detail, v)])),
      disconnect: esc(put(copy.disconnectCopy[kind(e) === 'mac' ? 'local_permission' : open ? 'none' : 'authenticated'], v)).replace(/Settings › Integrations › .+?(?= and choose)/, '<b>$&</b>').replace('System Settings › Privacy &amp; Security', '<b>$&</b>'),
      related: near(e).map(x => '      ' + row(x, svg)).join('\n'),
      fine: note ? `\n    <p class="fine">${esc(note)}</p>` : '',
    });
  };

  // The directory. Its picture is one mark for each integration, in the order the list below has them.
  const SHOWN = 'github', first = manifest.integrations.find(e => e.slug === SHOWN) ?? list[0];
  const index = list.map(e => ({s: e.slug, k: [copy.toolAliases[e.slug], catOf[e.category].label, ...e.sign_in.map(f => label.authFlow[f])].filter(Boolean).join(' '), p: copy.prompts[e.slug]}));
  const hubBody = fill(hub, {
    h1: copy.hub.h1, lede: esc(put(copy.hub.lede, {count})), count: String(count),
    facts: copy.hub.facts.map(f => `      <dt>${f.label}</dt><dd>${put(f.value, {count})}</dd>`).join('\n'),
    wall: cats.map(c => c.of.map(e => `<a href="${at(e.slug)}" tabindex="-1" data-s="${e.slug}"${e === first ? ' class="lit"' : ''}>${use(e.slug)}</a>`).join('')).join('\n      '),
    shownIcon: use(first.slug), shownName: esc(first.name), shownAsk: esc(copy.prompts[first.slug][0]),
    cats: cats.map(c => `        <li><a href="#${c.anchor}" data-c="${c.anchor}">${esc(c.label)}<span>${c.of.length}</span></a></li>`).join('\n'),
    list: cats.map(c => `      <section class="ig-cat" id="${c.anchor}" aria-labelledby="${c.anchor}-title">
        <h2 id="${c.anchor}-title">${esc(c.label)}</h2>
        <p>${esc(c.intro)}</p>
${c.subs.map(s => `${s.label ? `        <h3>${esc(s.label)}</h3>\n` : ''}        <ul class="ig-list">\n${s.of.map(e => '          ' + row(e, use)).join('\n')}\n        </ul>`).join('\n')}
      </section>`).join('\n'),
  });

  const desc = s => cut(s, 158);
  const pages = [
    {key: 'integrations', file: 'integrations/index.html', title: put(copy.hub.title, {count}), crumb: CRUMB, desc: desc(put(copy.hub.description, {count})), analytics: true, ig: 'hub', body: hubBody, items: list.map(e => ({name: e.name, slug: e.slug}))},
    ...list.map(e => ({
      key: `integrations/${e.slug}`, file: `integrations/${e.slug}/index.html`, title: title(e), crumb: e.name,
      desc: desc(put(copy.detailTemplates[DESC[kind(e)]], words(e))), analytics: true, ig: 'detail', body: page(e), steps: steps(e), setup: `${e.sign_in[0] === 'none' ? 'Use' : 'Open'} ${e.name} in Pill`,
    })),
  ];
  return {
    pages, count, held: manifest.held,
    // One drawing of every mark, for the page that shows them all. The pages of one integration carry their own few.
    sprite: `<svg xmlns="http://www.w3.org/2000/svg">\n${list.map(e => `<symbol id="${e.slug}" viewBox="0 0 24 24">${icons[e.slug]}</symbol>`).join('\n')}\n</svg>\n`,
    index: JSON.stringify(index) + '\n',
    llms: cats.map(c => `### ${c.label}\n\n${c.of.map(e => `- [${e.name}](https://pill.dev${at(e.slug)}): ${e.summary}`).join('\n')}`).join('\n\n'),
  };
}
