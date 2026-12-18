resource "aws_budgets_budget" "monthly" {
  count        = var.budget_email != "" && var.monthly_budget_usd > 0 ? 1 : 0
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
}

output "app_url" { value = "https://${aws_cloudfront_distribution.main.domain_name}" }
output "public_access" { value = var.public_access }
output "cloudfront_distribution_id" { value = aws_cloudfront_distribution.main.id }
output "web_bucket" { value = aws_s3_bucket.web.bucket }
output "audio_bucket" { value = aws_s3_bucket.audio.bucket }
output "cluster" { value = aws_ecs_cluster.main.name }
output "service" { value = aws_ecs_service.api.name }
output "app_subnets" { value = join(",", aws_subnet.app[*].id) }
output "api_security_group" { value = aws_security_group.api.id }
output "api_task_definition" { value = aws_ecs_task_definition.app["api"].arn }
output "migrate_task_definition" { value = aws_ecs_task_definition.app["migrate"].arn }
output "log_group" { value = aws_cloudwatch_log_group.app.name }
output "database_endpoint" { value = aws_db_instance.main.address }
output "database_proxy_endpoint" { value = aws_db_proxy.main.endpoint }
output "cache_endpoint" { value = aws_elasticache_replication_group.main.primary_endpoint_address }
output "job_queue_url" { value = aws_sqs_queue.jobs.url }
output "dead_letter_queue_url" { value = aws_sqs_queue.dead.url }
output "openai_secret_name" { value = aws_secretsmanager_secret.openai.name }
output "dashboard" { value = aws_cloudwatch_dashboard.main.dashboard_name }
output "alert_topic" { value = aws_sns_topic.alerts.arn }
output "worker_service" { value = var.classification_enabled ? aws_ecs_service.worker[0].name : "" }
output "worker_task_definition" { value = aws_ecs_task_definition.app["worker"].arn }
