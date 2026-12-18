// The templates the app offers (E09 S71). The launch templates are in TEMPLATES
// (added by S72 and S73). Under the e2e flag only, two test templates are
// offered too, so that the picker can be tested before the launch templates
// exist; without the flag the test file is never loaded, so a real deployment
// cannot offer or apply them. No tenant data is read here.
import { TEMPLATES, type TemplateDefinition } from "../lib/templates";
import { testClockEnabled } from "./jobs/test-clock";

export async function offeredTemplates(
  env: Record<string, string | undefined> = process.env,
): Promise<readonly TemplateDefinition[]> {
  if (!testClockEnabled(env)) return TEMPLATES;
  const test = await import("../../tests/support/test-template");
  return [...TEMPLATES, test.TEST_TEMPLATE, test.TEST_TEMPLATE_NO_FIELDS];
}
