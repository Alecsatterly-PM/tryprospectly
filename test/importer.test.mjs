// Run with: npm test
import { test } from "node:test";
import assert from "node:assert";
import { assertPublicUrl, findJobPosting, htmlToText } from "../lib/importer.js";
import { listRequisitions } from "../lib/workday.js";

test("job links must be public http(s) addresses", async () => {
  for (const bad of ["file:///etc/passwd", "ftp://example.com/x", "http://localhost:3000/", "http://127.0.0.1/", "http://10.0.0.5/",
                     "http://192.168.1.1/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "http://user:pw@example.com/", "not a url"]) {
    await assert.rejects(assertPublicUrl(bad), (e) => e.userFacing, bad);
  }
  const ok = await assertPublicUrl("https://8.8.8.8/jobs/1");
  assert.equal(ok.hostname, "8.8.8.8");
});

test("reads a schema.org JobPosting embedded in the page, including inside @graph", () => {
  const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Acme"},
    {"@type":"JobPosting","title":"Corporate Controller","description":"<p>Own the close.</p>","jobLocation":{"address":{"addressLocality":"Denver","addressRegion":"CO"}}}]}</script></head><body>x</body></html>`;
  const p = findJobPosting(html);
  assert.equal(p.title, "Corporate Controller");
  assert.equal(p.jobLocation.address.addressLocality, "Denver");
  assert.equal(findJobPosting("<html><body>no data</body></html>"), null);
});

test("page text drops scripts and navigation and keeps list items", () => {
  const t = htmlToText(`<nav>Menu</nav><script>var x=1</script><h1>Controller</h1><ul><li>CPA</li><li>GAAP &amp; SOX</li></ul>`);
  assert.ok(!t.includes("Menu") && !t.includes("var x"));
  assert.match(t, /Controller/);
  assert.match(t, /• CPA/);
  assert.match(t, /GAAP & SOX/);
});

test("three sample Workday requisitions with every form field", async () => {
  const { requisitions, sample } = await listRequisitions();
  assert.equal(sample, true);
  assert.equal(requisitions.length, 3);
  for (const r of requisitions) for (const k of ["id", "title", "location", "arrangement", "description", "mustHaves"]) assert.ok(r[k], `${r.id} ${k}`);
});
