// E09 S71: the test templates are offered only under the e2e flag, so a real
// deployment can neither list nor apply them.
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "../../src/lib/templates";
import { offeredTemplates } from "../../src/server/template-registry";

describe("offeredTemplates", () => {
  it("is only the shipped templates without the flag", async () => {
    expect(await offeredTemplates({})).toEqual(TEMPLATES);
    expect(await offeredTemplates({ E2E_TEST_CLOCK: "0" })).toEqual(TEMPLATES);
    expect(await offeredTemplates({ E2E_TEST_CLOCK: "true" })).toEqual(TEMPLATES);
    expect((await offeredTemplates({})).map((t) => t.id)).not.toContain(
      "test-template",
    );
  });

  it("adds the two test templates under the flag", async () => {
    const ids = (await offeredTemplates({ E2E_TEST_CLOCK: "1" })).map((t) => t.id);
    expect(ids).toEqual([
      ...TEMPLATES.map((t) => t.id),
      "test-template",
      "test-template-plain",
    ]);
  });
});
