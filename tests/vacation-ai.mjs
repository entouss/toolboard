// ✨ in the Vacation Planner, with Chrome's on-device model faked by its API shape. It works
// on the day being looked at, else the whole trip, read as the planner writes it out but
// short: no map links, routes or confirmation numbers. Suggest things to do comes back as
// JSON and the planner places each idea in the day's free time; Packing list from the trip
// adds what the list has not got; both are taken back by Undo. Trip summary and Check my
// plan are to copy, the check starting from what the planner worked out itself.
import { chromium } from 'playwright';
let count = 0;
const ok = (l, p, d) => { count++; console.log((p ? '  PASS ' : '  FAIL ') + l + (d ? ' — ' + d : '')); };

const browser = await chromium.launch({ channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
await context.addInitScript(() => {
    if (localStorage.getItem('toolboard_onDeviceAI') == null) localStorage.setItem('toolboard_onDeviceAI', 'on');
    const ai = window.__ai = { calls: [], replies: [], reply: () => 'Fine.' };
    window.LanguageModel = {
        availability: async () => 'available',
        create: async (opts) => {
            ai.calls.push({ op: 'create', system: opts.initialPrompts && opts.initialPrompts[0] && opts.initialPrompts[0].content });
            return {
                promptStreaming: (input, o) => {
                    ai.calls.push({ op: 'prompt', input, schema: o && o.responseConstraint });
                    const text = ai.replies.length ? ai.replies.shift() : ai.reply(input);
                    return (async function* () { yield text; })();
                },
                destroy: () => {}
            };
        }
    };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('http://localhost:8777/index.html#tool/vacation-planner');
await page.waitForSelector('.vac-widget .vac-head', { state: 'attached', timeout: 20000 });
await page.waitForTimeout(800);
const id = await page.evaluate(() => document.querySelector('.vac-widget').closest('.tool').dataset.tool);
const T = '.tool[data-tool="' + id + '"] ';
const P = '#boardAIPopup ';
const plan = () => page.evaluate((i) => JSON.parse(JSON.stringify(vacGetData(i))), id);
const items = () => page.evaluate(() => Array.from(document.querySelectorAll('#boardAIPopup .bai-item')).map(b => b.dataset.ai));
const prompts = () => page.evaluate(() => window.__ai.calls.filter(c => c.op === 'prompt'));
const replies = (list) => page.evaluate((l) => { window.__ai.replies = l; window.__ai.calls = window.__ai.calls.filter(c => c.op === 'create'); }, list);
const view = (v) => page.evaluate(([i, v]) => { vacUiOf(i).view = v; vacRender(document.querySelector('.tool[data-tool="' + i + '"] .vac-widget')); }, [id, v]);
const close = async () => { if (await page.isVisible('#boardAIPopup')) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); } };
const open = async () => {
    if (!(await page.isVisible('#boardAIPopup'))) { await page.hover(T + '.tool-header'); await page.click(T + '.ai-btn'); }
    else if (await page.isVisible(P + '.bai-work')) await page.click(P + '.bai-back');
    await page.waitForTimeout(150);
};
const done = () => page.waitForFunction(() => !document.querySelector('#boardAIPopup .bai-foot').hidden ||
    document.querySelector('#boardAIPopup .bai-status').classList.contains('bai-error'), null, { timeout: 10000 });
const run = async (action, line) => {
    await open();
    await page.click(P + '.bai-item[data-ai="custom:' + action + '"]');
    if (line != null) { await page.fill(P + '.bai-q', line); await page.click(P + '.bai-ask .bai-btn'); }
    await done();
};
const visible = (s) => page.isVisible(P + s);
const copyOnly = async () => !(await visible('.bai-replace')) && !(await visible('.bai-insert')) && await visible('.bai-copy');
const scope = () => page.textContent(P + '.bai-scope');

// 1. No dates yet.
ok('the planner has ✨ in its header', await page.isVisible(T + '.ai-btn'));
await open();
ok('with no dates it says to pick them, and nothing can run', /pick the trip’s dates first/.test(await scope()) &&
    !(await page.isEnabled(P + '.bai-item[data-ai="custom:packing"]')), await scope());
await close();

// 2. The made-up trip, on the whole trip.
await page.evaluate((i) => { const all = loadToolCustomizations(); (all[i] = all[i] || {}).vacPlan = vacExamplePlan(); saveToolCustomizations(all); }, id);
await page.evaluate((i) => { const p = vacGetData(i); p.stays[0].conf = 'CONF-7781'; vacSaveData(i, p); }, id);
await view('trip');
await open();
ok('on the Trip view it offers packing, a summary, the check and Ask, not suggestions',
    JSON.stringify(await items()) === JSON.stringify(['custom:packing', 'custom:summary', 'custom:check', 'ask']), JSON.stringify(await items()));
ok('and says it works on the trip', /On the trip \(6 days\)/.test(await scope()), await scope());
await replies(['A week by the sea.']);
await run('summary');
let call = (await prompts())[0];
ok('the summary reads the trip: each day, stays, lists', /Sunday, July 11/.test(call.input) && /Kayak tour/.test(call.input) && /Harbor Inn/.test(call.input) && /Hold the mail/.test(call.input));
ok('short: no map links, routes or confirmation numbers', !/https?:/.test(call.input) && !/Route for the day/.test(call.input) && !/CONF-7781/.test(call.input));
ok('who is going and where, with the clothes once', /Destination: Seabright Bay/.test(call.input) && /Travelling: Sam, Alex, Riley/.test(call.input) &&
    /Clothes planned: .*Light jacket/.test(call.input) && !/Wear:/.test(call.input));
ok('small enough for the model', call.input.length < 9000, String(call.input.length));
ok('to copy only', await copyOnly());
ok('the model is told what it is for', await page.evaluate(() => window.__ai.calls.some(c => c.op === 'create' && c.system === VAC_AI_SYSTEM)));

// 3. Check my plan: what the planner found, given first.
await page.evaluate((i) => {
    const p = vacGetData(i);
    p.lists[1].items.push({ text: 'Ferry tickets', done: false });
    p.budget = '3000';
    vacSaveData(i, p);
}, id);
await replies(['- Ferry tickets are not booked']);
await run('check');
call = (await prompts())[0];
ok('Check my plan gives the findings the planner worked out', /Findings:/.test(call.input) && /Not booked yet \(To book\): Ferry tickets/.test(call.input) &&
    /Over the budget of \$3,000 by/.test(call.input), call.input.slice(call.input.indexOf('Findings'), call.input.indexOf('Findings') + 400));
ok('and the packing still to do', /Packing: 5 of 7 not done yet/.test(call.input));
ok('to copy only', await copyOnly());
await close();

// 4. On a day: Suggest things to do, placed by the planner.
const D = (await plan()).start;
await view('2027-07-12');
await open();
ok('on a day it offers suggestions first', (await items())[0] === 'custom:ideas', JSON.stringify(await items()));
ok('and says which day', /On Mon, Jul 12 · Island day \(\d+ blocks\)/.test(await scope()), await scope());
await close();
const before = (await plan()).days['2027-07-12'].blocks.length;
const IDEAS = { ideas: [
    { title: '- Rock pooling on the island', kind: 'activity', minutes: 50, part: 'afternoon', note: 'Low tide is best' },
    { title: 'Ice cream by the ferry', kind: 'food', minutes: 30, part: 'afternoon', note: '' },
    { title: 'Stargazing', kind: 'nap', minutes: 60, part: 'evening' },
    { title: 'Early swim', kind: 'activity', minutes: 999, part: 'morning' },
    { title: '   ', kind: 'rest', minutes: 30, part: 'evening' }
] };
await replies([JSON.stringify(IDEAS)]);
await run('ideas', 'something the kids will like');
call = (await prompts())[0];
ok('the request and the day go to the model, asking for JSON', /something the kids will like/.test(call.input) && /Monday, July 12/.test(call.input) &&
    /Gull Island hike/.test(call.input) && JSON.stringify(call.schema).includes('"minutes"'));
let out = await page.textContent(P + '.bai-out');
ok('the ideas are shown with times the planner found', /1:45 PM–2:30 PM.*Rock pooling on the island/.test(out) && /Low tide is best/.test(out), out.slice(0, 300));
ok('each a quarter of an hour clear of what is there', /4:00 PM–4:30 PM.*Ice cream/.test(out), out.slice(0, 300));
ok('in its part of the day, a kind it does not know an activity', /8:15 PM–9:15 PM.*Stargazing/.test(out), out.slice(0, 400));
ok('one with no room is said and left out', /No room in the morning, so left out:.*Early swim/.test(out), out);
ok('one with no title is dropped', !/\|\s*\|/.test(out));
ok('Add to this day, nothing changed yet', (await page.textContent(P + '.bai-insert')) === 'Add to this day' && !(await visible('.bai-replace')) &&
    (await plan()).days['2027-07-12'].blocks.length === before);
await page.click(P + '.bai-insert');
await page.waitForTimeout(300);
let day = (await plan()).days['2027-07-12'].blocks;
const rock = day.find(b => b.title === 'Rock pooling on the island'), star = day.find(b => b.title === 'Stargazing');
ok('Add puts them on the day at those times', day.length === before + 3 && rock && rock.start === 825 && rock.end === 870 && rock.kind === 'activity' &&
    rock.notes === 'Low tide is best' && !rock.place && star && star.kind === 'activity', JSON.stringify(rock));
ok('the day shows them', await page.isVisible(T + '.vac-block:has-text("Rock pooling")'));
await page.evaluate(() => undoLast());
await page.waitForTimeout(400);
ok('Undo takes them off', (await plan()).days['2027-07-12'].blocks.length === before);

// 5. Packing, from a day: the whole trip, what the list has not got.
await replies([JSON.stringify({ items: ['- [ ] Sunscreen', 'Water shoes', 'Rain jacket', 'rain jacket', '2. Beach towels', ''] })]);
await run('packing');
call = (await prompts())[0];
ok('packing reads the whole trip from a day, and what the list has', /Saturday, July 10/.test(call.input) && /Thursday, July 15/.test(call.input) &&
    /already has these.*Swimwear/.test(call.input));
out = await page.textContent(P + '.bai-out');
ok('what it has already, or twice, is left out', /Rain jacket/.test(out) && /Beach towels/.test(out) && !/Sunscreen/.test(out) && (out.match(/Rain jacket/gi) || []).length === 1, out);
ok('Add to Packing', (await page.textContent(P + '.bai-insert')) === 'Add to Packing');
await page.click(P + '.bai-insert');
await page.waitForTimeout(300);
let pack = (await plan()).lists.find(l => l.name === 'Packing').items.map(i => i.text + (i.done ? '✓' : ''));
ok('Add puts them on the list, unticked', JSON.stringify(pack.slice(-2)) === JSON.stringify(['Rain jacket', 'Beach towels']) && pack.length === 9, JSON.stringify(pack));
await page.evaluate(() => undoLast());
await page.waitForTimeout(400);
ok('Undo takes them off', (await plan()).lists.find(l => l.name === 'Packing').items.length === 7);

// 6. What cannot be used is not offered.
await replies([JSON.stringify({ items: ['Sunscreen', 'swimwear'] })]);
await run('packing');
ok('nothing new for the list is said', /may have everything already/.test(await page.textContent(P + '.bai-status')) && !(await visible('.bai-foot')));
await replies([JSON.stringify({ ideas: [{ title: '', kind: 'rest', minutes: 30, part: 'evening' }] })]);
await run('ideas', 'anything');
ok('nor ideas with no title', /No ideas came back/.test(await page.textContent(P + '.bai-status')));
await replies(['not json']);
await run('ideas', 'anything');
ok('nor what cannot be read', /could not be read/.test(await page.textContent(P + '.bai-status')));
ok('the trip is as it was', (await plan()).days['2027-07-12'].blocks.length === before && D === '2027-07-10');

ok('no page errors', errors.length === 0, JSON.stringify(errors).slice(0, 300));
console.log('  (all ' + count + ' assertions reached)');
await browser.close();
