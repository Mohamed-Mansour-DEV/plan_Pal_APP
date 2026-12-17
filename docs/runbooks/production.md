# Production infrastructure runbook (DC-044)

Cloud resources cost money from the moment they exist (see `infra/environments.md`). The owner decides
whether and when to run any of this.

## 1. One-time setup (account owner)

Needs an AWS account (preferably one per environment), AWS CLI signed in as an administrator, Terraform 1.17.

```powershell
cd infra/terraform/bootstrap
terraform init
terraform apply -var="environment=rehearsal"
```

Keep the `terraform.tfstate` file this creates somewhere safe and outside Git. For production, use a second
folder copy or `terraform workspace new production`, so it does not overwrite the rehearsal state. If the
account already trusts GitHub Actions, add `-var="create_oidc_provider=false"`.

## 2. The approval gate (repository owner)

GitHub, **Settings > Environments**. For `rehearsal` and `production`:

1. **Required reviewers:** the product owner. Tick **Prevent self-review**.
2. Untick **Allow administrators to bypass configured protection rules**.
3. **Deployment branches and tags:** `main` only (for `rehearsal`, also the branch being rehearsed).
4. Add the variables listed in `infra/environments.md`.

The product owner must be a collaborator on the repository. **Do this before the first run**: without a
required reviewer there is no gate. Required reviewers on GitHub Free work only while the repository is
public. If it becomes private again, check the rules still apply before deploying. The repository owner can
change these settings, so they are a guard against accidents, not against the owner.

## 3. Rehearsal

The Deploy button appears after `deploy.yml` is on `main`. **Actions > Deploy > Run workflow**:

1. `rehearsal` / `plan`. Read the plan. Nothing is created.
2. `rehearsal` / `deploy`, confirm `rehearsal`. Allow about 30 minutes the first time.
3. Open `app_url`. In Supabase, add it as an allowed redirect address. Sign in, add a task, reload.
4. In AWS, run the maintenance task once and check the log group for `Classification refresh:`.
5. Run `deploy` a second time: the plan should show no unexpected changes.
6. Record every result in `docs/evidence/dc044/handoff.md`.
7. Tear down (section 6).

Check during the first rehearsal, because nothing has run on AWS yet: the database proxy accepts
PostgreSQL 18; the CloudFront private origin reaches the load balancer; `sslmode=verify-full` works through
the proxy; the `btree_gist` migration succeeds.

## 4. Turning on paid AI (owner)

```powershell
aws secretsmanager put-secret-value --secret-id planpal-rehearsal/openai-api-key --secret-string (Read-Host "Key")
```

Then set `commands_enabled` or `transcription_enabled`, the allowed account IDs and the model in the
environment's `.tfvars`, and deploy. The key never goes into Git or GitHub.

## 5. Production and release

1. Merge to `main`. Run `production` / `plan`, then `production` / `deploy`; the product owner approves.
2. Provisioning does **not** publish: `public_access = false` keeps the address switched off.
3. Publishing is the owner's decision: change `public_access` to `true` in `env/production.tfvars` by pull
   request, then deploy with approval.

**Roll back:** run the workflow from an earlier commit (for production, revert on `main` first). Database
migrations only move forward; restore from backup if a migration damaged data.

## 6. Teardown

- Rehearsal: `rehearsal` / `destroy`, confirm `rehearsal`. Then check in AWS that no NAT gateway, database,
  cache, load balancer or proxy is left.
- The image repository and state bucket stay. To remove them, empty the bucket, delete the
  `prevent_destroy` line in `bootstrap/main.tf` and run `terraform destroy` there.
- Production cannot be destroyed from the workflow. It needs a reviewed change that sets
  `deletion_protection = false`, applied first, then a manual destroy by the owner.

## Known limits

- The application uses the database owner account. A separate least-privilege role is still to do.
- The deploy role has broad rights per service. Use a separate AWS account for production.
- No alarms or dashboards (DC-047), no job consumer (DC-045), no custom domain or certificate, no web
  application firewall.
- Commit `.terraform.lock.hcl` from your first `terraform init`, so later runs use the same providers.
