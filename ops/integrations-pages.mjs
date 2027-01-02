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
  // How many ask for no sign-in and no key at all.
  const open = list.filter(e => e.sign_in.every(f => f === 'none')).length;
  // How each is connected: a command-line tool, or an MCP server on your own machine or at the service.
  const cli = list.filter(e => e.mode === 'cli').length;
  const localMcp = list.filter(e => e.mode === 'stdio_mcp').length;
  const hostedMcp = list.filter(e => e.mode === 'remote_mcp').length;
  const mcp = localMcp + hostedMcp;
  if (cli + mcp !== count) throw new Error(`integrations: mode counts (${cli} + ${localMcp} + ${hostedMcp}) do not sum to ${count}`);

  const svg = slug => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[slug]}</svg>`;
  const use = slug => `<svg aria-hidden="true"><use href="{{sprite}}#${slug}"/></svg>`;
  // A short word with a hyphen (Factur-X, plain-text) is never broken at it.
  const whole = s => s.replace(/(?<![\w-])\w{1,10}-\w{1,8}(?![\w-])/g, '<span style="white-space:nowrap">$&</span>');
  const row = (e, mark) => `<li><a class="ig" href="${at(e.slug)}"><span class="ig-ic">${mark(e.slug)}</span><span class="ig-t"><b>${esc(e.name)}</b><span>${whole(esc(e.summary))}</span></span></a></li>`;

  // What an integration is, for the words that depend on it.
  const kind = e => {
    const open = e.sign_in[0] === 'none';
    if (e.sign_in[0] === 'local_permission') return 'mac';
    if (e.mode === 'remote_mcp') return open ? 'remote_open' : 'remote';
    if (!open) return 'signed_in';
    return e.online === 'yes' || online.has(e.slug) ? 'local_open' : 'offline';
  };
  const DATA = {mac: 'macos_local_app', remote: 'remote_mcp_auth', remote_open: 'remote_mcp_public', signed_in: 'local_networked', local_open: 'local_open', offline: 'local_offline'};
  const RUNS = {any_machine: 'any_node', one_machine: 'local_host_only', mac: 'macos_node_only'};

  const words = e => {
    const host = copy.hosts[e.slug] ?? put('{name}’s servers', {name: e.name});
    return {name: e.name, alias: copy.toolAliases[e.slug] ?? '', summary: e.summary, host, Host: host[0].toUpperCase() + host.slice(1), levels: said(e.levels.map(l => label.capabilityTier[l]), 'or'), count};
  };
  // What is true of it at a glance. Its category is in the line over the page and the way to help at its end, so neither is said here.
  const facts = e => {
    const k = kind(e), alias = copy.toolAliases[e.slug], own = copy.factsFor[e.slug] ?? {}, v = words(e);
    return [
      alias && ['Tool', esc(alias)],
      ['Sign-in', esc(copy.setup[e.slug]?.fact ?? [...new Set(e.sign_in.map(f => label.authFlow[f]))].join(', '))],
      ['Runs on', esc(put(label.runtimeMode[e.mode === 'remote_mcp' ? 'remote_mcp' : `${e.mode}_${RUNS[e.runs_on]}`], v))],
      ['Access levels', e.levels.map(l => label.capabilityTier[l]).join(', ')],
      accounts(e) && ['Accounts', copy.setup[e.slug]?.accounts?.fact ?? 'Multiple accounts'],
      ['Platforms', label.platforms[platform(e) ?? 'macos_linux']],
      ['Kept on', own['Kept on'] ?? label.keptOn[k] ?? label.keptOn.hub],
      ['Shared with', esc(own['Shared with'] ?? put(label.sharedWith[k], v))],
      ['AI training', 'Never by us'],
    ].filter(Boolean);
  };
  // Open Pill, then what the tool needs before its button is pressed, then the way to it in Settings (its own, where the app shows it
  // under another entry), then the button and what it asks. A sign-in alone gives no project anything, so the last thing said is the
  // project's grant: a step of its own, or the end of the last one where a sixth would be too many. A tool with nothing to sign in to
  // says it in the step that adds it.
  const MOST = 5;
  const steps = e => {
    const [first, go, ...rest] = copy.setupSteps[e.sign_in[0]], own = copy.setup[e.slug]?.steps ?? rest, at = own.findIndex(s => /hoose (?:Connect|Add)\b/.test(s));
    const all = [first, ...own.slice(0, at), copy.setup[e.slug]?.go ?? go, ...own.slice(at)];
    if (e.sign_in[0] !== 'none') all.length < MOST ? all.push(copy.grantStep) : all.push(`${all.pop()} ${copy.grantStep}`);
    return all.map(s => put(s, words(e)));
  };
  // Several accounts are said of what has accounts: Docker and Tailscale keep a profile for each machine, a browser is paired.
  const accounts = e => e.accounts && !['none', 'extension_pair'].includes(e.sign_in[0]);
  // A step as the page shows it: the way to Pill is a link, the place in Settings is what to look for, and so is a name the reader has to
  // find on the service's own page or on a button of Pill's, written **so** in the copy. The HowTo has the same words without the marks.
  const plain = s => s.replaceAll('**', '');
  const step = s => `<li><span>${esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace('Install Pill', '<a href="{{p}}#download">Install Pill</a>').replace(/Settings › Integrations › .+(?=\.$)/, '<b>$&</b>').replace(/\b[Cc]hoose (Connect\b|Add .+?(?=\.|, and enter| and enter))/, m => m.replace(/(?<=hoose ).+/, '<b>$&</b>'))}</span></li>`;
  // What a sign-in alone does not do, for the few that have a lead: what it needs is said before the install, as large as the line on
  // Pill above it, and what it may do and where that goes right after. A link in it, [words](#id), goes to a place on the same page,
  // and a word with a hyphen is never broken at it. The button has the same room over and under it, little enough that all of it is
  // on the first screen of a short laptop and a small phone. That is set here and not in integrations.css, whose hash is in the
  // address every page under /integrations/ asks for it by.
  const lead = e => copy.setup[e.slug]?.lead, ROOM = 'clamp(16px,1.6vw,24px)';
  const says = (s, style = '') => `<p class="ig-pill"${style}>${esc(s).replace(/\w+-\w+/g, '<span style="white-space:nowrap">$&</span>').replace(/\[([^\]]+)\]\((#[\w-]+)\)/g, '<a href="$2">$1</a>').replaceAll('\u00a0', '&nbsp;')}</p>`;
  // A job several tools share, told on the page of each: what goes in, what comes out, what waits for a yes, and which page has the next
  // step of it. It comes after the prompts, in the styles the rest of the page has. A link in it, [words](#id) or
  // [words](/integrations/<slug>/#id), stays on this page or goes to another integration's; any other address is left as it was written.
  // "Read-only" is an access level, and is never broken at its hyphen; no other word is held, so an address with a hyphen stays whole.
  // Its rows stand further from the lead than from each other; that is set here for the reason the room of a lead is.
  const workflow = e => copy.setup[e.slug]?.workflow;
  const linked = s => esc(s).replace(/(?<![\w/#-])[Rr]ead-only(?![\w-])/g, '<span style="white-space:nowrap">$&</span>').replace(/\[([^\]]+)\]\((#[\w-]+|\/integrations\/[a-z0-9-]+\/(?:#[\w-]+)?)\)/g, '<a href="$2">$1</a>').replaceAll('\u00a0', '&nbsp;');
  // What the reader has to have before a sign-in can work, ahead of the install: on a phone the steps that ask for it are a screen or two down.
  const needs = e => copy.setup[e.slug]?.needs;
  const reach = e => {
    const v = words(e), r = copy.reach;
    return [
      // An override stands in for what the plugin says of itself until the two agree.
      [r.does, copy.aboutOverrides[e.slug] ?? e.about ?? copy.aboutFallbacks[e.slug]],
      ['Signing in', put(copy.setup[e.slug]?.access ?? r.signIn[e.sign_in[0] === 'none' && kind(e) !== 'offline' ? 'none_open' : e.sign_in[0]], v)],
      ['Access', put(r.levels[e.levels.length > 1 ? 'many' : e.levels[0] === 'read_only' ? 'read_only' : 'one'], v)],
      accounts(e) && ['Accounts', copy.setup[e.slug]?.accounts?.says ?? r.accounts],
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
  // The one platform a tool works on, where it is not both.
  const platform = e => e.platforms.length === 2 ? undefined : `${e.platforms[0]}_only`;
  const leave = e => put(copy.disconnectFor[e.slug] ?? copy.disconnectCopy[e.leaves === 'remove' ? 'remove' : kind(e) === 'mac' ? 'mac' : e.sign_in[0] === 'none' ? 'open' : 'signed_in'], words(e));
  // For a search result: whole sentences, as many as fit.
  const about = e => {
    const all = put(copy.detailTemplates.description[e.slug] ?? copy.detailTemplates.description[kind(e)], words(e)).split(/(?<=\.) (?=[A-Z])/);
    while (all.length > 1 && all.join(' ').length > 158) all.pop();
    return cut(all.join(' '), 158);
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
    const v = words(e), free = e.sign_in[0] === 'none', c = catOf[e.category], note = by(e), only = platform(e);
    return fill(detail, {
      icon: svg(e.slug), name: esc(e.name), size: size(e), cat: esc(c.label), anchor: c.anchor,
      lede: esc(e.summary + '.'), intro: esc(copy.intro),
      needs: lead(e) ? `\n    ${says(lead(e).beforeInstall)}` : needs(e) ? `\n    <dl class="ig-needs"><dt>You’ll need</dt>${needs(e).map(n => `<dd>${esc(n)}</dd>`).join('')}</dl>` : '', setupId: lead(e) || workflow(e) ? ' id="setup"' : '',
      room: lead(e) ? ` style="padding-top:${ROOM}"` : '',
      then: lead(e) ? `\n      ${says(lead(e).afterInstall, ` style="margin-top:${ROOM}"`)}` : '',
      only: only ? `\n      <p class="ig-only">${copy.platformNote[only]}</p>` : '',
      facts: facts(e).map(([t, d]) => `        <dt>${t}</dt><dd>${d}</dd>`).join('\n'),
      setup: `${free ? 'Use' : 'Open'} ${esc(e.name)} in Pill`,
      steps: steps(e).map(s => '      ' + step(s)).join('\n'),
      askHeading: copy.detailTemplates.askHeading,
      asks: copy.prompts[e.slug].map(a => `      <li>${esc(a)}</li>`).join('\n'),
      workflow: workflow(e) ? `\n\n    <h2 id="release-review">${esc(workflow(e).heading)}</h2>\n    <p>${linked(workflow(e).lead)}</p>\n    <dl class="doc-qa" style="margin-top:24px">\n${workflow(e).rows.map(([t, d]) => `      <dt>${esc(t)}</dt><dd>${linked(d)}</dd>`).join('\n')}\n    </dl>` : '',
      reach: qa(reach(e)),
      instead: e.instead ? `\n    <div class="doc-note"><p>${esc(e.instead.says)} <a href="${at(e.instead.slug)}">${esc(e.instead.name)}</a>.</p></div>` : '',
      data: qa((copy.whereDataGoesFor[e.slug] ?? copy.whereDataGoes[DATA[kind(e)]]).map(r => [r.term, put(r.detail, v)])),
      leaving: e.leaves === 'remove' ? 'Remove it any time' : 'Disconnect any time',
      disconnect: esc(leave(e)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/Settings › Integrations › .+?(?= and choose|\. The last)/, '<b>$&</b>').replace('System Settings › Privacy &amp; Security', '<b>$&</b>'),
      related: near(e).map(x => '      ' + row(x, svg)).join('\n'),
      fine: note ? `\n    <p class="fine">${esc(note)}</p>` : '',
    });
  };

  // The directory. Its picture is one mark for each integration, in the order the list below has them.
  const SHOWN = 'github', first = manifest.integrations.find(e => e.slug === SHOWN) ?? list[0];
  const index = list.map(e => ({s: e.slug, ...(copy.searchFirst[e.slug] ? {f: copy.searchFirst[e.slug]} : {}), a: [copy.toolAliases[e.slug], ...(copy.searchTerms[e.slug] ?? [])].filter(Boolean).join(', '), k: [catOf[e.category].label, copy.setup[e.slug]?.fact ?? label.authFlow[e.sign_in[0]]].join(' '), p: copy.prompts[e.slug]}));
  const hubBody = fill(hub, {
    h1: copy.hub.h1, lede: esc(put(copy.hub.lede, {count})), count: String(count),
    cli: String(cli), localMcp: String(localMcp), hostedMcp: String(hostedMcp), mcp: String(mcp),
    facts: copy.hub.facts.map(f => `      <dt>${f.label}</dt><dd>${put(f.value, {count, open, cli, localMcp, hostedMcp, mcp})}</dd>`).join('\n'),
    wall: cats.map(c => c.of.map(e => `<a href="${at(e.slug)}" tabindex="-1" data-s="${e.slug}"${e === first ? ' class="lit"' : ''}>${use(e.slug)}</a>`).join('')).join('\n      '),
    shownIcon: use(first.slug), shownName: esc(first.name), shownAsk: esc(copy.prompts[first.slug][0]),
    cats: cats.map(c => `        <li><a href="#${c.anchor}" data-c="${c.anchor}">${esc(c.label)}<span>${c.of.length}</span></a></li>`).join('\n'),
    list: cats.map(c => `      <section class="ig-cat" id="${c.anchor}" aria-labelledby="${c.anchor}-title">
        <h2 id="${c.anchor}-title">${esc(c.label)}</h2>
        <p>${esc(c.intro)}</p>
${c.subs.map(s => `${s.label ? `        <h3>${esc(s.label)}</h3>\n` : ''}        <ul class="ig-list">\n${s.of.map(e => '          ' + row(e, use)).join('\n')}\n        </ul>`).join('\n')}
      </section>`).join('\n'),
  });

  const pages = [
    {key: 'integrations', file: 'integrations/index.html', title: put(copy.hub.title, {count}), crumb: CRUMB, desc: put(copy.hub.description, {count}), analytics: true, ig: 'hub', body: hubBody, items: list.map(e => ({name: e.name, slug: e.slug}))},
    ...list.map(e => ({
      key: `integrations/${e.slug}`, file: `integrations/${e.slug}/index.html`, title: title(e), crumb: e.name,
      desc: about(e), analytics: true, ig: 'detail', body: page(e), steps: steps(e).map(plain), setup: `${e.sign_in[0] === 'none' ? 'Use' : 'Open'} ${e.name} in Pill`,
    })),
  ];
  return {
    pages, count, open, cli, localMcp, hostedMcp, mcp, held: manifest.held,
    // One drawing of every mark, for the page that shows them all. The pages of one integration carry their own few.
    sprite: `<svg xmlns="http://www.w3.org/2000/svg">\n${list.map(e => `<symbol id="${e.slug}" viewBox="0 0 24 24">${icons[e.slug]}</symbol>`).join('\n')}\n</svg>\n`,
    index: JSON.stringify(index) + '\n',
    llms: cats.map(c => `### ${c.label}\n\n${c.of.map(e => `- [${e.name}](https://pill.dev${at(e.slug)}): ${e.summary}`).join('\n')}`).join('\n\n'),
  };
}
