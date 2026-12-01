// The Code Formatter's SQL: read as tokens, so a clause starts a line at its query's
// indent, a CTE or subquery is indented with its ) on a line of its own, a select list
// is one item a line, AND and OR of a condition a line each, a long call one argument a
// line; and nothing inside quotes, backticks or comments is touched. Made-up queries.
import { chromium } from 'playwright';

let count = 0;
const ok = (l, p, d) => { count++; console.log((p ? '  PASS ' : '  FAIL ') + l + (d ? ' — ' + d : '')); };
const browser = await chromium.launch({ channel: 'chrome' });
const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:8777/index.html#tool/code-formatter');
await page.waitForSelector('.fmt-widget', { state: 'attached', timeout: 20000 });
const W = '.fmt-widget';

const CTE = "with fresh as ( select * replace ( if(Data is null, null, parse_json(to_json_string(Data))) as Data ) from `proj.ds.config` ), " +
    "keys as ( select distinct p.Id, n.NameId from `proj.ds.people` p left join `proj.ds.names` n on p.Id = n.Id ), " +
    "tails as ( select k.Id, `proj.dataset.combine_json_values`( f.Data, `proj.dataset.combine_json_values`(g.Data, h.Data) ) as tail from keys k " +
    "left join fresh f on k.Id = f.Key and f.Name = 'Employee' ) " +
    "select k.Id, t.tail from ( select * from keys ) k left join tails t on k.Id = t.Id and k.NameId is not distinct from t.NameId;";

// Through the tool, as it is used.
await page.click(W + ' .fmt-format-btn:text("SQL")');
await page.fill(W + ' .fmt-input', CTE);
await page.click(W + ' button:text("Prettify")');
const out = await page.inputValue(W + ' .fmt-output');
const lines = out.split('\n');
ok('each CTE starts at the left, its query indented, its ) back at the left', lines[0] === 'WITH fresh AS (' && lines.includes('),') && lines.includes('keys AS (') &&
    lines.includes('tails AS (') && lines.includes(')'), out);
ok('the select list one item a line', /\n  SELECT DISTINCT\n    p\.Id,\n    n\.NameId\n  FROM `proj\.ds\.people` p\n/.test(out), out);
ok('LEFT JOIN kept together, ON on its line', out.includes('  LEFT JOIN `proj.ds.names` n ON p.Id = n.Id') && !/\nLEFT\n|\n\s*JOIN/.test(out.replace(/LEFT JOIN/g, '')), out);
ok('AND in a condition on a line of its own, indented', out.includes("  LEFT JOIN fresh f ON k.Id = f.Key\n    AND f.Name = 'Employee'"), out);
ok('IS NOT DISTINCT FROM is not a FROM', out.includes('  AND k.NameId IS NOT DISTINCT FROM t.NameId;'), out);
ok('a subquery in brackets indented, its ) back with the alias', /FROM \(\n  SELECT\n    \*\n  FROM keys\n\) k\n/.test(out), out);
ok('a long call one argument a line; a short one kept on the line', out.includes('    `proj.dataset.combine_json_values`(\n      f.Data,\n') &&
    out.includes('`proj.dataset.combine_json_values`(g.Data, h.Data)'), out);
ok('a function’s bracket right after it, aliases not broken off', out.includes('if(Data IS NULL, NULL, parse_json(to_json_string(Data))) AS Data') && !/\n\s*AS\b/.test(out), out);
ok('the tool says so', /Prettified SQL successfully/.test(await page.textContent(W + ' .fmt-status')));

const run = (src) => page.evaluate((s) => { const a = fmtPrettifySQL(s); return { a, again: fmtPrettifySQL(a), min: fmtMinifySQL(s) }; }, src);
const r = await run(CTE);
ok('prettified again, it is the same', r.again === r.a);

const EDGE = "-- a note first\nselect o.id, case when o.total > 100 then 'big; from where' when o.total < -5 then 'neg' else 'small' end as size, " +
    "extract(year from o.placed_at) yr, `order from`.x /* kept */ from orders o\n" +
    "where o.total between 10 and 20 and o.status = 'open' -- why\n and o.id not in (select order_id from refunds) group by o.id, yr order by yr desc;\n" +
    "update t set a = 1, b = -2 where c is distinct from d;";
const e = await run(EDGE);
ok('a line comment stays on its line, and what follows it is not swallowed', e.a.startsWith('-- a note first\nSELECT\n') && e.a.includes("AND o.status = 'open' -- why\n  AND o.id NOT IN ("), e.a);
ok('a keyword inside a string or backticks is left alone', e.a.includes("'big; from where'") && e.a.includes('`order from`.x /* kept */'), e.a);
ok('CASE: each WHEN and ELSE a line, END under CASE', e.a.includes("  CASE\n    WHEN o.total > 100 THEN 'big; from where'\n    WHEN o.total < -5 THEN 'neg'\n    ELSE 'small'\n  END AS size,"), e.a);
ok('the AND of BETWEEN stays with it', e.a.includes('WHERE o.total BETWEEN 10 AND 20\n'), e.a);
ok('FROM inside a function’s brackets is not a clause', e.a.includes('extract(year FROM o.placed_at) yr,'), e.a);
ok('a subquery in IN indented', e.a.includes('NOT IN (\n    SELECT\n      order_id\n    FROM refunds\n  )'), e.a);
ok('statements apart, with a line between', e.a.includes('ORDER BY yr DESC;\n\nUPDATE t\nSET\n  a = 1,\n  b = -2\nWHERE c IS DISTINCT FROM d;'), e.a);
ok('and the same again', e.again === e.a);
ok('Minify keeps strings as they are and drops the comments', e.min.includes("'big; from where'") && e.min.includes('`order from`.x') && !/--|\/\*/.test(e.min) && !e.min.includes('\n'), e.min);
ok('and keeps what it changes meaning without: words apart, a minus after a minus', await page.evaluate(() => fmtMinifySQL('select a - -1 from t')) === 'select a- -1 from t',
    await page.evaluate(() => fmtMinifySQL('select a - -1 from t')));

ok('no page errors', errors.length === 0, JSON.stringify(errors));
console.log('  (all ' + count + ' assertions reached)');
await browser.close();
