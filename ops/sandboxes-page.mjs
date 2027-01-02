// Makes the page at /sandboxes/ from two files: src/landing/pages/sandboxes/index.html (its words and its order) and
// data/benchmarks.json beside it (every time, capability and price). A new round of measurements is a change to the JSON alone.
//   [BENCH:name] and [PRICE:name] in the page are filled from the values below; one with no value stops the build.
//   <!--NAME--> stands for a part drawn from the data: a table, a chart, a list.
// Medians, slowest runs and costs are worked out here from the raw runs and the published rates, never typed in twice.
import {esc} from './integrations-pages.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = iso => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
/** Kept on one line. */
const whole = s => s.replaceAll(' ', '\u00a0');
/** The same for each figure and its unit in a sentence, and a day and its month. */
const units = s => s.replace(/(\d) (?=(?:s|ms|GB|vCPU|January)\b)/g, '$1\u00a0');
/** And for a rate, which a browser would part at its hyphen. Takes escaped text. */
const rates = s => s.replace(/\bGi?B-month\b/g, '<span class="sb-unit">$&</span>');
const sorted = runs => [...runs].sort((a, b) => a - b);
/** The middle run, or halfway between the middle two. */
export const median = runs => { const s = sorted(runs), n = s.length; return (s[Math.ceil(n / 2) - 1] + s[Math.floor(n / 2)]) / 2; };
export const slowest = runs => Math.max(...runs);
export const fastest = runs => Math.min(...runs);
/** Euros an hour when a month's `eur` is spread over `hours`: halves of a cent go up, worked in whole cents. sandboxes.js has the same sum. */
export const spread = (eur, hours) => (Math.round(Math.round(eur * 100) / hours) / 100).toFixed(2);
/** How many runs a set of series has: "5", or "4 to 5" where they differ. A label never says more runs than its figure has. */
const counts = series => { const n = series.map(s => s.length), [a, b] = [Math.min(...n), Math.max(...n)]; return a === b ? `${a}` : `${a} to ${b}`; };
/** 626 -> "0.63". Rounded as a whole number of hundredths, so 595 is 0.60. */
export const seconds = ms => (Math.round(ms / 10) / 100).toFixed(2);
const secs = ms => ms < 1 ? '&lt;1 ms' : ms < 10 ? `${ms} ms` : `${seconds(ms)} s`;
export const usd = n => '$' + n.toFixed(2);
const rate = n => '$' + n.toFixed(n < 0.1 ? 3 : 2);
const HOUR = {hour: 1, second: 3600};
/** What an hour costs, busy or light. A term without `light` is billed the same either way. */
export const hourly = (price, light = false) => price.terms.reduce((sum, t) => sum + (light ? t.light ?? t.qty : t.qty) * t.usd * HOUR[t.per], 0);
/** A month's bill: the hours alone, or with the plan's fee and the credit it gives each month. */
export const monthly = (price, hours, {light = false, plan = false} = {}) => {
  const cost = hours * hourly(price, light);
  return plan ? (price.fee ?? 0) + Math.max(0, cost - (price.credit ?? 0)) : cost;
};
// The scale of the cost bars ends on one of these, so it moves in steps as the hours do. sandboxes.js reads them from the list.
const SCALES = [5, 10, 20, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500];
const scaleFor = most => SCALES.find(s => s >= most) ?? most;

const YES = '<svg class="sb-yes" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.6 4.6L19 7.4"/></svg><span class="vh">Yes</span>';
const NO = '<span class="sb-no" aria-hidden="true"></span><span class="vh">No</span>';

/** `html` is the page as written, `data` the parsed JSON, and `has` says whether a file is among the site's own. Gives the page's <main> and what its
    structured data says. */
export function sandboxes({html, data: D, has = () => true}) {
  const by = Object.fromEntries(D.providers.map(p => [p.id, p]));
  const {local, hub, plugins, pricing} = D, timed = Object.values(plugins.results).filter(r => r.cold), cold = timed.map(r => r.cold), wakes = timed.flatMap(r => r.wake ? [r.wake] : []);
  // The order by speed is a claim of its own, made by hand: one size for all is needed for it and never enough.
  if (plugins.ranked && !plugins.uniform) throw new Error('sandboxes: the plugins are ranked, and their sandboxes are not one size');
  // The film's clock stops at `clock_s`. A median past it is not shown finishing there, so the words beside the film name it and give its time.
  const reel = D.films.find(f => f.clock_s), past = Object.entries(plugins.results).filter(([, r]) => r.cold && median(r.cold) > reel.clock_s * 1000).map(([id, r]) => `${by[id].name}’s median of ${seconds(median(r.cold))} s`).sort();
  const stretch = (m, zone = D.measured.zone) => `${m.from} to ${m.to} ${zone}`;
  const costs = [...D.providers].map(p => monthly(p.price, pricing.hours.default)).sort((a, b) => a - b);
  const server = pricing.server, each = running => (server.eur_month / server.hours_month / running).toFixed(3);
  const first = pricing.hours.default;

  const VALUES = {
    BENCH: {
      date: whole(day(D.measured.date)), date_iso: D.measured.date, window: stretch(D.measured),
      local_runs: counts([local.first_command, local.restart, local.second_command]), hub_runs: counts(hub.targets.map(t => t.trials)), cold_runs: counts(cold), wake_runs: counts(wakes), plugin_window: stretch(plugins.measured), plugin_date: whole(day(plugins.measured.date)),
      even_window: stretch(plugins.even_poll), even_ms: plugins.even_poll.ms, even_runs: counts(Object.values(plugins.even_poll.cold)), rest: plugins.rest_s, release: D.release.version, commit: D.release.commit, api: D.release.plugin_api,
      names: D.providers.map(p => p.name).sort().join(', '), poll_ms: plugins.poll_ms, extra_commands: plugins.extra_commands,
      local_first: seconds(median(local.first_command)), local_first_ms: median(local.first_command), local_machine: local.machine, local_machine_short: local.machine_short, local_build: local.build,
      hub_build: hub.build_label, hub_commit: hub.commit, hub_build_first: hub.build_label[0].toUpperCase() + hub.build_label.slice(1), hub_accuracy: hub.accuracy_s,
      plugin_build: plugins.build, plugin_origin: plugins.origin, plugin_runner: plugins.runner, plugin_runner_first: plugins.runner[0].toUpperCase() + plugins.runner.slice(1), plugin_size: units(plugins.size_label),
      film_grey: units(`Still starting.${past.length ? ` The film’s clock stops at ${reel.clock_s} s, before ${past.join(' and ')}` : ''}`),
      plugin_note: `${plugins.ranked ? 'Quickest first, every sandbox the same size.' : 'Listed A to Z. This is not a ranking.'} ${plugins.caveat}`,
    },
    PRICE: {
      date: whole(day(pricing.date)), size: pricing.size, light: units(pricing.light), hours: first,
      use_names: D.providers.filter(p => p.price.terms.some(t => t.light)).map(p => p.name).sort().join(' and '),
      hours_min: pricing.hours.min, hours_max: pricing.hours.max, hours_step: pricing.hours.step,
      scale_mid: usd(scaleFor(Math.max(...D.providers.map(p => monthly(p.price, first)))) / 2).replace('.00', ''), scale_max: usd(scaleFor(Math.max(...D.providers.map(p => monthly(p.price, first))))).replace('.00', ''),
      server: server.name, server_month: `€${server.eur_month}`, server_setup: `€${server.eur_setup}`, server_eur: server.eur_month, server_boxes: server.sandboxes, server_gb: server.sandbox_gb,
      server_vcpu: server.vcpu, server_threads: server.threads, server_few: server.few, server_full_rate: `€${each(server.sandboxes)}`, server_few_rate: `€${each(server.few)}`,
      server_at: `€${spread(server.eur_month, first)}`, low: usd(costs[0]), high: usd(costs.at(-1)),
      mac_hour: usd(D.macs.usd_hour), mac_min: D.macs.min_hours, mac_least: usd(D.macs.usd_hour * D.macs.min_hours),
    },
  };

  // A table that becomes a list of blocks on a phone keeps its roles, which display:block would drop.
  const cell = (label, inner, cls = '') => `<td role="cell" data-l="${esc(label)}"${cls && ` class="${cls}"`}>${inner}</td>`;
  const table = (cls, caption, heads, rows) => `<table class="sb-t ${cls}" role="table"><caption class="vh">${caption}</caption>\n<thead role="rowgroup"><tr role="row">${heads.map(h => {
    const [text, sort] = [].concat(h);
    return `<th scope="col" role="columnheader"${sort ? ` data-sort="${sort}"` : ''}>${text}</th>`;
  }).join('')}</tr></thead>\n<tbody role="rowgroup">\n${rows.join('\n')}\n</tbody></table>`;

  const PARTS = {
    // The local microVM's three times, each with its slowest run beside it.
    LOCAL: [['Boot and first command', local.first_command], ['Fast restart', local.restart], ['Second command', local.second_command]].map(([what, t]) =>
      `<div><dt>${what}</dt><dd class="sb-took"><b class="sb-num">${secs(median(t))}</b><span class="sb-num"><span class="vh">Slowest of ${t.length}: </span>${secs(slowest(t))}</span></dd></div>`).join('\n'),
    // One lane for each target: solid to the median, a lighter tone on to the slowest run.
    HUB: hub.targets.map(t => {
      const at = ms => (ms / 1000 / hub.axis_s).toFixed(4);
      return `<li style="--m:${at(median(t.trials))};--s:${at(slowest(t.trials))}" data-ms="${median(t.trials)}">
          <p class="sb-who"><b>${esc(t.name)}</b><span>${esc(t.what)}, ${t.size}</span></p>
          <p class="sb-lane" aria-hidden="true"><i></i><i></i></p>
          <p class="sb-took"><b class="sb-num"><span>${seconds(median(t.trials))}</span> s</b><span class="sb-num"><span class="vh">Slowest of ${t.trials.length}: </span>${seconds(slowest(t.trials))} s</span></p>
        </li>`;
    }).join('\n'),
    HUBAXIS: Array.from({length: hub.axis_s + 1}, (_, i) => `<span style="--at:${i / hub.axis_s}">${i}${i === hub.axis_s ? ' s' : ''}</span>`).join(''),
    // A to Z, or the quickest first where the data says they are ranked. A provider with no time says why, and so does a wake with fewer runs.
    PLUGINS: (() => {
      const all = Object.entries(plugins.results).map(([id, r]) => ({p: by[id], r}));
      for (const {p} of all) if (!p) throw new Error('sandboxes: a plugin result names no provider');
      if (all.length !== D.providers.length) throw new Error(`sandboxes: ${all.length} plugin results for ${D.providers.length} providers`);
      const az = (a, b) => a.p.name.localeCompare(b.p.name), timed = all.filter(e => e.r.cold).sort(plugins.ranked ? (a, b) => median(a.r.cold) - median(b.r.cold) : az), rest = all.filter(e => !e.r.cold).sort(az);
      for (const {p, r} of timed) if (r.wake ? r.wake.length < r.cold.length && !r.wake_note : !r.wake_note) throw new Error(`sandboxes: ${p.name} does not say why it has fewer wakes`);
      // The median, and under it how far the runs went either way: of how many, where that is not what the test says of all.
      const usual = Math.max(...timed.map(e => e.r.cold.length));
      const time = (runs, tag, why) => `<${tag} class="sb-num">${seconds(median(runs))} s</${tag}><small>${seconds(fastest(runs))} to ${seconds(slowest(runs))}${runs.length < usual ? ` of ${runs.length}` : ''}${why ? `. ${esc(why)}` : ''}</small>`;
      return table('sb-plug', 'Cold start and wake of each cloud plugin: the median, then fastest to slowest', ['Provider', 'Size', 'Location', 'Cold start', 'Wake'], [
        ...timed.map(({p, r}) => `<tr role="row"><th scope="row" role="rowheader">${p.name}</th>${cell('Size', r.size)}${cell('Location', esc(r.seen))}${cell('Cold start', time(r.cold, 'b'))}${cell('Wake', r.wake ? time(r.wake, 'b', r.wake_note) : `<span class="sb-q">${esc(r.wake_note)}</span>${r.wake_why ? `<small>${esc(r.wake_why)}</small>` : ''}`)}</tr>`),
        ...rest.map(({p, r}) => `<tr role="row" class="sb-un"><th scope="row" role="rowheader">${p.name}</th><td role="cell" colspan="4">${esc(r.unmeasured)}</td></tr>`),
      ]);
    })(),
    // What has to be read beside the times.
    PLUGNOTES: plugins.notes.map(([what, note]) => `<div><dt>${esc(what)}</dt><dd>${esc(units(note))}</dd></div>`).join('\n'),
    // What was asked of each provider and what it gave: read inside its sandboxes where they say, and the terms of the account that paid.
    RANON: table('sb-ran', 'The size asked of each cloud, the size it gave, and the terms of our account', ['Provider', 'Asked for', 'Got', 'Read from', 'Paid terms'], Object.entries(plugins.results).filter(([, r]) => r.cold).sort(([a], [b]) => by[a].name.localeCompare(by[b].name)).map(([id, r]) => {
      const [vcpu, gb] = r.size.match(/\d+/g);
      return `<tr role="row"><th scope="row" role="rowheader">${by[id].name}</th>${cell('Asked for', `<code>${esc(r.asked)}</code>`)}${cell('Got', whole(`${vcpu} vCPU, ${gb} GB`))}${cell('Read from', esc(r.read))}${cell('Paid terms', esc(r.terms))}</tr>`;
    })),
    // What each provider can do. The filters read a row's data-has.
    CAPS: table('sb-caps', 'What each cloud provider can do in Pill', [['Provider', 'name'], 'Threads', 'Wakes', 'Isolated', 'Timed end', 'Warm bases', 'Self-hosted', 'GPUs', 'macOS', ['Largest named size', 'size'], [`${pricing.size} ${whole('an hour')}`, 'price']], [...D.providers].sort((a, b) => a.name.localeCompare(b.name)).map(p => {
      const has = [p.threads && 'threads', p.wake && 'wake', p.isolated && 'isolated', p.gpus.length && 'gpus', p.macos && 'macos', p.own && 'own', p.warm && 'warm', p.ttl && 'ttl'].filter(Boolean);
      const yes = (label, on) => cell(label, on ? YES : NO, on ? '' : 'sb-none');
      const gpu = p.gpus.length ? `<span class="sb-gpu">${p.gpus[0].replace('RTX', 'RTX\u00a0')} to\u00a0${p.gpus.at(-1)}</span>` : NO;
      return `<tr role="row" data-has="${has.join(' ')}" data-name="${p.name}" data-size="${p.size[0] * 1000 + p.size[1]}" data-price="${hourly(p.price).toFixed(4)}"><th scope="row" role="rowheader">${p.name}<small>${esc(p.boundary)}</small></th>${p.threads ? yes('Threads', true) : cell('Threads', '<span class="sb-q">Jobs only</span>')}${yes('Wakes', p.wake)}${yes('Isolated', p.isolated)}${yes('Timed end', p.ttl)}${yes('Warm bases', p.warm)}${yes('Self-hosted', p.own)}${cell('GPUs', gpu, p.gpus.length ? '' : 'sb-none')}${p.macos ? cell('macOS', `<span>${esc(p.macos)}</span>`) : yes('macOS', false)}${cell('Largest named size', `<span class="sb-num">${p.size[0]}c/${p.size[1]}G</span>`)}${cell(`${pricing.size} an hour`, `<span class="sb-num">${rate(hourly(p.price))}</span>${p.price.size_here ? `<small>at ${p.price.size_here}</small>` : ''}`)}</tr>`;
    })),
    CAPCOUNT: `${D.providers.length} of ${D.providers.length} providers`,
    GPUS: table('sb-gpus', 'GPU prices per GPU-hour', ['GPU', 'instabox.sh', 'modal.com'], D.gpus.map(g => `<tr role="row"><th scope="row" role="rowheader">${g.name}</th>${['instabox', 'modal'].map(id => `<td role="cell">${typeof g[id] === 'number' ? `<span class="sb-num">${usd(g[id])}</span>` : g[id] ? `<span class="sb-q">${esc(g[id])}</span>` : NO.replace('>No<', '>Not offered<')}</td>`).join('')}</tr>`)),
    // Cheapest first at the default hours. sandboxes.js works the same sums again as the controls move, from the data-* on each row.
    COSTS: (() => {
      const rows = D.providers.map(p => ({p, cost: monthly(p.price, first)})).sort((a, b) => a.cost - b.cost || a.p.name.localeCompare(b.p.name)), most = scaleFor(rows.at(-1).cost);
      // What a row says of its plan: the note as it stands, and once plans are counted, the one that was.
      const notes = ({plan, fee, credit, note}) => plan ? `<span class="sb-use">${esc(note)}</span><span class="sb-with">${esc(plan)}: ${fee ? `$${fee} fee, ` : ''}$${credit} credit</span>` : `<span>${esc(note)}</span>`;
      return `<ol class="sb-costs" data-scales="${SCALES.join(' ')}">
        <li class="sb-own" style="--w:0"><p class="sb-who"><b>Local Isolated VM</b><span>Your own machine</span></p><p class="sb-bar" aria-hidden="true"><i></i></p><p class="sb-cost"><b class="sb-num">$0.00</b></p></li>
        ${rows.map(({p, cost}) => `<li data-busy="${hourly(p.price).toFixed(6)}" data-light="${hourly(p.price, true).toFixed(6)}" data-fee="${p.price.fee ?? 0}" data-credit="${p.price.credit ?? 0}" style="--w:${(cost / most).toFixed(4)}"><p class="sb-who"><b>${p.name}</b>${notes(p.price)}</p><p class="sb-bar" aria-hidden="true"><i></i></p><p class="sb-cost"><b class="sb-num">${usd(cost)}</b></p></li>`).join('\n        ')}
      </ol>`;
    })(),
    BILLS: table('sb-idle', 'How each provider bills, and what a stopped sandbox costs', ['Provider', 'Bills on', 'While stopped'], [...D.providers].sort((a, b) => a.name.localeCompare(b.name)).map(p => `<tr role="row"><th scope="row" role="rowheader">${p.name}</th>${cell('Bills on', esc(p.price.bills))}${cell('While stopped', rates(esc(p.idle)))}</tr>`)),
    // A film each, FILM and its name in capitals. It is the landscape cut with the browser's own controls; sandboxes.js puts one large button on its
    // picture, and on a phone changes it for the upright cut, as the landscape one's small words would be five pixels tall there.
    ...Object.fromEntries(D.films.map(({id, label, seconds: length}) => {
      const at = end => { const f = `assets/sandboxes/${id}${end}`; if (!has(f)) throw new Error(`sandboxes: the film "${id}" has no ${f}`); return `/${f}`; };
      return [`FILM${id.toUpperCase()}`, `        <div class="sb-frame"><video src="${at('.mp4')}" poster="${at('.webp')}" data-tall="${at('-tall.mp4')}" data-tall-poster="${at('-tall.webp')}" width="1920" height="1080" controls muted playsinline preload="none" aria-label="${esc(label)}"></video><button class="sb-play js" type="button" data-demo-track="sandboxes:play-${id}"><span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.6v14.8L19.4 12z"/></svg><span class="vh">Play. ${esc(label)}. </span>${length} s</span></button></div>`];
    })),
    LEFTOUT: D.left_out.map(([what, why]) => `<div><dt>${esc(what)}</dt><dd>${esc(units(why))}</dd></div>`).join('\n'),
    SOURCES: D.sources.map(([name, url]) => `<a href="${esc(url)}" data-outbound="sandboxes:price-source">${esc(name)}</a>`).join(', '),
  };

  const used = new Set();
  const body = html
    .replace(/<!--([A-Z]+)-->/g, (m, k) => { if (!(k in PARTS)) throw new Error(`sandboxes: nothing is drawn for ${m}`); used.add(k); return PARTS[k]; })
    .replace(/\[(BENCH|PRICE):([a-z0-9_]+)\]/g, (m, set, k) => { if (VALUES[set][k] === undefined) throw new Error(`sandboxes: ${m} has no value`); return esc(String(VALUES[set][k])); });
  for (const k of Object.keys(PARTS)) if (!used.has(k)) throw new Error(`sandboxes: the page has no place for <!--${k}-->`);
  return {body, date: D.measured.date, until: [D.measured.date, plugins.measured.date].sort().at(-1), release: D.release};
}
/** A value the page asks for and nothing gave it, in any spelling. */
export const UNBOUND = /\[(?:BENCH|PRICE):[^\]]*\]?/;
