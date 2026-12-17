// DC-044: nobody can release by accident. These rules of the deploy workflow must not be edited away.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const workflow = read('.github/workflows/deploy.yml');

describe('deploy workflow', () => {
  it('starts only by hand, in a protected environment', () => {
    const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'));
    expect(triggers.match(/^ {2}\S+:/gm)).toEqual(['  workflow_dispatch:']);
    expect(workflow).toContain('\n    environment: ${{ inputs.environment }}\n');
    expect(workflow.match(/^ {2}\S+:\n {4}runs-on:/gm)).toHaveLength(1);
  });

  it('defaults to a rehearsal plan and refuses destroying production', () => {
    expect(workflow).toContain('default: rehearsal');
    expect(workflow).toContain('default: plan');
    expect(workflow).toContain('[ "$ACTION" = destroy ] && [ "$ENVIRONMENT" != rehearsal ]');
  });

  it('keeps production unpublished until the owner changes it', () => {
    expect(read('infra/terraform/platform/env/production.tfvars')).toMatch(/^public_access\s+= false$/m);
  });

  it('lets only a job in that environment assume the AWS role', () => {
    expect(read('infra/terraform/bootstrap/main.tf')).toContain('values   = ["repo:${var.github_repository}:environment:${var.environment}"]');
  });

  it('keeps Terraform plans and state out of the Docker images', () => {
    expect(read('.dockerignore')).toMatch(/^infra\/terraform$/m);
  });
});
