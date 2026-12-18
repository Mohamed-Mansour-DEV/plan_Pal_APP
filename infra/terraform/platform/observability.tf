# DC-047: paging, alarms, dashboard and the synthetic journey. Alarm thresholds live in
# ../../observability/alarms.json, which the local failure drill evaluates too.

locals {
  alarm_rules = {
    for rule in jsondecode(file("${path.module}/../../observability/alarms.json")) : rule.name => rule
    if try(rule.requires, "") != "classification" || var.classification_enabled
  }
  alarm_namespace = { app = "PlanPal", alb = "AWS/ApplicationELB", rds = "AWS/RDS" }
  alarm_dimensions = {
    app = { Environment = var.environment }
    alb = { TargetGroup = aws_lb_target_group.api.arn_suffix, LoadBalancer = aws_lb.api.arn_suffix }
    rds = { DBInstanceIdentifier = aws_db_instance.main.identifier }
  }
}

# Who gets paged. Each address must confirm the subscription from the email AWS sends.
resource "aws_sns_topic" "alerts" { name = "${local.name}-alerts" }
resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alert_emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}
# Optional paging service (its inbound HTTPS address).
resource "aws_sns_topic_subscription" "webhook" {
  count     = var.alert_webhook_url == "" ? 0 : 1
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "https"
  endpoint  = var.alert_webhook_url
}

resource "aws_cloudwatch_metric_alarm" "rule" {
  for_each            = local.alarm_rules
  alarm_name          = "${local.name}-${each.key}"
  alarm_description   = "${each.value.summary}. Runbook: docs/runbooks/incidents.md, ${each.key}."
  namespace           = local.alarm_namespace[each.value.scope]
  metric_name         = each.value.metric
  dimensions          = local.alarm_dimensions[each.value.scope]
  statistic           = startswith(each.value.statistic, "p") ? null : each.value.statistic
  extended_statistic  = startswith(each.value.statistic, "p") ? each.value.statistic : null
  period              = each.value.period
  evaluation_periods  = each.value.periods
  datapoints_to_alarm = each.value.periods
  threshold           = each.value.threshold
  comparison_operator = each.value.comparison
  treat_missing_data  = each.value.missing
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

locals {
  dashboard_graphs = [
    { title = "Requests and server errors", stat = "Sum", metrics = ["Requests", "ServerErrors"] },
    { title = "API latency p95 (ms), target 800", stat = "p95", metrics = ["RequestLatency"] },
    { title = "Queue lag and depth", stat = "Maximum", metrics = ["QueueOldestSeconds", "QueueDepth", "DeadLetterJobs"] },
    { title = "Jobs finished and worker heartbeat", stat = "Sum", metrics = ["JobsFinished", "WorkerHeartbeat"] },
    { title = "AI provider calls, 429 and errors", stat = "Sum", metrics = ["ProviderCalls", "Provider429", "ProviderErrors"] },
    { title = "AI provider latency p95 (ms)", stat = "p95", metrics = ["ProviderLatency"] },
    { title = "Database pool per task", stat = "Maximum", metrics = ["DbPoolTotal", "DbPoolWaiting"] },
    { title = "Synthetic journey and crashes", stat = "Sum", metrics = ["SyntheticRun", "SyntheticFailure", "Crashes"] },
  ]
  dashboard_widgets = concat(
    [{
      type = "alarm", x = 0, y = 0, width = 24, height = 4
      properties = { title = "Alarms", alarms = [for alarm in aws_cloudwatch_metric_alarm.rule : alarm.arn] }
      }, {
      type = "metric", x = 0, y = 4, width = 24, height = 6
      properties = {
        title = "SLO: availability (% of requests without a server error), target 99.9", region = var.region, view = "timeSeries", period = 3600
        metrics = [
          [{ expression = "100*(1-FILL(errors,0)/requests)", label = "availability %", id = "availability" }],
          ["PlanPal", "ServerErrors", "Environment", var.environment, { id = "errors", stat = "Sum", visible = false }],
          ["PlanPal", "Requests", "Environment", var.environment, { id = "requests", stat = "Sum", visible = false }],
        ]
        annotations = { horizontal = [{ value = 99.9, label = "objective" }] }
      }
    }],
    [for index, graph in local.dashboard_graphs : {
      type = "metric", x = (index % 2) * 12, y = 10 + floor(index / 2) * 6, width = 12, height = 6
      properties = {
        title = graph.title, region = var.region, view = "timeSeries", period = 300, stat = graph.stat
        metrics = [for name in graph.metrics : ["PlanPal", name, "Environment", var.environment]]
      }
    }]
  )
}
resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = local.name
  dashboard_body = jsonencode({ widgets = local.dashboard_widgets })
}

# The synthetic journey runs inside the network against the load balancer, so it works while the
# public address is off. It does not cover CloudFront.
resource "aws_vpc_security_group_ingress_rule" "alb_from_api" {
  security_group_id            = aws_security_group.alb.id
  referenced_security_group_id = aws_security_group.api.id
  ip_protocol                  = "tcp"
  from_port                    = 80
  to_port                      = 80
}
resource "aws_scheduler_schedule" "synthetic" {
  name                = "${local.name}-synthetic"
  schedule_expression = "rate(5 minutes)"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_ecs_cluster.main.arn
    role_arn = aws_iam_role.scheduler.arn
    ecs_parameters {
      task_definition_arn = aws_ecs_task_definition.app["synthetic"].arn_without_revision
      launch_type         = "FARGATE"
      network_configuration {
        subnets          = aws_subnet.app[*].id
        security_groups  = [aws_security_group.api.id]
        assign_public_ip = false
      }
    }
    retry_policy { maximum_retry_attempts = 0 }
  }
}

# DC-045 classification worker. It runs only when classification is switched on.
resource "aws_ecs_service" "worker" {
  count           = var.classification_enabled ? 1 : 0
  name            = "worker"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.app["worker"].arn
  desired_count   = var.high_availability ? 2 : 1
  launch_type     = "FARGATE"
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }
  network_configuration {
    subnets          = aws_subnet.app[*].id
    security_groups  = [aws_security_group.api.id]
    assign_public_ip = false
  }
  # The workflow moves the service to the new revision after migrations.
  lifecycle { ignore_changes = [task_definition] }
  depends_on = [aws_db_proxy_target.main, aws_secretsmanager_secret_version.database_url]
}
