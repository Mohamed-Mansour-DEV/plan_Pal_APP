# Each secret is readable only by the one role that needs it.
locals {
  # A secret that must be recreated in a rehearsal cannot stay in the 30-day recovery window.
  recovery_days = var.deletion_protection ? 30 : 0
  openai_needed = var.transcription_enabled || var.commands_enabled || var.classification_enabled
  openai_needed = var.transcription_enabled || var.commands_enabled
}

resource "aws_secretsmanager_secret" "db_login" {
  name                    = "${local.name}/db-login"
  recovery_window_in_days = local.recovery_days
}
resource "aws_secretsmanager_secret_version" "db_login" {
  secret_id     = aws_secretsmanager_secret.db_login.id
  secret_string = jsonencode({ username = "planpal", password = random_password.db.result })
}

# The app reaches the database only through the proxy, with the certificate verified.
resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${local.name}/database-url"
  recovery_window_in_days = local.recovery_days
}
resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.database_url.id
  secret_string = "postgresql://planpal:${random_password.db.result}@${aws_db_proxy.main.endpoint}:5432/planpal?sslmode=verify-full"
}

# Terraform creates the empty secret. The owner puts the value in by hand, so the key is never in
# the repository, the workflow or the Terraform state.
resource "aws_secretsmanager_secret" "openai" {
  name                    = "${local.name}/openai-api-key"
  recovery_window_in_days = local.recovery_days
}
