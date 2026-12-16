import { mkdirSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

// Deliberately exclude error messages, test parameters, attachments and page state.
export default class FailureMetadataReporter {
  failures = [];

  onTestEnd(test, result) {
    if (result.status === test.expectedStatus || result.status === 'skipped') return;
    const file = relative(process.cwd(), test.location.file).split(sep).join('/');
    if (!/^e2e\/[a-z0-9-]+\.spec\.js$/.test(file)) return;
    const project = test.parent.project();
    const browser = project?.use?.browserName ?? 'chromium';
    const assertion = result.steps.findLast(step => step.category === 'expect' && step.error);
    this.failures.push({
      file, line: test.location.line, browser,
      expected: test.expectedStatus, actual: result.status,
      assertionLine: assertion?.location?.file === test.location.file ? assertion.location.line : undefined,
      retry: result.retry,
    });
  }

  onEnd(result) {
    if (result.status === 'passed' || !this.failures.length) return;
    const stage = process.env.OPENCIGAN_BROWSER_REPORT;
    if (!['default', 'suggestions-disabled', 'admin-history', 'admin-access', 'cloud-settings'].includes(stage)) return;
    const directory = resolve('test-results-safe');
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, stage + '.json'), JSON.stringify(this.failures, null, 2) + '\n');
  }
}
