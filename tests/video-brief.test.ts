import test from "node:test";
import assert from "node:assert/strict";
import { asBrief, parseBrief, parsePlan } from "../src/lib/video-brief";
import { clean, examples, script, bodyTiming } from "../src/lib/video-script";
import { generateVideo } from "../src/lib/video-generate";

test("three fields produce distinct modular sample takes and retain multiple angles", async () => {
  for (const sample of examples) {
    const b = asBrief(sample);
    b.reasons.push("Price uncertainty");
    const o = clean(await generateVideo(b, 180, true));
    assert.deepEqual(o.brief, b);
    const sheet = script(o);
    assert.deepEqual(
      sheet.groups.map((g) => g.length),
      [10, 3, 10],
    );
    assert.match(sheet.groups[0][1].angle, /Price uncertainty/);
    for (const body of sheet.groups[1])
      assert.equal(bodyTiming(body.line).advice, "");
    assert.equal(sheet.shots.length, 6);
    assert.throws(() => parsePlan({ ...o.plan!, hooks: [] }, "AI"));
    assert.throws(() => parseBrief({ ...b, reasons: [] }));
  }
});
test("AI receives only the brief and validates body pacing before returning a draft", async () => {
  const realFetch = global.fetch,
    previous = process.env.GROQ_API_KEY;
  const b = asBrief({ ...examples[0], notes: "internal only" });
  const template = await generateVideo(b, 180, true);
  let attempts = 0;
  try {
    process.env.GROQ_API_KEY = "test";
    global.fetch = async (_url, init) => {
      attempts++;
      const payload = JSON.parse(String(init?.body));
      assert.deepEqual(JSON.parse(payload.messages[1].content), b);
      const plan = {
        ...template.plan,
        client: "Example",
        item: "AC",
        deal: "$99",
        kind: "Service",
      };
      if (attempts === 1) plan.bodies = ["short", "brief", "tiny"];
      return Response.json({
        choices: [{ message: { content: JSON.stringify(plan) } }],
      });
    };
    const result = await generateVideo(b, 180);
    assert.equal(attempts, 2);
    assert.equal(result.plan?.source, "AI");
    assert.equal(result.client, "Example");
    assert.equal(
      script(result).groups[0][0].line,
      template.plan?.hooks[0].spoken,
    );
    assert.doesNotMatch(
      JSON.stringify(script(result)),
      /internal only|reasons|audience":/,
    );
    global.fetch = async () => Response.json({}, { status: 503 });
    await assert.rejects(generateVideo(b, 180), /Provider unavailable/);
  } finally {
    global.fetch = realFetch;
    if (previous === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = previous;
  }
});

test("brief stays private and editing only the wording preserves completed shots", async () => {
  const fs = await import("node:fs"),
    os = await import("node:os"),
    path = await import("node:path");
  const { closeDbForTests } = await import("../src/lib/db");
  const { saveOffer, readSheet, setShot, library } =
    await import("../src/lib/video-store");
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "video-brief-"));
  try {
    process.chdir(dir);
    const draft = await generateVideo(asBrief(examples[0]), 180, true);
    const saved = saveOffer({ ...draft, notes: "staff-only" }, 0, 0)!;
    assert.deepEqual(library()[0].offer.brief, draft.brief);
    setShot(saved.token, 1, 0, true);
    const edited = saveOffer(
      { ...draft, edits: { body0: "Updated wording." } },
      saved.id,
      1,
    )!;
    assert.equal(edited.mask, 1);
    const shared = readSheet(saved.token)!;
    assert.equal(shared.sheet.groups[1][0].line, "Updated wording.");
    assert.doesNotMatch(JSON.stringify(shared), /staff-only|"brief"|"reasons"/);
    const plan = {
      ...draft.plan!,
      shots: ["New setup", ...draft.plan!.shots.slice(1)],
    };
    assert.equal(saveOffer({ ...draft, plan }, saved.id, 2)?.mask, 0);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
