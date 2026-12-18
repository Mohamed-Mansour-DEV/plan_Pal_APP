# Environment manifest (DC-044)

AWS, region `eu-central-1` (Frankfurt), defined in `infra/terraform`. The blueprint recommends AWS and
Terraform; the region and sizes are a proposal for the owner. **No load has been measured**, so the sizes
are a starting point, not a capacity claim (DC-049).

## Services

| Need | Service | Rehearsal | Production |
| --- | --- | --- | --- |
| Web app | S3 + CloudFront | on | on, **disabled until the owner publishes** |
| API | ECS Fargate behind a private load balancer | 1-2 tasks, 0.25 vCPU / 0.5 GB | 2-6 tasks, 0.5 vCPU / 1 GB |
| Worker | scheduled ECS task (daily classification refresh) | daily | daily |
| Database | RDS PostgreSQL 18 | db.t4g.micro, one zone, 20 GB | db.t4g.medium, Multi-AZ, 50-200 GB |
| Connection pool | RDS Proxy | on | on |
| Durable queue | SQS with dead-letter queue | created, **no consumer until DC-045** | same |
| Cache | ElastiCache Valkey | 1 node, **not used by the app yet** | 2 nodes, not used yet |
| Object store | private S3, objects expire after 1 day | created, **nothing writes to it** | same |
| Secrets | Secrets Manager | 3 | 3 |
| Identity | Supabase Auth (outside AWS) | test project | separate production project |

## GitHub environment variables

Create two environments, `rehearsal` and `production`. In each, set:

| Variable | From |
| --- | --- |
| `AWS_REGION`, `AWS_ROLE_ARN`, `TF_STATE_BUCKET`, `ECR_REPOSITORY` | bootstrap output |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Supabase project (public values) |
| `BUDGET_EMAIL`, `MONTHLY_BUDGET_USD` | optional cost warning at 80% |

No GitHub secrets are needed.

## Secrets and who can read them

| Secret | Set by | Read by |
| --- | --- | --- |
| `planpal-<env>/database-url` | Terraform | API, migration and maintenance tasks |
| `planpal-<env>/db-login` | Terraform | the database proxy |
| `planpal-<env>/openai-api-key` | the owner, by hand | the API task, only when AI is switched on |

The database password is also in the Terraform state (private, encrypted bucket).

## Deployment outputs

`app_url`, `public_access`, `cloudfront_distribution_id`, `web_bucket`, `audio_bucket`, `cluster`, `service`,
`app_subnets`, `api_security_group`, `api_task_definition`, `migrate_task_definition`, `log_group`,
`database_endpoint`, `database_proxy_endpoint`, `cache_endpoint`, `job_queue_url`,
`dead_letter_queue_url`, `openai_secret_name`. A deploy prints them in the run summary.

## Estimated fixed cost (730 hours, on demand, USD, before tax)

Prices looked up on 16 December 2026 from third-party pages. **Check them in the AWS Pricing Calculator
before approving.** Rows marked * were not confirmed for Frankfurt.

| Item | Unit price | Rehearsal | Production |
| --- | --- | ---: | ---: |
| Fargate API [1] | 0.04656 /vCPU-h, 0.00511 /GB-h | 10.36 | 41.45 |
| Database [2] | medium 0.074 /h, Multi-AZ 0.149; micro 0.019* | 13.87* | 108.77 |
| Database storage [3] | 0.137 /GB-month, doubled for Multi-AZ* | 2.74 | 13.70 |
| NAT gateway [4] | 0.052 /h | 37.96 | 75.92 |
| Load balancer [3] | 0.027 /h | 19.71 | 19.71 |
| Cache node [3] | 0.018 /h* (Redis price used for Valkey) | 13.14 | 26.28 |
| Database proxy* | 0.018 /vCPU-h, minimum 2 | 26.28 | 26.28 |
| Public IPv4* | 0.005 /h | 3.65 | 7.30 |
| Secrets [3] | 0.40 each per month | 1.20 | 1.20 |
| **Total** | | **about 129 (4.30 a day)** | **about 321** |

Not included: data transfer, NAT and load-balancer usage, CloudFront requests, logs, extra backups, S3
storage, Supabase, OpenAI, and any Fargate task for migration or maintenance.

1. <https://vmprices.com/serverless/fargate/>
2. <https://sparecores.com/database/aws/db.t4g.medium>
3. <https://easeploy.com/blog/saas-hosting-cost-on-aws>
4. <https://www.koyotec.digital/engineering/en/cloud-costs/nat-instance/>

## DC-047 addition

| GitHub environment variable | Value |
| --- | --- |
| `ALERT_EMAILS` | JSON list of on-call addresses, for example `["oncall@your-domain"]` |

Until it is set, alarms change state but nobody is told.
